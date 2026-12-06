import { tracksTooSimilar, type TrackVariety } from "@/lib/variety";

export function songFamily(title: string) {
  let text = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "");

  const suffixes = [
    /\s*[(\[]\s*v(?:er(?:sion)?)?\.?\s*\d+\s*[)\]]\s*$/i,
    /\s*[(\[]\s*(?:alt(?:ernate)?|remix|rmx|acoustic|radio\s*edit|remaster(?:ed)?|extended(?:\s*mix)?)\s*[)\]]\s*$/i,
    /\s*[(\[]\s*\d+\s*[)\]]\s*$/i,
    /\s*[-–—:,]\s*v(?:er(?:sion)?)?\.?\s*\d+\s*$/i,
    /\s+v(?:er(?:sion)?)?\.?\s*\d+\s*$/i,
    /\s+remix(?:\s*\d+)?\s*$/i,
    /\s+(?:alt(?:ernate)?(?:\s*version)?|acoustic|radio\s*edit|remaster(?:ed)?)\s*$/i,
  ];

  let previous = "";
  while (text !== previous) {
    previous = text;
    for (const pattern of suffixes) text = text.replace(pattern, "");
  }

  return text.replace(/[^a-z0-9]+/g, " ").trim();
}

export function familySpacing(trackCount: number, familyCount: number) {
  if (trackCount <= 1 || familyCount <= 1) return 0;
  const half = Math.max(2, Math.ceil(trackCount / 2));
  return Math.min(half, familyCount - 1, trackCount - 1);
}

export type RotatableTrack = {
  title: string;
  variety?: TrackVariety;
};

export function chooseTrackIndex(
  tracks: RotatableTrack[],
  startIndex: number,
  recentFamilies: string[],
  recentVarieties: TrackVariety[] = [],
  librarySize?: { trackCount: number; familyCount: number },
) {
  if (!tracks.length) return 0;
  const families = tracks.map((track) => songFamily(track.title));
  const unique = librarySize?.familyCount ?? new Set(families).size;
  const spacing = familySpacing(librarySize?.trackCount ?? tracks.length, unique);
  const blocked = new Set(recentFamilies.slice(-spacing));
  const lastVariety = recentVarieties.at(-1);
  const count = tracks.length;
  const start = ((startIndex % count) + count) % count;

  const pick = (checkSimilar: boolean) => {
    for (let step = 0; step < count; step += 1) {
      const index = (start + step) % count;
      if (blocked.has(families[index]!)) continue;
      if (
        checkSimilar &&
        lastVariety &&
        tracksTooSimilar(tracks[index]?.variety, lastVariety)
      ) {
        continue;
      }
      return index;
    }
    return null;
  };

  const spaced = pick(true);
  if (spaced != null) return spaced;
  const relaxed = pick(false);
  if (relaxed != null) return relaxed;

  const last = recentFamilies.at(-1);
  for (let step = 0; step < count; step += 1) {
    const index = (start + step) % count;
    if (families[index] !== last) return index;
  }

  return start;
}

export type TrackBag = {
  cycle: number;
  queue: string[];
  done: string[];
};

export function emptyBag(): TrackBag {
  return { cycle: 0, queue: [], done: [] };
}

function hashSeed(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function seededRandom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffleSeeded<T>(items: T[], seed: number) {
  const out = [...items];
  const random = seededRandom(seed);
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/**
 * Deterministic shuffle bag. Every song plays once per cycle in a seeded random
 * order, new uploads are slotted into the current cycle, and the same song (or a
 * version of it) is never picked right after itself.
 */
export function takeFromBag(
  tracks: { id: string; title: string; variety?: TrackVariety }[],
  bag: TrackBag,
  recentFamilies: string[],
  recentVarieties: TrackVariety[] = [],
): { id: string; bag: TrackBag } | null {
  if (!tracks.length) return null;
  const known = new Set(tracks.map((track) => track.id));
  let queue = bag.queue.filter((id) => known.has(id));
  let done = bag.done.filter((id) => known.has(id));
  let cycle = bag.cycle;

  const placed = new Set([...queue, ...done]);
  for (const track of tracks) {
    if (placed.has(track.id)) continue;
    const random = seededRandom(hashSeed(`${track.id}:${cycle}`));
    queue.splice(Math.floor(random() * (queue.length + 1)), 0, track.id);
  }

  if (!queue.length) {
    cycle += 1;
    done = [];
    queue = shuffleSeeded(
      tracks.map((track) => track.id).sort(),
      hashSeed(`okanagan-radio:${cycle}`),
    );
  }

  const byId = new Map(tracks.map((track) => [track.id, track]));
  const candidates = queue.map((id) => byId.get(id)!);
  const unique = new Set(tracks.map((track) => songFamily(track.title))).size;
  const pick = candidates[
    chooseTrackIndex(candidates, 0, recentFamilies, recentVarieties, {
      trackCount: tracks.length,
      familyCount: unique,
    })
  ]!;
  return {
    id: pick.id,
    bag: { cycle, queue: queue.filter((id) => id !== pick.id), done: [...done, pick.id] },
  };
}
