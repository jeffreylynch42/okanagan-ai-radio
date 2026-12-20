import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";
import {
  DEFAULT_ELEVENLABS_MODEL,
  DEFAULT_ELEVENLABS_VOICE_JROCK,
  DEFAULT_ELEVENLABS_VOICE_WHISKEY,
  ELEVENLABS_FALLBACK_MODEL,
} from "./config";
import { ffmpegBin } from "./ffmpeg";
import { DUO_ON_ORDINARY_BREAKS, ROTATION } from "./station";
import {
  DIALOGUE_GAP_MS,
  MUSIC_BED_UNDER_LU,
  elevenLabsModelChain,
  elevenLabsSupportsContext,
  elevenLabsVoiceSettingsFor,
  measureLufs,
  mixMusicBed,
  synthesize,
  synthesizeDialogue,
} from "./tts";
import { CALLIN_REACTION_MIN_TURNS, CALLIN_REACTION_MAX_TURNS, CALLIN_REACTION_MAX_WORDS_SHORT, callinReactionProblems, callinReactionSystemPrompt } from "./banter";

const exec = promisify(execFile);
const ENV_KEYS = ["AUDIO_DIR", "ELEVENLABS_API_KEY", "ELEVENLABS_MODEL", "TTS_API_KEY", "TTS_DISABLE", "MUSIC_BED_DISABLE"] as const;
let saved: Record<string, string | undefined> = {};
let tempDir = "";
let sampleMp3: Buffer;
const originalFetch = globalThis.fetch;

before(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  tempDir = await mkdtemp(path.join(tmpdir(), "radio-morning-test-"));
  const f = path.join(tempDir, "voice.mp3");
  await exec(ffmpegBin(), ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=300:duration=4", "-af", "volume=-6dB", "-c:a", "libmp3lame", "-b:a", "128k", f]);
  sampleMp3 = await readFile(f);
});

after(async () => {
  globalThis.fetch = originalFetch;
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  await rm(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  for (const k of ENV_KEYS) delete process.env[k];
  process.env.AUDIO_DIR = await mkdtemp(path.join(tempDir, "run-"));
  process.env.ELEVENLABS_API_KEY = "test-el-key";
});

type Call = { url: string; body: Record<string, any> };
function capture(handler?: (body: Record<string, any>) => number): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    calls.push({ url: String(input), body });
    const status = handler ? handler(body) : 200;
    if (status !== 200) return new Response("err", { status });
    return new Response(new Uint8Array(sampleMp3), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  }) as typeof fetch;
  return calls;
}

describe("morning-show rebuild: voices and eleven_v3", () => {
  it("uses Jessica for Whiskey Neeks and Liam for J Rock", () => {
    assert.equal(DEFAULT_ELEVENLABS_VOICE_WHISKEY, "cgSgspJ2msm6clMCkdW9");
    assert.equal(DEFAULT_ELEVENLABS_VOICE_JROCK, "TX3LPaxmHKxFdv7VOQHJ");
  });

  it("defaults to eleven_v3 and falls back to eleven_turbo_v2_5", () => {
    assert.equal(DEFAULT_ELEVENLABS_MODEL, "eleven_v3");
    assert.equal(ELEVENLABS_FALLBACK_MODEL, "eleven_turbo_v2_5");
    assert.deepEqual(elevenLabsModelChain("eleven_v3"), ["eleven_v3", "eleven_turbo_v2_5"]);
    assert.deepEqual(elevenLabsModelChain("eleven_multilingual_v2"), ["eleven_multilingual_v2"]);
  });

  it("sends eleven_v3 only settings it accepts", () => {
    const v3 = elevenLabsVoiceSettingsFor("eleven_v3", { stability: 0.27, style: 0.6, speed: 0.95 }) as Record<string, unknown>;
    assert.equal(v3.stability, 0);
    assert.equal((elevenLabsVoiceSettingsFor("eleven_v3", { stability: 0.36, style: 0.4, speed: 1 }) as Record<string, unknown>).stability, 0.5);
    assert.equal(v3.speed, undefined);
    assert.equal(elevenLabsSupportsContext("eleven_v3"), false);
    const turbo = elevenLabsVoiceSettingsFor("eleven_turbo_v2_5", { stability: 0.3, style: 0.5, speed: 0.95 }) as Record<string, unknown>;
    assert.equal(turbo.speed, 0.95);
    assert.equal(elevenLabsSupportsContext("eleven_turbo_v2_5"), true);
  });

  it("retries on eleven_turbo_v2_5 when eleven_v3 errors, for solo and dialogue", async () => {
    let calls = capture((body) => (body.model_id === "eleven_v3" ? 500 : 200));
    const solo = await synthesize("Quick toss test line for the valley.", "host", { activeListeners: 1 });
    assert.ok(solo);
    assert.deepEqual(calls.map((c) => c.body.model_id), ["eleven_v3", "eleven_turbo_v2_5"]);
    assert.equal(calls[1]!.body.voice_settings.speed !== undefined, true);

    calls = capture((body) => (body.model_id === "eleven_v3" ? 400 : 200));
    const duo = await synthesizeDialogue(
      [
        { role: "host", text: "Thanks for calling in, Dana!" },
        { role: "cohost", text: "Love it, Dana." },
      ],
      { activeListeners: 1 },
    );
    assert.ok(duo);
    assert.deepEqual(calls.map((c) => c.body.model_id), ["eleven_v3", "eleven_turbo_v2_5", "eleven_turbo_v2_5"]);
    assert.equal(calls[2]!.body.previous_text, "Thanks for calling in, Dana!");
  });

  it("keeps the zero-listener gate: nothing fresh is generated with no listeners", async () => {
    const calls = capture();
    const out = await synthesize("Nobody is listening right now, so skip this.", "cohost", { activeListeners: 0 });
    assert.equal(out, null);
    assert.equal(calls.length, 0);
  });
});

