import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_HOST_SPEED } from "./tts-speed";
import {
  DELIVERY_NUDGES,
  INNER_PAUSE_KEEP_S,
  INNER_PAUSE_TRIGGER_S,
  LINE_SPEED_MAX,
  LINE_SPEED_MIN,
  PITCH_JITTER,
  SPEED_JITTER,
  lineVariation,
  pitchFilter,
} from "./voice-human";

function seeded(seed: number) {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

describe("human voice variation", () => {
  it("uses a slightly slower natural base speed", () => {
    assert.equal(DEFAULT_HOST_SPEED, 1.08);
  });

  it("keeps speed and pitch inside their bounds for any line and random draw", () => {
    const random = seeded(7);
    const lines = ["Yeah.", "Here it comes.", "A longer line that sets up the next song with a few more words in it, taking its time."];
    for (let i = 0; i < 500; i += 1) {
      for (const base of [0.9, 1.08, 1.2, 1.4]) {
        const v = lineVariation(base, lines[i % lines.length]!, random);
        assert.ok(v.speed >= LINE_SPEED_MIN && v.speed <= LINE_SPEED_MAX, `speed ${v.speed}`);
        assert.ok(v.speed >= Math.min(LINE_SPEED_MAX, base * (1 - SPEED_JITTER - 0.015)) - 0.001, `speed ${v.speed} base ${base}`);
        assert.ok(v.speed <= Math.max(LINE_SPEED_MIN, base * (1 + SPEED_JITTER + 0.015)) + 0.001, `speed ${v.speed} base ${base}`);
        assert.ok(v.pitch >= 1 - PITCH_JITTER - 0.0001 && v.pitch <= 1 + PITCH_JITTER + 0.0001, `pitch ${v.pitch}`);
        assert.ok(DELIVERY_NUDGES.includes(v.nudge));
      }
    }
  });

  it("actually varies from line to line", () => {
    const random = seeded(42);
    const speeds = new Set<number>();
    const pitches = new Set<number>();
    const nudges = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      const v = lineVariation(1.08, "Coming up next, a brand new one for the valley.", random);
      speeds.add(v.speed);
      pitches.add(v.pitch);
      nudges.add(v.nudge);
    }
    assert.ok(speeds.size > 10, `speeds ${speeds.size}`);
    assert.ok(pitches.size > 10, `pitches ${pitches.size}`);
    assert.ok(nudges.size >= 4, `nudges ${nudges.size}`);
  });

  it("reads short punchy lines a touch quicker than long ones", () => {
    const mid = () => 0.5;
    const short = lineVariation(1.08, "Here it comes.", mid).speed;
    const normal = lineVariation(1.08, "Coming up next, a brand new one for the valley tonight.", mid).speed;
    const long = lineVariation(1.08, Array(32).fill("word").join(" "), mid).speed;
    assert.ok(short > normal && normal > long, `${short} ${normal} ${long}`);
  });

  it("builds a pitch filter that keeps tempo, and skips a no-op shift", () => {
    assert.equal(pitchFilter(1, 24000), null);
    const up = pitchFilter(1.015, 24000)!;
    assert.match(up, /^asetrate=24360,aresample=24000,atempo=0\.98522$/);
    // Out-of-range factors are clamped to the jitter limit.
    assert.equal(pitchFilter(1.5, 24000), pitchFilter(1 + PITCH_JITTER, 24000));
  });

  it("only shortens long dead-air pauses and keeps natural breaths", () => {
    assert.equal(INNER_PAUSE_TRIGGER_S, 0.55);
    assert.equal(INNER_PAUSE_KEEP_S, 0.4);
  });
});
