// Human variation for host lines (Jeff, Dec 17 8:39 AM: "talking is slightly too fast. things sound
// slightly Ai. could we very pitch and speed a bit to add human element"). Each spoken line gets a
// slightly different speed, a tiny pitch shift and a small delivery nudge, so lines don't all sound
// stamped from the same mould. Pure helpers, unit tested.

// Speed varies by up to this fraction of the base speed.
export const SPEED_JITTER = 0.045;
// Absolute OpenAI TTS speed bounds used for host lines.
export const LINE_SPEED_MIN = 0.9;
export const LINE_SPEED_MAX = 1.25;
// Pitch shifts by up to this fraction (about a quarter of a semitone at most).
export const PITCH_JITTER = 0.015;

// Pauses inside a line longer than this are shortened to INNER_PAUSE_KEEP_S. Shorter natural
// breaths are left alone. (Was: every pause over 0.28 s cut to 0.28 s.)
export const INNER_PAUSE_TRIGGER_S = 0.55;
export const INNER_PAUSE_KEEP_S = 0.4;

export const DELIVERY_NUDGES: readonly string[] = [
  " Read this line relaxed and conversational, with a natural breath before it.",
  " Read this line with light, amused warmth.",
  " Read this line as a laid-back, casual aside to a friend.",
  " Read this line as an easy upbeat transition, with a natural cadence.",
  " Read this line easygoing and a little thoughtful, with subtle pitch inflection.",
  " Read this line warmly, like reacting to something you just heard.",
];

export type LineVariation = { speed: number; pitch: number; nudge: string };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Variation for one spoken line. `random` returns [0, 1) like Math.random.
 * Short punchy lines (up to 6 words) run slightly quicker; longer lines (over 28 words) slightly more relaxed.
 */
export function lineVariation(baseSpeed: number, text: string, random: () => number = Math.random): LineVariation {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const shape = words <= 6 ? 0.015 : words > 28 ? -0.015 : 0;
  const jitter = (random() * 2 - 1) * SPEED_JITTER;
  const speed = Math.round(clamp(baseSpeed * (1 + shape + jitter), LINE_SPEED_MIN, LINE_SPEED_MAX) * 1000) / 1000;
  const pitch = Math.round((1 + (random() * 2 - 1) * PITCH_JITTER) * 10000) / 10000;
  const nudge = DELIVERY_NUDGES[Math.min(DELIVERY_NUDGES.length - 1, Math.floor(random() * DELIVERY_NUDGES.length))]!;
  return { speed, pitch, nudge };
}

/** ffmpeg filter that shifts pitch by `factor` while keeping the tempo unchanged. */
export function pitchFilter(factor: number, sampleRate: number) {
  const f = clamp(factor, 1 - PITCH_JITTER, 1 + PITCH_JITTER);
  if (Math.abs(f - 1) < 0.0005) return null;
  return `asetrate=${Math.round(sampleRate * f)},aresample=${sampleRate},atempo=${(1 / f).toFixed(5)}`;
}

// ---------- ElevenLabs per-line delivery ----------
// Jeff (Dec 18, 5:06 PM): "J Rock's voice is way too robotic. It should be changed and I need to have
// variable pitch and tones and speed." Every ElevenLabs line gets its own stability, style and speed,
// so pitch and tone move from line to line instead of one fixed, flat setting. Lower stability gives
// more natural pitch swings; higher style adds expressiveness.

export const EL_STABILITY_MIN = 0.24;
export const EL_STABILITY_MAX = 0.38;
// Fun lines (intros, banter, exclamations, questions) get the big style range; straight factual
// lines (news, roads, weather, numbers) stay moderate.
export const EL_STYLE_FUN_MIN = 0.42;
export const EL_STYLE_FUN_MAX = 0.72;
export const EL_STYLE_FACT_MIN = 0.3;
export const EL_STYLE_FACT_MAX = 0.45;
// Kept for callers that read the overall style bounds.
export const EL_STYLE_MIN = EL_STYLE_FACT_MIN;
export const EL_STYLE_MAX = EL_STYLE_FUN_MAX;
// Speed moves around the gentle ElevenLabs base (0.95), inside this band.
export const EL_SPEED_MIN = 0.89;
export const EL_SPEED_MAX = 1.03;

export type ElevenLabsLineSettings = { stability: number; style: number; speed: number };

/** Small deterministic generator seeded from the line, so the same line always sounds the same and caches. */
export function seededFromText(text: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampTo(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Delivery for one ElevenLabs line. Depends only on the text (unless a random source is passed), so
 * repeatable clips stay cacheable. Short punchy lines and exclamations are a touch quicker and more
 * expressive; questions get lively inflection; longer lines are slightly more relaxed and steadier.
 */
export function elevenLabsLineVariation(baseSpeed: number, text: string, random?: () => number): ElevenLabsLineSettings {
  const clean = text.replace(/\s+/g, " ").trim();
  const rnd = random ?? seededFromText(clean);
  const words = clean.split(" ").filter(Boolean).length;
  const excited = /!/.test(clean);
  const question = /\?\s*$/.test(clean) || /\?/.test(clean);
  const short = words <= 6;
  const long = words > 24;

  let speed = baseSpeed * (1 + (rnd() * 2 - 1) * 0.035);
  if (short) speed *= 1.02;
  if (excited) speed *= 1.015;
  if (long) speed *= 0.975;
  speed = clampTo(speed, EL_SPEED_MIN, EL_SPEED_MAX);

  // Expressive lines use lower stability (more pitch movement); long reads stay a bit steadier.
  let stability = EL_STABILITY_MIN + rnd() * (EL_STABILITY_MAX - EL_STABILITY_MIN);
  if (excited || question) stability -= 0.03;
  if (long) stability += 0.03;
  stability = clampTo(stability, EL_STABILITY_MIN, EL_STABILITY_MAX);

  // Straight factual reads: news/road/weather lines with figures, times or source credits.
  const factual = !excited && !question && (/\d/.test(clean) || /\b(according to|degrees|per cent|percent|highway|advisory|Environment Canada|RCMP)\b/i.test(clean));
  let style: number;
  if (factual) {
    style = EL_STYLE_FACT_MIN + rnd() * (EL_STYLE_FACT_MAX - EL_STYLE_FACT_MIN);
  } else {
    style = EL_STYLE_FUN_MIN + rnd() * (EL_STYLE_FUN_MAX - EL_STYLE_FUN_MIN);
    if (long) style -= 0.06;
    style = clampTo(style, EL_STYLE_FUN_MIN, EL_STYLE_FUN_MAX);
  }

  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  return { stability: r3(stability), style: r3(style), speed: r3(speed) };
}
