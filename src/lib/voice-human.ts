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
