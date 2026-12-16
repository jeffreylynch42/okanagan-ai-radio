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
  /** Songs sitting this cycle out because of net dislikes. They rejoin if their votes recover. */
  held?: string[];
  /** Extra plays earned by liked songs, waiting for the next cycle so repeats stay spaced. */
  bonus?: string[];
  /** Extra plays owed to liked songs, to be slotted into the current cycle. */
  pending?: string[];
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
 *
 * Listener votes gently nudge how often a song plays. Each net vote (thumbs up
 * minus thumbs down) moves a song's weight by VOTE_STEP (15%), capped at 2x
 * more and 0.5x less. Songs with no votes, or an even split, keep weight 1.
 */
export const VOTE_STEP = 0.15;
export const VOTE_WEIGHT_MIN = 0.5;
export const VOTE_WEIGHT_MAX = 2;

export function voteWeight(net: number | undefined | null): number {
  if (net == null || !Number.isFinite(net) || net === 0) return 1;
  const raw = 1 + VOTE_STEP * net;
  return Math.min(VOTE_WEIGHT_MAX, Math.max(VOTE_WEIGHT_MIN, raw));
}

export type VoteNets = ReadonlyMap<string, number> | Record<string, number>;

function netFor(nets: VoteNets | undefined, id: string): number {
  if (!nets) return 0;
  const value = nets instanceof Map ? nets.get(id) : (nets as Record<string, number>)[id];
  return typeof value === "number" ? value : 0;
}

const EPS = 1e-9;

/**
 * How many times a song with this weight goes into the bag for `cycle`:
 * normally once; liked songs (weight > 1) sometimes twice; net-disliked songs
 * (weight < 1) sometimes not at all, but only on even cycles, so it is never
 * left out two cycles running. Over many cycles the average is the weight. Each song gets
 * its own offset so skips and extras are spread across different cycles.
 */
export function copiesInCycle(id: string, weight: number, cycle: number): number {
  if (Math.abs(weight - 1) < EPS) return 1;
  if (weight >= VOTE_WEIGHT_MAX - EPS) return 2;
  const offset = hashSeed(`vote:${id}`) / 4294967296;
  const before = Math.floor((cycle - 1) * weight + offset + EPS);
  const after = Math.floor(cycle * weight + offset + EPS);
  const copies = after - before;
  if (weight > 1) return copies >= 2 ? 2 : 1;
  if (cycle % 2 !== 0) return 1;
  // Even cycles carry the skips of the odd cycle before them too, so the average stays at the weight.
  const rate = Math.min(1, 2 * (1 - weight));
  const skipsBefore = Math.floor(((cycle - 2) / 2) * rate + offset + EPS);
  const skipsAfter = Math.floor((cycle / 2) * rate + offset + EPS);
  return skipsAfter > skipsBefore ? 0 : 1;
}

/**
 * Where in a freshly shuffled cycle an extra play of ID can go without landing
 * within GAP places of that song's own spot. Null when there is no safe spot,
 * in which case the extra waits for the next cycle.
 */
export function bonusSlot(queue: string[], id: string, gap: number, roll: number): number | null {
  const at = queue.indexOf(id);
  if (at < 0) {
    // The song itself sits this cycle out: keep the extra away from the cycle start,
    // where its play at the end of the last cycle may be close.
    const room = queue.length + 1 - gap;
    return room > 0 ? gap + Math.floor(roll * room) : null;
  }
  const spots: number[] = [];
  for (let p = 0; p <= queue.length; p += 1) {
    if (p <= at + gap && p >= at - gap + 1) continue;
    spots.push(p);
  }
  if (!spots.length) return null;
  return spots[Math.floor(roll * spots.length)]!;
}

/** Bag entries for a fresh cycle, weighted by votes, plus the songs sitting this cycle out. */
export function weightedCycleEntries(
  tracks: { id: string }[],
  cycle: number,
  nets?: VoteNets,
): { entries: string[]; skipped: string[]; bonus: string[] } {
  const entries: string[] = [];
  const skipped: string[] = [];
  const bonus: string[] = [];
  for (const track of tracks) {
    const copies = copiesInCycle(track.id, voteWeight(netFor(nets, track.id)), cycle);
    if (copies === 0) skipped.push(track.id);
    if (copies >= 1) entries.push(track.id);
    if (copies >= 2) bonus.push(track.id);
  }
  // Safety net: never build an empty cycle.
  if (!entries.length) return { entries: tracks.map((track) => track.id), skipped: [], bonus: [] };
  return { entries, skipped, bonus };
}

/** Removes a single copy of `id`, so a liked song's extra copy stays in the bag. */
function removeOne(queue: string[], id: string) {
  const at = queue.indexOf(id);
  return at < 0 ? queue : [...queue.slice(0, at), ...queue.slice(at + 1)];
}

