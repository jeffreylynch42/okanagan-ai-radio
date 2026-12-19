
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { promisify } from "node:util";
import { ffmpegBin } from "./ffmpeg";
import { rewriteSystemPrompt } from "./llm";
import { banterSystemPrompt } from "./banter";
import { namedSongIntro, plainSongIntro, writeIdScript, hasFluff } from "./script";
import {
  EL_SPEED_MAX,
  EL_SPEED_MIN,
  EL_STABILITY_MAX,
  EL_STABILITY_MIN,
  EL_STYLE_FACT_MAX,
  EL_STYLE_FACT_MIN,
  EL_STYLE_FUN_MAX,
  EL_STYLE_FUN_MIN,
  elevenLabsLineVariation,
} from "./voice-human";
import { BROADCAST_MIC_FILTER } from "./tts";

const exec = promisify(execFile);

describe("radio pizzazz", () => {
  it("uses lower stability and livelier speed bounds", () => {
    assert.deepEqual([EL_STABILITY_MIN, EL_STABILITY_MAX], [0.24, 0.38]);
    assert.deepEqual([EL_SPEED_MIN, EL_SPEED_MAX], [0.89, 1.03]);
    assert.deepEqual([EL_STYLE_FUN_MIN, EL_STYLE_FUN_MAX, EL_STYLE_FACT_MIN, EL_STYLE_FACT_MAX], [0.42, 0.72, 0.3, 0.45]);
  });

  it("gives fun lines more style than straight factual reads", () => {
    for (let i = 0; i < 20; i += 1) {
      const r = () => i / 20;
      const fun = elevenLabsLineVariation(0.95, "Here it comes... Vineyard Road! Turn it up!", r);
      const fact = elevenLabsLineVariation(0.95, "Highway 97 has slippery sections near Peachland, according to DriveBC.", r);
      assert.ok(fun.style >= EL_STYLE_FUN_MIN && fun.style <= EL_STYLE_FUN_MAX, "fun " + fun.style);
      assert.ok(fact.style >= EL_STYLE_FACT_MIN && fact.style <= EL_STYLE_FACT_MAX, "fact " + fact.style);
      assert.ok(fun.style > fact.style, fun.style + " vs " + fact.style);
      for (const v of [fun, fact]) {
        assert.ok(v.stability >= EL_STABILITY_MIN && v.stability <= EL_STABILITY_MAX);
        assert.ok(v.speed >= EL_SPEED_MIN && v.speed <= EL_SPEED_MAX);
      }
    }
  });

  it("asks the writers for radio pizzazz while keeping facts", () => {
    assert.match(rewriteSystemPrompt("Whiskey Neeks"), /pizzazz/);
    assert.match(rewriteSystemPrompt("Whiskey Neeks"), /keep every fact exactly as drafted/);
    assert.match(banterSystemPrompt("Whiskey Neeks", "J Rock"), /pizzazz/);
  });

  it("gives template song intros and station IDs some radio flair without filler", () => {
    const intros = [
      ...Array.from({ length: 6 }, (_, i) => namedSongIntro("J Rock", "Vineyard Road", i)),
      ...Array.from({ length: 9 }, (_, i) => plainSongIntro("Vineyard Road", i)),
    ];
    assert.ok(intros.filter((t) => /!|\.\.\./.test(t)).length >= intros.length - 1);
    for (const t of intros) {
      assert.match(t, /Vineyard Road/);
      assert.equal(hasFluff(t), false, t);
    }
    const ctx = { stationName: "Okanagan AI Radio", hostName: "Whiskey Neeks", city: "Kelowna", region: "the Okanagan", now: new Date("2026-12-18T20:00:00Z"), timeZone: "America/Vancouver", brief: null } as any;
    for (let i = 0; i < 4; i += 1) assert.equal(hasFluff(writeIdScript({ ...ctx, hostPhraseIndex: i })), false);
  });

  it("has an FM studio-mic chain with no pitch shifting, and it renders without clipping", async () => {
    assert.match(BROADCAST_MIC_FILTER, /highpass=f=75/);
    assert.match(BROADCAST_MIC_FILTER, /bass=g=2\.5:f=150/);
    assert.match(BROADCAST_MIC_FILTER, /equalizer=f=3800/);
    assert.match(BROADCAST_MIC_FILTER, /treble=g=1\.5:f=10000/);
    assert.match(BROADCAST_MIC_FILTER, /acompressor=/);
    assert.doesNotMatch(BROADCAST_MIC_FILTER, /asetrate|atempo|rubberband/);
    const dir = await mkdtemp(path.join(tmpdir(), "radio-fm-"));
    try {
      const out = path.join(dir, "fm.mp3");
      await exec(ffmpegBin(), [
        "-y", "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "sine=frequency=150:duration=2",
        "-f", "lavfi", "-i", "sine=frequency=3800:duration=2",
        "-filter_complex", "[0][1]amix=inputs=2,volume=8dB," + BROADCAST_MIC_FILTER + ",alimiter=limit=0.95:level=false",
        "-ar", "44100", "-ac", "2", out,
      ]);
      const { stderr } = await exec(ffmpegBin(), ["-hide_banner", "-i", out, "-af", "volumedetect", "-f", "null", "-"]);
      const peak = Number(/max_volume:\s+(-?[\d.]+) dB/.exec(stderr)?.[1]);
      assert.ok(Number.isFinite(peak) && peak <= -0.3, "peak " + peak);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
