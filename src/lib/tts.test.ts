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
  loadEnvConfig,
} from "./config";
import { ffmpegBin } from "./ffmpeg";
import {
  availableVoice,
  clipCacheKey,
  dialogueCacheKey,
  elevenLabsVoiceId,
  shouldGenerateFreshTts,
  synthesize,
  synthesizeDialogue,
} from "./tts";

const exec = promisify(execFile);

const ENV_KEYS = [
  "AUDIO_DIR",
  "ELEVENLABS_API_KEY",
  "ELEVENLABS_BASE_URL",
  "ELEVENLABS_MODEL",
  "ELEVENLABS_VOICE_WHISKEY",
  "ELEVENLABS_VOICE_JROCK",
  "TTS_API_KEY",
  "TTS_BASE_URL",
  "TTS_DISABLE",
  "LLM_API_KEY",
] as const;

let savedEnv: Record<string, string | undefined> = {};
let tempDir = "";
let sampleMp3: Buffer;
const originalFetch = globalThis.fetch;

before(async () => {
  for (const key of ENV_KEYS) savedEnv[key] = process.env[key];
  tempDir = await mkdtemp(path.join(tmpdir(), "radio-tts-test-"));
  const mp3File = path.join(tempDir, "fixture.mp3");
  await exec(ffmpegBin(), [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:duration=0.6",
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    "-ar",
    "44100",
    "-ac",
    "1",
    mp3File,
  ]);
  sampleMp3 = await readFile(mp3File);
});

