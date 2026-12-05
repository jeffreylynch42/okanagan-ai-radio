import { execFile } from "child_process";
import { createHash } from "crypto";
import { access, mkdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { parseFile } from "music-metadata";
import { loadConfig } from "@/lib/config";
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

export function estimateSpeechMs(text: string) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4000, Math.round((words / 2.45) * 1000) + 600);
}

async function durationMs(file: string) {
  const meta = await parseFile(file);
  const seconds = meta.format.duration;
  if (!seconds || !Number.isFinite(seconds)) throw new Error("no duration");
  return Math.round(seconds * 1000);
}

async function synthesizeCloud(text: string, target: string) {
  const config = loadConfig();
  const response = await fetch(`${config.ttsBaseUrl}/audio/speech`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.ttsApiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: config.ttsModel,
      voice: config.ttsVoice,
      input: text,
      response_format: "mp3",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`tts ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  await writeFile(target, bytes);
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

async function cached(clean: string, engine: "cloud" | "espeak"): Promise<SynthResult | null> {
  const config = loadConfig();
  const hash = createHash("sha256")
    .update(`${engine}\n${config.ttsVoice}\n${config.ttsModel}\n${clean}`)
    .digest("hex")
    .slice(0, 24);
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

export async function synthesize(text: string): Promise<SynthResult | null> {
  const config = loadConfig();
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 1800);
  if (!clean) return null;
  if (config.ttsApiKey) {
    const hit = await cached(clean, "cloud").catch(() => null);
    if (hit) return hit;
    try {
      const hash = createHash("sha256")
        .update(`cloud\n${config.ttsVoice}\n${config.ttsModel}\n${clean}`)
        .digest("hex")
        .slice(0, 24);
      const mp3Path = path.join(audioDir(), `${hash}.mp3`);
      await synthesizeCloud(clean, mp3Path);
      return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(mp3Path), engine: "cloud" };
    } catch (error) {
      console.error("[radio] cloud tts failed", error);
    }
  }
  if (espeakAvailable ?? (espeakAvailable = await commandExists(process.env.ESPEAK_BIN || "espeak-ng"))) {
    const hit = await cached(clean, "espeak").catch(() => null);
    if (hit) return hit;
    try {
      const hash = createHash("sha256")
        .update(`espeak\n${config.ttsVoice}\n${config.ttsModel}\n${clean}`)
        .digest("hex")
        .slice(0, 24);
      const mp3Path = path.join(audioDir(), `${hash}.mp3`);
      const wavPath = path.join(audioDir(), `${hash}.wav`);
      const produced = await synthesizeEspeak(clean, mp3Path, wavPath);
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
