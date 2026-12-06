import { tempoBandFromBpm, type TempoBand, type TrackVariety } from "@/lib/library-model";

export type { TrackVariety };

function varietyKey(title: string) {
  return title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Audit-inferred attributes for songs already in the library. Admin can
 * override any of these; the saved track.variety wins.
 */
export const VARIETY_DEFAULTS: Record<string, TrackVariety> = {
  "lake okanagan summer": {
    vocal: "male",
    tempoBpm: 108,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "country-pop",
    key: "D major",
  },
  "vineyard road": {
    vocal: "duet",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "pedal-steel",
    feel: "road",
    key: "Eb major",
  },
  "big white snowfall": {
    vocal: "male",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "piano",
    feel: "heartfelt",
    key: "F major",
  },
  "ogopogo lake song": {
    vocal: "male",
    tempoBpm: 99,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "playful",
    key: "Bb major",
  },
  "westside road cruise": {
    vocal: "male",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "telecaster",
    feel: "road",
    key: "Eb major",
  },
  "christmas in kelowna": {
    vocal: "male",
    tempoBpm: 96,
    tempoBand: "mid",
    leadInstrument: "piano",
    feel: "heartfelt",
    key: "Bb major",
  },
  "kal lake morning": {
    vocal: "male",
    tempoBpm: 92,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "Bb major",
  },
  "friday on the okanagan": {
    vocal: "male",
    tempoBpm: 103,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "playful",
    key: "D major",
  },
  "no stress at the dump": {
    vocal: "male",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "telecaster",
    feel: "playful",
    key: "A major",
  },
  "orchard hands": {
    vocal: "male",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "story",
    key: "Eb major",
  },
  "connector run": {
    vocal: "male",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "telecaster",
    feel: "road",
    key: "G major",
  },
  "first chair at big white": {
    vocal: "female",
    tempoBpm: 96,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "story",
    key: "Bb major",
  },
  "hands on the roof": {
    vocal: "male",
    tempoBpm: 108,
    tempoBand: "mid",
    leadInstrument: "telecaster",
    feel: "story",
    key: "F major",
  },
  "coffee at the diner": {
    vocal: "female",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "piano",
    feel: "story",
    key: "Bb major",
  },
  "snowplow on highway 97": {
    vocal: "male",
    tempoBpm: 103,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "story",
    key: "D major",
  },
  "winter lights on bernard avenue": {
    vocal: "male",
    tempoBpm: 68,
    tempoBand: "ballad",
    leadInstrument: "piano",
    feel: "heartfelt",
    key: "D major",
  },
  "ice wine harvest": {
    vocal: "male",
    tempoBpm: 103,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "story",
    key: "D major",
  },
  "night shift at kgh": {
    vocal: "female",
    tempoBpm: 112,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "D major",
  },
  "fireside in peachland": {
    vocal: "male",
    tempoBpm: 99,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "D major",
  },
  "snow on the okanagan hills": {
    vocal: "duet",
    tempoBpm: 72,
    tempoBand: "ballad",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "G major",
  },
  "knox mountain sunrise": {
    vocal: "male",
    tempoBpm: 72,
    tempoBand: "ballad",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "D major",
  },
  "saturday two step in penticton": {
    vocal: "female",
    tempoBpm: 123,
    tempoBand: "upbeat",
    leadInstrument: "fiddle",
    feel: "playful",
    key: "D major",
  },
  "the tasting room in oliver": {
    vocal: "female",
    tempoBpm: 99,
    tempoBand: "mid",
    leadInstrument: "mandolin",
    feel: "country-pop",
    key: "D major",
  },
  "you and me on the rail trail": {
    vocal: "duet",
    tempoBpm: 96,
    tempoBand: "mid",
    leadInstrument: "acoustic-guitar",
    feel: "heartfelt",
    key: "Bb major",
  },
  "lights back on in rutland": {
    vocal: "male",
    tempoBpm: 118,
    tempoBand: "upbeat",
    leadInstrument: "telecaster",
    feel: "southern-rock",
    key: "G major",
  },
  "the early bus from lake country": {
    vocal: "female",
    tempoBpm: 72,
    tempoBand: "ballad",
    leadInstrument: "pedal-steel",
    feel: "story",
    key: "Bb major",
  },
  "when the smoke cleared": {
    vocal: "male",
    tempoBpm: 92,
    tempoBand: "mid",
    leadInstrument: "pedal-steel",
    feel: "story",
    key: "G major",
  },
};

const TEMPO_CLOSE_BPM = 12;

export function resolveVariety(track: {
  title: string;
  variety?: TrackVariety;
}): TrackVariety {
  const fallback = VARIETY_DEFAULTS[varietyKey(track.title)] ?? {};
  const saved = track.variety ?? {};
  const merged: TrackVariety = { ...fallback, ...saved };
  if (merged.tempoBand == null && merged.tempoBpm != null) {
    merged.tempoBand = tempoBandFromBpm(merged.tempoBpm);
  }
  return merged;
}

export function temposClose(
  a: TrackVariety | undefined,
  b: TrackVariety | undefined,
  windowBpm = TEMPO_CLOSE_BPM,
) {
  if (!a || !b) return false;
  if (a.tempoBpm != null && b.tempoBpm != null) {
    return Math.abs(a.tempoBpm - b.tempoBpm) <= windowBpm;
  }
  const bandA = a.tempoBand ?? (a.tempoBpm != null ? tempoBandFromBpm(a.tempoBpm) : undefined);
  const bandB = b.tempoBand ?? (b.tempoBpm != null ? tempoBandFromBpm(b.tempoBpm) : undefined);
  return Boolean(bandA && bandA === bandB);
}

/**
 * Two songs are too similar to play back to back when at least two of
 * vocal type, tempo, and lead instrument match.
 */
export function tracksTooSimilar(
  a: TrackVariety | undefined,
  b: TrackVariety | undefined,
) {
  if (!a || !b) return false;
  const vocal = Boolean(a.vocal && a.vocal === b.vocal);
  const tempo = temposClose(a, b);
  const lead = Boolean(a.leadInstrument && a.leadInstrument === b.leadInstrument);
  return Number(vocal) + Number(tempo) + Number(lead) >= 2;
}

export function withResolvedVariety<T extends { title: string; variety?: TrackVariety }>(
  track: T,
): T & { variety: TrackVariety } {
  return { ...track, variety: resolveVariety(track) };
}

export function sameTempoBand(band: TempoBand | undefined, other: TempoBand | undefined) {
  return Boolean(band && band === other);
}