after(async () => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

beforeEach(async () => {
  globalThis.fetch = originalFetch;
  for (const key of ENV_KEYS) delete process.env[key];
  const runDir = await mkdtemp(path.join(tempDir, "run-"));
  process.env.AUDIO_DIR = runDir;
});

function mp3Response() {
  return new Response(new Uint8Array(sampleMp3), {
    status: 200,
    headers: { "Content-Type": "audio/mpeg" },
  });
}

describe("ElevenLabs TTS, OpenAI fallback, clip caching, and zero-listener gating", () => {
  it("loads ElevenLabs defaults and voice overrides cleanly", () => {
    process.env.ELEVENLABS_API_KEY = "test-el-key";
    const cfg = loadEnvConfig();
    assert.equal(cfg.elevenLabsApiKey, "test-el-key");
    assert.equal(cfg.elevenLabsModel, DEFAULT_ELEVENLABS_MODEL);
    assert.equal(cfg.elevenLabsVoiceWhiskey, DEFAULT_ELEVENLABS_VOICE_WHISKEY);
    assert.equal(cfg.elevenLabsVoiceJrock, DEFAULT_ELEVENLABS_VOICE_JROCK);
    assert.equal(elevenLabsVoiceId("host", cfg), DEFAULT_ELEVENLABS_VOICE_WHISKEY);
    assert.equal(elevenLabsVoiceId("cohost", cfg), DEFAULT_ELEVENLABS_VOICE_JROCK);

    process.env.ELEVENLABS_MODEL = "eleven_flash_v2_5";
    process.env.ELEVENLABS_VOICE_WHISKEY = "voice_w";
    process.env.ELEVENLABS_VOICE_JROCK = "voice_j";
    const custom = loadEnvConfig();
    assert.equal(custom.elevenLabsModel, "eleven_flash_v2_5");
    assert.equal(elevenLabsVoiceId("host", custom), "voice_w");
    assert.equal(elevenLabsVoiceId("cohost", custom), "voice_j");
  });

  it("reports availableVoice as cloud when only ELEVENLABS_API_KEY is set", async () => {
    process.env.ELEVENLABS_API_KEY = "test-el-key";
    assert.equal(await availableVoice(), "cloud");
  });

  it("synthesizes solo clips with ElevenLabs primary and caches repeatable clips on disk", async () => {
    process.env.ELEVENLABS_API_KEY = "test-el-key";
    process.env.TTS_API_KEY = "test-openai-key";
    const calls: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      calls.push({ url, headers, body });
      return mp3Response();
    }) as typeof fetch;

    const line = "Imagine Floors in Kelowna and Penticton — thanks Mark for the twenty bucks!";
    const first = await synthesize(line, "host", { activeListeners: 2 });
    assert.ok(first);
    assert.equal(first.engine, "cloud");
    assert.ok(first.durationMs > 300);
    assert.equal(calls.length, 1);
    assert.ok(calls[0]!.url.includes(`/text-to-speech/${DEFAULT_ELEVENLABS_VOICE_WHISKEY}?output_format=mp3_44100_128`));
    assert.equal(calls[0]!.headers["xi-api-key"], "test-el-key");
    assert.equal(calls[0]!.body.model_id, DEFAULT_ELEVENLABS_MODEL);
    assert.equal(calls[0]!.body.text, line);

    // Second call with the same text replays from disk cache with 0 API calls (even at 0 listeners).
    const second = await synthesize(line, "host", { activeListeners: 0 });
    assert.ok(second);
    assert.equal(second.url, first.url);
    assert.equal(calls.length, 1);
  });

  it("produces deterministic clipCacheKey and dialogueCacheKey hashes", () => {
    const a = clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v1", "  Hello   Kelowna! ");
    const b = clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v1", "Hello Kelowna!");
    const c = clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v2", "Hello Kelowna!");
    assert.equal(a, b);
    assert.notEqual(a, c);
    assert.match(a, /^[a-f0-9]{24}$/);

    const d1 = dialogueCacheKey("elevenlabs", [
      { model: "eleven_turbo_v2_5", voiceId: "v1", text: "Hey J Rock!" },
      { model: "eleven_turbo_v2_5", voiceId: "v2", text: "Hey Whiskey!" },
    ]);
    const d2 = dialogueCacheKey("elevenlabs", [
      { model: "eleven_turbo_v2_5", voiceId: "v1", text: "Hey  J Rock!" },
      { model: "eleven_turbo_v2_5", voiceId: "v2", text: "Hey Whiskey!" },
    ]);
    assert.equal(d1, d2);
    assert.match(d1, /^[a-f0-9]{24}$/);
  });

  it("falls back automatically to OpenAI TTS when ElevenLabs returns 401/402/429/500", async () => {
    process.env.ELEVENLABS_API_KEY = "test-el-key";
    process.env.TTS_API_KEY = "test-openai-key";
    for (const status of [401, 402, 429, 500]) {
      const urls: string[] = [];
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        urls.push(url);
        if (url.includes("elevenlabs.io")) {
          return new Response("quota or error", { status });
        }
        return mp3Response();
      }) as typeof fetch;

      const result = await synthesize(`Fallback test for status ${status}`, "cohost", { activeListeners: 1 });
      assert.ok(result, `expected fallback result for status ${status}`);
      assert.equal(result.engine, "cloud");
      // eleven_v3, then eleven_turbo_v2_5, then OpenAI.
      assert.equal(urls.length, 3);
      assert.ok(urls[0]!.includes("api.elevenlabs.io"));
      assert.ok(urls[1]!.includes("api.elevenlabs.io"));
      assert.ok(urls[2]!.includes("api.openai.com/v1/audio/speech"));
    }
  });

  it("uses ElevenLabs for two-host dialogue, caches it, and falls back to OpenAI on error", async () => {
    process.env.ELEVENLABS_API_KEY = "test-el-key";
    process.env.TTS_API_KEY = "test-openai-key";
    const urls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return mp3Response();
    }) as typeof fetch;

    const turns = [
      { role: "host" as const, text: "Whiskey on the Rocks on Okanagan Radio!" },
      { role: "cohost" as const, text: "Smooth modern country all day in the valley." },
    ];
    const first = await synthesizeDialogue(turns, { activeListeners: 3 });
    assert.ok(first);
    assert.equal(urls.length, 2);
    assert.ok(urls[0]!.includes(DEFAULT_ELEVENLABS_VOICE_WHISKEY));
    assert.ok(urls[1]!.includes(DEFAULT_ELEVENLABS_VOICE_JROCK));

    // Cached replay hits disk with 0 API calls, even at 0 listeners.
    const cachedHit = await synthesizeDialogue(turns, { activeListeners: 0 });
    assert.ok(cachedHit);
    assert.equal(cachedHit.url, first.url);
    assert.equal(urls.length, 2);

    // On ElevenLabs 429, dialogue falls back cleanly to OpenAI.
    const fallbackUrls: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      fallbackUrls.push(url);
      if (url.includes("elevenlabs.io")) return new Response("rate limited", { status: 429 });
      return mp3Response();
    }) as typeof fetch;
    const fb = await synthesizeDialogue(
      [
        { role: "host", text: "Fresh weather update for Kelowna." },
        { role: "cohost", text: "Grab a jacket by the lake." },
      ],
      { activeListeners: 1 },
    );
    assert.ok(fb);
    assert.ok(fallbackUrls.some((u) => u.includes("elevenlabs.io")));
    assert.ok(fallbackUrls.some((u) => u.includes("api.openai.com/v1/audio/speech")));
  });

  it("gates fresh TTS generation when activeListeners === 0", async () => {
    assert.equal(shouldGenerateFreshTts({ activeListeners: 0 }), false);
    assert.equal(shouldGenerateFreshTts({ activeListeners: -1 }), false);
    assert.equal(shouldGenerateFreshTts({ activeListeners: 1 }), true);
    assert.equal(shouldGenerateFreshTts({ activeListeners: 0, allowGenerate: true }), true);
    assert.equal(shouldGenerateFreshTts({ activeListeners: 5, allowGenerate: false }), false);
    assert.equal(shouldGenerateFreshTts(undefined), true);

    process.env.ELEVENLABS_API_KEY = "test-el-key";
    process.env.TTS_API_KEY = "test-openai-key";
    let fetchCalls = 0;
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return mp3Response();
    }) as typeof fetch;

    const solo = await synthesize("Uncached live weather break for an empty room.", "host", { activeListeners: 0 });
    assert.equal(solo, null);
    const duo = await synthesizeDialogue(
      [
        { role: "host", text: "Uncached banter line one." },
        { role: "cohost", text: "Uncached banter line two." },
      ],
      { activeListeners: 0 },
    );
    assert.equal(duo, null);
    assert.equal(fetchCalls, 0);
  });
});
