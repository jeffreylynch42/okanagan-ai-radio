import { execFile } from "child_process";
import { createHash } from "crypto";
import { access, mkdir, rename, unlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { parseFile } from "music-metadata";
import { loadConfig } from "@/lib/config";
import { ffmpegBin } from "@/lib/ffmpeg";
import { libraryRoot } from "@/lib/library";

const exec = promisify(execFile);

export type SynthResult = {
  url: string;
  durationMs: number;
  engine: "cloud" | "espeak";
};

let espeakAvailable: boolean | null = null;
let ffmpegAvailable: boolean | null = null;

function audioDir() {
  const configured = process.env.AUDIO_DIR?.trim();
  if (configured) return configured;
  // Keep spoken clips beside the song library so a restart does not break the schedule.
  if (process.env.LIBRARY_DIR?.trim()) return path.join(path.dirname(libraryRoot()), "audio");
  return path.join(tmpdir(), "okanagan-ai-radio");
}

async function commandExists(command: string) {
  try {
    await exec("which", [command]);
    return true;
  } catch {
    return false;
  }
}

export async function availableVoice(): Promise<"cloud" | "espeak" | "browser"> {
  if (loadConfig().ttsApiKey) return "cloud";
  if (espeakAvailable ?? (espeakAvailable = await commandExists(process.env.ESPEAK_BIN || "espeak-ng"))) {
    return "espeak";
  }
  return "browser";
}

// Leading pad so a late start or MP3 encoder delay does not eat the first word.
export const TTS_LEAD_IN_MS = 350;

export function estimateSpeechMs(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4000, Math.round((words / 2.45) * 1000) + 600) + TTS_LEAD_IN_MS;
}

async function durationMs(file: string) {
  const meta = await parseFile(file);
  const seconds = meta.format.duration;
  if (!seconds || !Number.isFinite(seconds)) throw new Error("no duration");
  return Math.round(seconds * 1000);
}

type CloudVoice = { model: string; voice: string; instructions: string; speed?: number };

async function synthesizeCloud(text: string, target: string, voice: CloudVoice) {
  const config = loadConfig();
  const payload: Record<string, unknown> = {
    model: voice.model,
    voice: voice.voice,
    input: text,
    response_format: "mp3",
  };
  if (voice.instructions && !voice.model.startsWith("tts-1")) payload.instructions = voice.instructions;
  if (voice.speed && voice.speed !== 1) payload.speed = voice.speed;
  const response = await fetch(`${config.ttsBaseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.ttsApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`tts ${response.status} ${voice.model}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(target, bytes);
  await padLeadingSilence(target);
}

async function padLeadingSilence(file: string, ms = TTS_LEAD_IN_MS) {
  const tmp = `${file}.pad.mp3`;
  try {
    await exec(
      ffmpegBin(),
      [
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        file,
        "-af",
        `adelay=${ms}:all=true`,
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        "-ar",
        "44100",
        "-ac",
        "2",
        tmp,
      ],
      { timeout: 25_000 },
    );
    await rename(tmp, file);
  } catch (error) {
    console.error("[radio] could not pad speech clip", error);
    await unlinkQuiet(tmp);
  }
}

async function unlinkQuiet(file: string) {
  try {
    await unlink(file);
  } catch {
    /* no pad file */
  }
}

async function synthesizeEspeak(text: string, mp3: string, wav: string) {
  const bin = process.env.ESPEAK_BIN || "espeak-ng";
  await exec(bin, ["-v", "en-us", "-s", "148", "-w", wav, "--", text], { timeout: 25_000 });
  if (ffmpegAvailable ?? (ffmpegAvailable = await commandExists("ffmpeg"))) {
    await exec(
      "ffmpeg",
      ["-y", "-i", wav, "-ac", "1", "-ar", "22050", "-b:a", "64k", mp3],
      { timeout: 25_000 },
    );
    return mp3;
  }
  return wav;
}

function cacheKey(engine: string, model: string, voice: string, instructions: string, text: string, speed = 1) {
  return createHash("sha256")
    .update(`${engine}\n${voice}\n${model}\n${instructions}\nspeed${speed}\npad${TTS_LEAD_IN_MS}\n${text}`)
    .digest("hex")
    .slice(0, 24);
}

async function cached(
  hash: string,
  engine: "cloud" | "espeak",
): Promise<SynthResult | null> {
  const dir = audioDir();
  await mkdir(dir, { recursive: true });
  const mp3Path = path.join(dir, `${hash}.mp3`);
  const wavPath = path.join(dir, `${hash}.wav`);
  if (await exists(mp3Path)) {
    return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(mp3Path), engine };
  }
  if (engine === "espeak" && (await exists(wavPath))) {
    return { url: `/api/media/${hash}.wav`, durationMs: await durationMs(wavPath), engine };
  }
  return null;
}

function primaryVoice(): CloudVoice {
  const config = loadConfig();
  return { model: config.ttsModel, voice: config.ttsVoice, instructions: config.ttsInstructions };
}

function fallbackVoice(): CloudVoice {
  // tts-1 ignores instructions; a slight speed bump keeps the fallback from dragging.
  return { model: "tts-1", voice: "onyx", instructions: "", speed: 1.08 };
}

export async function synthesize(text: string): Promise<SynthResult | null> {
  const config = loadConfig();
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 1800);
  if (!clean) return null;
  if (config.ttsApiKey) {
    const tries = [primaryVoice()];
    if (tries[0]!.model !== "tts-1" || tries[0]!.voice !== "onyx") tries.push(fallbackVoice());
    for (const voice of tries) {
      const hash = cacheKey("cloud", voice.model, voice.voice, voice.instructions, clean, voice.speed ?? 1);
      const hit = await cached(hash, "cloud").catch(() => null);
      if (hit) return hit;
      try {
        const mp3Path = path.join(audioDir(), `${hash}.mp3`);
        await mkdir(audioDir(), { recursive: true });
        await synthesizeCloud(clean, mp3Path, voice);
        return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(mp3Path), engine: "cloud" };
      } catch (error) {
        console.error("[radio] cloud tts failed", voice.model, voice.voice, error);
      }
    }
  }
  if (espeakAvailable ?? (espeakAvailable = await commandExists(process.env.ESPEAK_BIN || "espeak-ng"))) {
    const hash = cacheKey("espeak", "espeak", "espeak", "", clean);
    const hit = await cached(hash, "espeak").catch(() => null);
    if (hit) return hit;
    try {
      const mp3Path = path.join(audioDir(), `${hash}.mp3`);
      const wavPath = path.join(audioDir(), `${hash}.wav`);
      await mkdir(audioDir(), { recursive: true });
      const produced = await synthesizeEspeak(clean, mp3Path, wavPath);
      try {
        if (produced.endsWith(".mp3")) await padLeadingSilence(produced);
      } catch {
        /* still playable */
      }
      const name = path.basename(produced);
      return { url: `/api/media/${name}`, durationMs: await durationMs(produced), engine: "espeak" };
    } catch (error) {
      console.error("[radio] espeak failed", error);
    }
  }
  return null;
}

async function exists(file: string) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

export function mediaPath(name: string) {
  if (!/^[a-f0-9]{24}\.(mp3|wav)$/.test(name)) return null;
  const root = path.resolve(audioDir());
  const full = path.resolve(root, name);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}
