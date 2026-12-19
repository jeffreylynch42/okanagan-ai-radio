
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { promisify } from "node:util";
import { DEFAULT_ELEVENLABS_VOICE_JROCK, DEFAULT_ELEVENLABS_VOICE_WHISKEY } from "./config";
import { ffmpegBin } from "./ffmpeg";
import {
  EL_SPEED_MAX,
  EL_SPEED_MIN,
  EL_STABILITY_MAX,
  EL_STABILITY_MIN,
  EL_STYLE_MAX,
  EL_STYLE_MIN,
  elevenLabsLineVariation,
} from "./voice-human";
import { synthesize, synthesizeDialogue } from "./tts";

const exec = promisify(execFile);
const ENV_KEYS = ["AUDIO_DIR", "ELEVENLABS_API_KEY", "ELEVENLABS_VOICE_JROCK", "TTS_API_KEY", "TTS_DISABLE", "ELEVENLABS_SPEED"] as const;
let saved: Record<string, string | undefined> = {};
let tempDir = "";
let sampleMp3: Buffer;
const originalFetch = globalThis.fetch;

before(async () => {
  for (const k of ENV_KEYS) saved[k] = process.env[k];
  tempDir = await mkdtemp(path.join(tmpdir(), "radio-jrock-test-"));
  const f = path.join(tempDir, "fixture.mp3");
  await exec(ffmpegBin(), ["-y", "-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.6", "-c:a", "libmp3lame", "-b:a", "128k", f]);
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
function capture(): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: JSON.parse(String(init?.body ?? "{}")) });
    return new Response(new Uint8Array(sampleMp3), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  }) as typeof fetch;
  return calls;
}

describe("new J Rock voice and per-line delivery", () => {
  it("uses Liam for J Rock and keeps Jessica for Whiskey Neeks", () => {
    assert.equal(DEFAULT_ELEVENLABS_VOICE_JROCK, "TX3LPaxmHKxFdv7VOQHJ");
    assert.equal(DEFAULT_ELEVENLABS_VOICE_WHISKEY, "cgSgspJ2msm6clMCkdW9");
  });

  it("keeps stability, style and speed inside the expressive ranges for many lines", () => {
    const lines = [
      "Here it comes!",
      "What's next?",
      "J Rock here on Okanagan Radio.",
      "That was Vineyard Road, and coming up next is a brand new one for the valley, so stick around with us here in Kelowna for more smooth country all evening long.",
    ];
    for (const line of lines) {
      for (let i = 0; i < 20; i += 1) {
        const v = elevenLabsLineVariation(0.95, line, () => i / 20);
        assert.ok(v.stability >= EL_STABILITY_MIN && v.stability <= EL_STABILITY_MAX, "stability " + v.stability);
        assert.ok(v.style >= EL_STYLE_MIN && v.style <= EL_STYLE_MAX, "style " + v.style);
        assert.ok(v.speed >= EL_SPEED_MIN && v.speed <= EL_SPEED_MAX, "speed " + v.speed);
      }
    }
    assert.deepEqual([EL_STABILITY_MIN, EL_STABILITY_MAX, EL_STYLE_MIN, EL_STYLE_MAX, EL_SPEED_MIN, EL_SPEED_MAX], [0.24, 0.38, 0.3, 0.72, 0.89, 1.03]);
  });

  it("is deterministic for the same line and varies between different lines", () => {
    const a = elevenLabsLineVariation(0.95, "Coming up next, Vineyard Road.");
    assert.deepEqual(a, elevenLabsLineVariation(0.95, "Coming up next, Vineyard Road."));
    const set = new Set<string>();
    for (let i = 0; i < 30; i += 1) {
      const v = elevenLabsLineVariation(0.95, "Line number " + i + " on Okanagan Radio tonight.");
      set.add(v.stability + "/" + v.style + "/" + v.speed);
    }
    assert.ok(set.size >= 25, "distinct deliveries " + set.size);
  });

  it("sends per-line settings and J Rock's new voice, and replays the cached clip without another call", async () => {
    const calls = capture();
    const line = "J Rock here on Okanagan Radio. Coming up next, Vineyard Road.";
    const first = await synthesize(line, "cohost", { activeListeners: 1 });
    assert.ok(first);
    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.url.includes("/text-to-speech/TX3LPaxmHKxFdv7VOQHJ"));
    const vs = calls[0]!.body.voice_settings;
    const want = elevenLabsLineVariation(0.95, line);
    // Default model is eleven_v3: stability is Creative (0.0) or Natural (0.5), and speed is not sent.
    assert.ok(vs.stability === 0 || vs.stability === 0.5, "v3 stability " + vs.stability);
    assert.equal(vs.style, want.style);
    assert.equal(vs.speed, undefined);
    assert.equal(calls[0]!.body.model_id, "eleven_v3");
    assert.equal(calls[0]!.body.previous_text, undefined);
    const again = await synthesize(line, "cohost", { activeListeners: 0 });
    assert.equal(again?.url, first.url);
    assert.equal(calls.length, 1);
  });

  it("does not send previous_text or next_text to eleven_v3, which rejects them", async () => {
    const calls = capture();
    const turns = [
      { role: "host" as const, text: "Whiskey Neeks here, and J Rock is with me." },
      { role: "cohost" as const, text: "You bet. Here's a good one for the drive home." },
      { role: "host" as const, text: "Turn it up, Kelowna!" },
    ];
    const out = await synthesizeDialogue(turns, { activeListeners: 2 });
    assert.ok(out);
    assert.equal(calls.length, 3);
    assert.equal(calls[0]!.body.previous_text, undefined);
    assert.equal(calls[0]!.body.next_text, undefined);
    assert.equal(calls[1]!.body.previous_text, undefined);
    assert.equal(calls[1]!.body.next_text, undefined);
    assert.ok(calls[1]!.url.includes("TX3LPaxmHKxFdv7VOQHJ"));
    assert.equal(calls[2]!.body.previous_text, undefined);
    assert.equal(calls[2]!.body.next_text, undefined);
    const cachedHit = await synthesizeDialogue(turns, { activeListeners: 0 });
    assert.equal(cachedHit?.url, out.url);
    assert.equal(calls.length, 3);
  });
});