export function takeFromBag(
  tracks: { id: string; title: string; variety?: TrackVariety }[],
  bag: TrackBag,
  recentFamilies: string[],
  recentVarieties: TrackVariety[] = [],
  nets?: VoteNets,
): { id: string; bag: TrackBag } | null {
  if (!tracks.length) return null;
  const known = new Set(tracks.map((track) => track.id));
  let queue = bag.queue.filter((id) => known.has(id));
  let done = bag.done.filter((id) => known.has(id));
  let cycle = bag.cycle;
  let held = (bag.held ?? []).filter((id) => known.has(id));
  let bonus = (bag.bonus ?? []).filter((id) => known.has(id));
  let pending = (bag.pending ?? []).filter((id) => known.has(id));

  const placed = new Set([...queue, ...done, ...held]);
  for (const track of tracks) {
    if (placed.has(track.id)) continue;
    const random = seededRandom(hashSeed(`${track.id}:${cycle}`));
    queue.splice(Math.floor(random() * (queue.length + 1)), 0, track.id);
  }

  if (!queue.length) {
    cycle += 1;
    const built = weightedCycleEntries(tracks, cycle, nets);
    held = built.skipped;
    done = [];
    queue = shuffleSeeded(
      built.entries.sort(),
      hashSeed("okanagan-radio:" + cycle),
    );
    // Extras earned last cycle join this one, kept away from the song's own spot.
    pending = [...pending, ...bonus];
    bonus = built.bonus;
  } else if (nets && held.length) {
    // A held song whose votes turned neutral or positive rejoins the current cycle.
    const skippedNow = new Set(weightedCycleEntries(tracks, cycle, nets).skipped);
    const returning = held.filter((id) => !skippedNow.has(id));
    if (returning.length) {
      held = held.filter((id) => skippedNow.has(id));
      for (const id of returning) {
        const random = seededRandom(hashSeed(id + ":" + cycle));
        queue.splice(Math.floor(random() * (queue.length + 1)), 0, id);
      }
    }
  }

  if (pending.length) {
    const spacing = familySpacing(
      tracks.length,
      new Set(tracks.map((track) => songFamily(track.title))).size,
    );
    const gap = Math.max(2, spacing);
    const later: string[] = [];
    for (const id of pending) {
      if (!queue.includes(id) && !done.includes(id)) continue; // Sat this cycle out: drop the extra.
      const roll = seededRandom(hashSeed("bonus:" + id + ":" + cycle))();
      const at = bonusSlot(queue, id, gap, roll);
      if (at == null) later.push(id);
      else queue.splice(at, 0, id);
    }
    pending = later;
  }

  const byId = new Map(tracks.map((track) => [track.id, track]));

  // Liked songs' extra plays can leave a cycle ending on songs that all played too
  // recently. Rather than break the spacing, carry those leftovers into the next cycle.
  if (nets && queue.length && recentFamilies.length) {
    const spacing = familySpacing(
      tracks.length,
      new Set(tracks.map((track) => songFamily(track.title))).size,
    );
    const blocked = new Set(recentFamilies.slice(-spacing));
    const fits = (ids: string[]) => ids.some((id) => !blocked.has(songFamily(byId.get(id)!.title)));
    if (spacing > 0 && !fits(queue)) {
      const leftovers = queue;
      // Only move on if the next cycle starts with songs that fit; otherwise keep the old behaviour.
      const peek = weightedCycleEntries(tracks, cycle + 1, nets);
      const nextFits = peek.entries.some((id) => {
        const t = byId.get(id);
        return t ? !blocked.has(songFamily(t.title)) : false;
      });
      if (nextFits) {
        cycle += 1;
        const built = weightedCycleEntries(tracks, cycle, nets);
        held = built.skipped;
        done = [];
        queue = shuffleSeeded(
          built.entries.sort(),
          hashSeed("okanagan-radio:" + cycle),
        );
        pending = [...pending, ...bonus, ...leftovers];
        bonus = built.bonus;
        const gap = Math.max(2, spacing);
        const later: string[] = [];
        for (const id of pending) {
          if (!queue.includes(id) && !done.includes(id)) continue;
          const roll = seededRandom(hashSeed("bonus:" + id + ":" + cycle))();
          const at = bonusSlot(queue, id, gap, roll);
          if (at == null) later.push(id);
          else queue.splice(at, 0, id);
        }
        pending = later;
      }
    }
  }

  // A liked song never waits on more than one extra play.
  pending = [...new Set(pending)].filter((id) => queue.filter((q) => q === id).length < 2);
  bonus = [...new Set(bonus)];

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
    bag: { cycle, queue: removeOne(queue, pick.id), done: [...done, pick.id], held, bonus, pending },
  };
}
