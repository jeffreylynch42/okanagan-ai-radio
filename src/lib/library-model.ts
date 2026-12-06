export type LibraryRole = "song" | "id";

export const VOCAL_TYPES = ["male", "female", "duet"] as const;
export const TEMPO_BANDS = ["ballad", "mid", "upbeat"] as const;
export const LEAD_INSTRUMENTS = [
  "acoustic-guitar",
  "piano",
  "fiddle",
  "pedal-steel",
  "telecaster",
  "mandolin",
] as const;
export const TRACK_FEELS = [
  "heartfelt",
  "playful",
  "story",
  "road",
  "country-pop",
  "southern-rock",
] as const;

export type VocalType = (typeof VOCAL_TYPES)[number];
export type TempoBand = (typeof TEMPO_BANDS)[number];
export type LeadInstrument = (typeof LEAD_INSTRUMENTS)[number];
export type TrackFeel = (typeof TRACK_FEELS)[number];

export type TrackVariety = {
  vocal?: VocalType;
  tempoBpm?: number;
  tempoBand?: TempoBand;
  leadInstrument?: LeadInstrument;
  feel?: TrackFeel;
  key?: string;
};

export type LibraryTrack = {
  id: string;
  title: string;
  artist: string;
  credit: string;
  description: string;
  filename: string;
  durationMs: number;
  bytes: number;
  createdAt: number;
  /** Station IDs play between segments. Everything else is a song. */
  role?: LibraryRole;
  /** Original filename, used so a seed can be run twice without duplicating. */
  sourceName?: string;
  /** Vocal, tempo, and lead instrument used to keep similar songs apart. */
  variety?: TrackVariety;
};

export function trackRole(track: { role?: string }): LibraryRole {
  return track.role === "id" ? "id" : "song";
}

export const MAX_TRACK_BYTES = 20 * 1024 * 1024;
export const MAX_TRACKS = 80;

export function cleanField(value: string) {
  return value
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateTrackFields(input: {
  title: string;
  artist: string;
  credit: string;
  description: string;
}):
  | { ok: true; value: { title: string; artist: string; credit: string; description: string } }
  | { ok: false; error: string } {
  const title = cleanField(input.title);
  const artist = cleanField(input.artist);
  const credit = cleanField(input.credit);
  const description = cleanField(input.description);
  if (!title) return { ok: false, error: "A title is required." };
  if (title.length > 80) return { ok: false, error: "Keep the title under 80 characters." };
  if (artist.length > 80) return { ok: false, error: "Keep the artist under 80 characters." };
  if (credit.length > 80) return { ok: false, error: "Keep the credit under 80 characters." };
  if (description.length > 280) {
    return { ok: false, error: "Keep the description under 280 characters. The host reads it aloud." };
  }
  return { ok: true, value: { title, artist, credit, description } };
}

export function looksLikeMp3(bytes: Uint8Array) {
  if (bytes.byteLength < 64) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
}

export function moveTrackOrder<T extends { id: string; role?: string }>(
  tracks: T[],
  id: string,
  direction: "up" | "down",
) {
  const index = tracks.findIndex((track) => track.id === id);
  if (index < 0) return null;
  const nextIndex = direction === "up" ? index - 1 : index + 1;
  if (nextIndex < 0 || nextIndex >= tracks.length) return null;
  if (trackRole(tracks[index]!) !== trackRole(tracks[nextIndex]!)) return null;
  const copy = tracks.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, item!);
  return copy;
}

export function safeTrackFilename(id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  return `${id}.mp3`;
}

export function tempoBandFromBpm(bpm: number): TempoBand {
  if (bpm < 82) return "ballad";
  if (bpm < 115) return "mid";
  return "upbeat";
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

export function cleanVariety(input: unknown): TrackVariety | undefined {
  if (!input || typeof input !== "object") return undefined;
  const raw = input as Record<string, unknown>;
  const out: TrackVariety = {};
  if (isOneOf(raw.vocal, VOCAL_TYPES)) out.vocal = raw.vocal;
  if (isOneOf(raw.tempoBand, TEMPO_BANDS)) out.tempoBand = raw.tempoBand;
  if (isOneOf(raw.leadInstrument, LEAD_INSTRUMENTS)) out.leadInstrument = raw.leadInstrument;
  if (isOneOf(raw.feel, TRACK_FEELS)) out.feel = raw.feel;
  const bpmValue = raw.tempoBpm;
  const bpm = typeof bpmValue === "number" ? bpmValue : typeof bpmValue === "string" ? Number(bpmValue) : NaN;
  if (Number.isFinite(bpm)) {
    const rounded = Math.round(bpm);
    if (rounded >= 40 && rounded <= 200) out.tempoBpm = rounded;
  }
  if (typeof raw.key === "string") {
    const key = cleanField(raw.key).slice(0, 24);
    if (key) out.key = key;
  }
  if (out.tempoBand == null && out.tempoBpm != null) out.tempoBand = tempoBandFromBpm(out.tempoBpm);
  return Object.keys(out).length ? out : undefined;
}