describe("morning-show rebuild: less talk and minimal banter", () => {
  it("plays 3 or 4 songs straight between host breaks", () => {
    const runs: number[] = [];
    let run = 0;
    const doubled = [...ROTATION, ...ROTATION];
    for (const slot of doubled) {
      if (slot === "song") run += 1;
      else {
        if (run) runs.push(run);
        run = 0;
      }
    }
    assert.ok(runs.length >= 2);
    for (const n of runs.slice(1)) assert.ok(n === 3 || n === 4, "songs between breaks: " + n);
    assert.ok(!ROTATION.includes("id" as never));
  });

  it("keeps ordinary breaks solo", () => {
    assert.equal(DUO_ON_ORDINARY_BREAKS, false);
  });

  it("gives call-in reactions 3 or 4 lines of two-host dialogue (Jeff, Dec 19)", () => {
    assert.equal(CALLIN_REACTION_MIN_TURNS, 3);
    assert.equal(CALLIN_REACTION_MAX_TURNS, 4);
    assert.ok(CALLIN_REACTION_MAX_WORDS_SHORT >= 70);
    assert.match(callinReactionSystemPrompt("Whiskey Neeks", "J Rock"), /3 or 4 lines/);
    const input = { transcript: "Loving the country music from Kelowna tonight", callerName: "Dana", clock: "It's 8 PM", opener: "host" as const };
    const two = [
      { speaker: "host" as const, text: "Thanks Dana, glad you like the country music from Kelowna." },
      { speaker: "cohost" as const, text: "Kelowna knows good country music." },
    ];
    assert.ok(callinReactionProblems(two, input).includes("too few turns"));
    const five = [...two, ...two, two[0]!];
    assert.ok(callinReactionProblems(five, input).includes("too many turns"));
  });

  it("keeps dialogue turn gaps tight", () => {
    assert.ok(DIALOGUE_GAP_MS >= 80 && DIALOGUE_GAP_MS <= 160, "gap " + DIALOGUE_GAP_MS);
  });
});

describe("morning-show rebuild: soft music bed", () => {
  it("lays Clear Air under a host clip with a short tail, keeping the voice level", async () => {
    assert.equal(MUSIC_BED_UNDER_LU, 22);
    const file = path.join(tempDir, "bed-test.mp3");
    await exec(ffmpegBin(), ["-y", "-hide_banner", "-loglevel", "error", "-i", path.join(tempDir, "voice.mp3"), "-c:a", "copy", file]);
    const before = (await measureLufs(file))!;
    const ok = await mixMusicBed(file);
    assert.equal(ok, true);
    const { stdout } = await exec("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).catch(async () => {
      return exec(ffmpegBin().replace(/ffmpeg$/, "ffprobe"), ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]);
    });
    const dur = Number(stdout.trim());
    assert.ok(dur > 4.3 && dur < 5.0, "duration with tail " + dur);
    const afterLufs = (await measureLufs(file))!;
    assert.ok(Math.abs(afterLufs - before) < 1.5, `voice level kept: ${before} -> ${afterLufs}`);
  });

  it("bakes the bed into cached host clips and can be switched off", async () => {
    const calls = capture();
    const withBed = await synthesize("Bed on test line for Okanagan Radio.", "host", { activeListeners: 1 });
    assert.ok(withBed);
    assert.equal(calls.length, 1);
    assert.ok(withBed.durationMs > 4300, "bed tail " + withBed.durationMs);
    process.env.MUSIC_BED_DISABLE = "1";
    const dry = await synthesize("Bed off test line for Okanagan Radio.", "host", { activeListeners: 1 });
    assert.ok(dry);
    assert.ok(dry.durationMs < withBed.durationMs, `dry ${dry.durationMs} < bed ${withBed.durationMs}`);
  });
});
