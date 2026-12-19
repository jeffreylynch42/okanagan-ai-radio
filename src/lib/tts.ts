import { stationSettingsModule } from "@/lib/station-settings-bridge";
import { execFile } from "child_process";
import { createHash } from "crypto";
import { access, mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { promisify } from "util";
import { parseFile } from "music-metadata";
import { ELEVENLABS_FALLBACK_MODEL, loadConfig, type AppConfig } from "@/lib/config";
import { ffmpegBin } from "@/lib/ffmpeg";
import { libraryRoot } from "@/lib/library";
import { DEFAULT_HOST_SPEED } from "@/lib/tts-speed";
import { INNER_PAUSE_KEEP_S, INNER_PAUSE_TRIGGER_S, elevenLabsLineVariation, lineVariation, pitchFilter } from "@/lib/voice-human";

const exec = promisify(execFile);

export type SynthResult = {
  url: string;
  durationMs: number;
  engine: "cloud" | "espeak";
};

export type VoiceRole = "host" | "cohost";

export type SynthOptions = {
  /** Active live listener count; when <= 0, fresh synthesis is skipped (cached clips still replay). */
  activeListeners?: number;
  /** Explicit override to allow or block fresh synthesis (e.g. true for admin previews). */
  allowGenerate?: boolean;
};

export const ELEVENLABS_VOICE_SETTINGS = {
  stability: 0.48,
  similarity_boost: 0.78,
  style: 0.18,
  use_speaker_boost: true,
} as const;

// ElevenLabs speaks at its natural pace (1.0) by default. Jeff (Dec 18): the hosts are "a little
// too fast", so the ElevenLabs voices run slightly slower. ElevenLabs accepts 0.7 to 1.2.
export const ELEVENLABS_BASE_SPEED = 0.95;
// Bumped when the ElevenLabs delivery changes (Dec 18 evening: per-line stability/style/speed and
// dialogue continuity), so clips cached with the old fixed settings are regenerated.
const EL_DELIVERY_TAG = "\ndelivery4-v3-bed";
export const ELEVENLABS_SPEED_MIN = 0.7;
export const ELEVENLABS_SPEED_MAX = 1.2;

/**
 * ElevenLabs voice_settings.speed for the current host speed. Normally ELEVENLABS_BASE_SPEED; if the
 * speaking speed was deliberately changed from the default (TTS_SPEED or /admin), it scales in
 * proportion, clamped to the range ElevenLabs accepts.
 */
export function elevenLabsSpeed(base: number = hostSpeed()) {
  const override = Number(process.env.ELEVENLABS_SPEED);
  let speed = ELEVENLABS_BASE_SPEED;
  if (Number.isFinite(override) && override > 0) speed = override;
  else if (Math.abs(base - DEFAULT_HOST_SPEED) > 0.001) speed = ELEVENLABS_BASE_SPEED * (base / DEFAULT_HOST_SPEED);
  speed = Math.min(ELEVENLABS_SPEED_MAX, Math.max(ELEVENLABS_SPEED_MIN, speed));
  return Math.round(speed * 1000) / 1000;
}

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
  const config = loadConfig();
  if (config.elevenLabsApiKey || config.ttsApiKey) return "cloud";
  if (espeakAvailable ?? (espeakAvailable = await commandExists(process.env.ESPEAK_BIN || "espeak-ng"))) {
    return "espeak";
  }
  return "browser";
}

export function shouldGenerateFreshTts(options?: SynthOptions): boolean {
  if (options?.allowGenerate === false) return false;
  if (options?.allowGenerate === true) return true;
  if (typeof options?.activeListeners === "number" && options.activeListeners <= 0) return false;
  return true;
}

export function elevenLabsVoiceId(role: VoiceRole, config: Pick<AppConfig, "elevenLabsVoiceWhiskey" | "elevenLabsVoiceJrock"> = loadConfig()): string {
  return role === "cohost" ? config.elevenLabsVoiceJrock : config.elevenLabsVoiceWhiskey;
}

// FM studio-mic broadcast polish for spoken clips (Jeff, Dec 18 2026: more radio-like, pizzazz).
// No pitch shifting: EQ, light compression and a peak ceiling only, so voices keep their natural pitch.
export const BROADCAST_MIC_FILTER = [
  "highpass=f=75",
  "bass=g=2.5:f=150:w=0.7",
  "equalizer=f=3800:t=q:w=1.0:g=2.5",
  "treble=g=1.5:f=10000",
  "acompressor=threshold=-18dB:ratio=3:attack=8:release=120:makeup=2",
].join(",");

// ---------- soft music bed under host breaks ----------
// Jeff picked the audition mix (Dec 18 2026): the station's own instrumental "Clear Air" laid
// softly under the hosts, about 22 LU below the voices, with a smooth fade-in and fade-out and
// light ducking while they talk. MUSIC_BED_DISABLE=1 turns it off.
export const MUSIC_BED_FILE = "clear-air.mp3";
export const MUSIC_BED_UNDER_LU = 22;
export const MUSIC_BED_START_S = 20;
export const MUSIC_BED_FADE_IN_S = 0.8;
export const MUSIC_BED_FADE_OUT_S = 1.6;
export const MUSIC_BED_TAIL_S = 0.6;

export function musicBedPath() {
  const custom = process.env.MUSIC_BED_PATH?.trim();
  return custom || path.join(process.cwd(), "public", "music", MUSIC_BED_FILE);
}

export function musicBedEnabled() {
  return process.env.MUSIC_BED_DISABLE !== "1";
}

/**
 * Mix the soft bed under a finished host clip, in place. The clip gets a short musical tail so the
 * bed fades out after the last word. If anything fails the dry clip is kept.
 */
export async function mixMusicBed(file: string) {
  if (!musicBedEnabled()) return false;
  const bed = musicBedPath();
  if (!(await exists(bed))) return false;
  const tmp = file + ".bed.mp3";
  const bedTmp = file + ".bedonly.wav";
  try {
    const voiceLufs = (await measureLufs(file)) ?? DIALOGUE_TARGET_LUFS;
    const voiceS = (await durationMs(file)) / 1000;
    const totalS = voiceS + MUSIC_BED_TAIL_S;
    const bedLufs = await measureLufs(bed);
    const bedGain = bedLufs === null ? -22 : Math.round((voiceLufs - MUSIC_BED_UNDER_LU - bedLufs) * 10) / 10;
    const fadeOutStart = Math.max(0, totalS - MUSIC_BED_FADE_OUT_S);
    await exec(
      ffmpegBin(),
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-stream_loop", "-1", "-ss", String(MUSIC_BED_START_S), "-i", bed,
        "-t", totalS.toFixed(3),
        "-af",
        `lowpass=f=7000,aresample=44100,aformat=channel_layouts=stereo,volume=${bedGain}dB,` +
          `afade=t=in:st=0:d=${MUSIC_BED_FADE_IN_S},afade=t=out:st=${fadeOutStart.toFixed(3)}:d=${MUSIC_BED_FADE_OUT_S}`,
        "-c:a", "pcm_s16le", bedTmp,
      ],
      { timeout: 30_000 },
    );
    await exec(
      ffmpegBin(),
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", file, "-i", bedTmp,
        "-filter_complex",
        `[0:a]aresample=44100,aformat=channel_layouts=stereo,apad=pad_dur=${MUSIC_BED_TAIL_S}[v];` +
          "[v]asplit=2[vm][sc];" +
          "[1:a][sc]sidechaincompress=threshold=0.03:ratio=3:attack=15:release=250[bd];" +
          "[vm][bd]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.89:level=disabled[out]",
        "-map", "[out]",
        "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2",
        tmp,
      ],
      { timeout: 60_000 },
    );
    await rename(tmp, file);
    return true;
  } catch (error) {
    console.error("[radio] could not mix music bed", error);
    await unlinkQuiet(tmp);
    return false;
  } finally {
    await unlinkQuiet(bedTmp);
  }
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

// Stable disk-cache key for repeatable clips (sponsor reads, vote reminders, intros, station IDs).
export function clipCacheKey(provider: string, model: string, voiceId: string, text: string, speed?: number) {
  const clean = text.replace(/\s+/g, " ").trim();
  const pace = speed === undefined ? "" : `\nspeed${speed}`;
  return createHash("sha256")
    .update(`${provider}\n${model}\n${voiceId}${pace}\n${clean}`)
    .digest("hex")
    .slice(0, 24);
}

export function dialogueCacheKey(
  provider: string,
  turns: Array<{ model: string; voiceId: string; text: string; speed?: number }>,
) {
  const h = createHash("sha256");
  h.update(`dialogue\n${provider}\n`);
  for (const t of turns) {
    const clean = t.text.replace(/\s+/g, " ").trim();
    const pace = t.speed === undefined ? "" : `\nspeed${t.speed}`;
    h.update(`${t.model}\n${t.voiceId}${pace}\n${clean}\n`);
  }
  return h.digest("hex").slice(0, 24);
}

type CloudVoice = { model: string; voice: string; instructions: string; speed?: number; pitch?: number };

export type ElevenLabsDelivery = {
  settings?: { stability: number; style: number; speed: number };
  previousText?: string;
  nextText?: string;
};

/**
 * ElevenLabs models to try, in order: the configured model, then eleven_turbo_v2_5 when the
 * configured model is eleven_v3. OpenAI follows after all of these.
 */
export function elevenLabsModelChain(model: string): string[] {
  return model === "eleven_v3" ? [model, ELEVENLABS_FALLBACK_MODEL] : [model];
}

// eleven_v3 stability: Jeff's auditions used 0.5 (Natural). Lower is more expressive (Creative),
// higher is steadier (Robust). Mapped from the per-line variation so lines still vary a little.
export const V3_STABILITY_CREATIVE = 0.0;
export const V3_STABILITY_NATURAL = 0.5;

export function elevenLabsVoiceSettingsFor(model: string, settings: { stability: number; style: number; speed: number }) {
  if (model !== "eleven_v3") return { ...ELEVENLABS_VOICE_SETTINGS, ...settings };
  // eleven_v3 ignores speed; keep stability/similarity/style, drop speed.
  return {
    stability: settings.stability < 0.31 ? V3_STABILITY_CREATIVE : V3_STABILITY_NATURAL,
    similarity_boost: ELEVENLABS_VOICE_SETTINGS.similarity_boost,
    style: settings.style,
    use_speaker_boost: ELEVENLABS_VOICE_SETTINGS.use_speaker_boost,
  };
}

/** True when the model accepts previous_text/next_text (eleven_v3 rejects them with HTTP 400). */
export function elevenLabsSupportsContext(model: string) {
  return model !== "eleven_v3";
}

// ElevenLabs primary synthesis. Never applies asetrate/atempo pitch shifting so voices stay natural.
async function synthesizeElevenLabsRaw(
  text: string,
  target: string,
  voiceId: string,
  model: string,
  config: AppConfig,
  delivery: ElevenLabsDelivery = {},
) {
  const url = `${config.elevenLabsBaseUrl}/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "xi-api-key": config.elevenLabsApiKey,
      "Content-Type": "application/json",
      Accept: "audio/mpeg",
    },
    body: JSON.stringify({
      text,
      model_id: model,
      voice_settings: elevenLabsVoiceSettingsFor(model, delivery.settings ?? elevenLabsLineVariation(elevenLabsSpeed(), text)),
      // Dialogue continuity: neighbouring turns shape the intonation so lines flow like a conversation.
      // eleven_v3 does not support these and answers 400, so they are only sent to other models.
      ...(elevenLabsSupportsContext(model) && delivery.previousText ? { previous_text: delivery.previousText } : {}),
      ...(elevenLabsSupportsContext(model) && delivery.nextText ? { next_text: delivery.nextText } : {}),
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`elevenlabs tts ${response.status} ${model} ${voiceId}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length) throw new Error(`elevenlabs tts empty audio ${model} ${voiceId}`);
  await writeFile(target, bytes);
  await tightenPauses(target);
}

// Clean broadcast loudness normalization (-16 LUFS) + lead-in pad without pitch/timbre distortion.
// Applies the FM studio-mic chain in place. On failure the clip is left as it was.
async function applyBroadcastPolish(file: string) {
  const tmp = file + ".fm.mp3";
  try {
    await exec(
      ffmpegBin(),
      ["-y", "-hide_banner", "-loglevel", "error", "-i", file, "-af", BROADCAST_MIC_FILTER, "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", tmp],
      { timeout: 25_000 },
    );
    await rename(tmp, file);
  } catch (error) {
    console.error("[radio] could not apply broadcast polish", error);
    await unlinkQuiet(tmp);
  }
}

async function normalizeAndPad(file: string, ms = TTS_LEAD_IN_MS) {
  const tmp = `${file}.norm.mp3`;
  try {
    await applyBroadcastPolish(file);
    const lufs = await measureLufs(file);
    const gain = lufs === null ? 0 : Math.round(Math.max(-12, Math.min(12, DIALOGUE_TARGET_LUFS - lufs)) * 10) / 10;
    const filters = [
      gain !== 0 ? `volume=${gain}dB` : null,
      `adelay=${ms}:all=true`,
      "alimiter=limit=0.95:level=false",
    ]
      .filter(Boolean)
      .join(",");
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
        filters,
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
    console.error("[radio] could not normalize/pad speech clip", error);
    await unlinkQuiet(tmp);
    await padLeadingSilence(file, ms);
  }
}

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
  await tightenPauses(target);
  await shiftPitch(target, voice.pitch ?? 1);
  await applyBroadcastPolish(target);
  await padLeadingSilence(target);
  await mixMusicBed(target);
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

export { DEFAULT_HOST_SPEED } from "@/lib/tts-speed";

// Added to whatever voice instructions are configured, so it applies even when they are set in env.
export const PACE_INSTRUCTIONS =
  " Delivery: upbeat, friendly commercial radio pace, natural and conversational, with natural breaths and subtle pitch inflection. Keep every word clear.";

export function hostSpeed() {
  try {
    // Speaking speed saved in /admin wins; otherwise TTS_SPEED or the 1.2 default.
    const mod = stationSettingsModule();
    return mod.getStationSettings().hostSpeed;
  } catch {
    const raw = Number(process.env.TTS_SPEED);
    if (Number.isFinite(raw) && raw >= 0.75 && raw <= 1.5) return raw;
    return DEFAULT_HOST_SPEED;
  }
}

// Instructions before the per-line delivery nudge, so the cache key stays stable.
function baseInstructions(role: VoiceRole, voice: CloudVoice) {
  const config = loadConfig();
  if (voice.model !== config.ttsModel) return voice.instructions;
  return withPace(role === "cohost" ? config.cohostInstructions : config.ttsInstructions);
}

function withPace(instructions: string) {
  return instructions.includes("commercial radio pace") ? instructions : instructions + PACE_INSTRUCTIONS;
}

function primaryVoice(role: VoiceRole = "host", text = ""): CloudVoice & { pitch: number } {
  const config = loadConfig();
  const variation = lineVariation(hostSpeed(), text);
  const base = role === "cohost" ? config.cohostInstructions : config.ttsInstructions;
  return {
    model: config.ttsModel,
    voice: role === "cohost" ? config.cohostVoice : config.ttsVoice,
    instructions: withPace(base) + variation.nudge,
    speed: variation.speed,
    pitch: variation.pitch,
  };
}

function fallbackVoice(): CloudVoice {
  // tts-1 ignores instructions; a slight speed bump keeps the fallback from dragging.
  return { model: "tts-1", voice: "onyx", instructions: "", speed: 1.08 };
}

export async function synthesize(
  text: string,
  role: VoiceRole = "host",
  options?: SynthOptions,
): Promise<SynthResult | null> {
  const config = loadConfig();
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 1800);
  if (!clean) return null;
  const canGenerate = shouldGenerateFreshTts(options);

  // 1. ElevenLabs primary TTS (natural voice, no pitch-shift filter, persistent clip cache).
  if (config.elevenLabsApiKey) {
    const voiceId = elevenLabsVoiceId(role, config);
    for (const model of elevenLabsModelChain(config.elevenLabsModel)) {
      const hash = clipCacheKey("elevenlabs", model, voiceId, clean + EL_DELIVERY_TAG, elevenLabsSpeed());
      const hit = await cached(hash, "cloud").catch(() => null);
      if (hit) return hit;
      if (!canGenerate) return null;
      const mp3Path = path.join(audioDir(), `${hash}.mp3`);
      try {
        await mkdir(audioDir(), { recursive: true });
        await synthesizeElevenLabsRaw(clean, mp3Path, voiceId, model, config);
        await normalizeAndPad(mp3Path);
        await mixMusicBed(mp3Path);
        return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(mp3Path), engine: "cloud" };
      } catch (error) {
        await unlinkQuiet(mp3Path);
        console.error("[radio] elevenlabs tts failed", model, voiceId, error);
      }
    }
  }

  // 2. OpenAI TTS fallback (when ElevenLabs is unset or returns an error / quota exhaustion).
  if (config.ttsApiKey) {
    const tries: CloudVoice[] = [primaryVoice(role, clean)];
    if (tries[0]!.model !== "tts-1" || tries[0]!.voice !== "onyx") tries.push(fallbackVoice());
    for (const voice of tries) {
      const hash = cacheKey("cloud-human1", voice.model, voice.voice, baseInstructions(role, voice), clean, hostSpeed());
      const hit = await cached(hash, "cloud").catch(() => null);
      if (hit) return hit;
      if (!canGenerate) return null;
      const mp3Path = path.join(audioDir(), `${hash}.mp3`);
      try {
        await mkdir(audioDir(), { recursive: true });
        await synthesizeCloud(clean, mp3Path, voice);
        return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(mp3Path), engine: "cloud" };
      } catch (error) {
        await unlinkQuiet(mp3Path);
        console.error("[radio] cloud tts failed", voice.model, voice.voice, error);
      }
    }
  }

  // 3. Local espeak fallback.
  if (espeakAvailable ?? (espeakAvailable = await commandExists(process.env.ESPEAK_BIN || "espeak-ng"))) {
    const hash = cacheKey("espeak", "espeak", "espeak", "", clean);
    const hit = await cached(hash, "espeak").catch(() => null);
    if (hit) return hit;
    if (!canGenerate) return null;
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

// ---------- two-voice breaks ----------

// Loudness every dialogue turn is matched to, so both co-hosts sit at the same level.
export const DIALOGUE_TARGET_LUFS = -16;
// Silence between turns, on top of whatever natural lead the next clip has. Short, so it
// plays like a quick reaction rather than two separate recordings.
// Tight conversational pacing (Dec 18 2026 audition mix used 70 to 140 ms).
export const DIALOGUE_GAP_MS = 120;
// Trailing silence kept at the end of each turn before the gap.
const TAIL_KEEP_S = 0.06;

export type DialogueTurn = { role: VoiceRole; text: string };

async function elevenLabsTurnClip(text: string, role: VoiceRole, config: AppConfig, delivery: ElevenLabsDelivery = {}, model = config.elevenLabsModel) {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 900);
  if (!clean) return null;
  const voiceId = elevenLabsVoiceId(role, config);
  const hash = clipCacheKey("elevenlabs-turn", model, voiceId, clean + EL_DELIVERY_TAG + "\u0001" + (delivery.previousText ?? "") + "\u0001" + (delivery.nextText ?? ""), elevenLabsSpeed());
  const file = path.join(audioDir(), `turn-${hash}.mp3`);
  if (await exists(file)) return file;
  await mkdir(audioDir(), { recursive: true });
  try {
    await synthesizeElevenLabsRaw(clean, file, voiceId, model, config, delivery);
    return file;
  } catch (error) {
    await unlinkQuiet(file);
    throw error;
  }
}

async function cloudClip(text: string, role: VoiceRole): Promise<string | null> {
  const clean = text.replace(/\s+/g, " ").trim().slice(0, 900);
  const voice = primaryVoice(role, clean);
  if (!clean) return null;
  // Raw clips, without the station lead-in pad; the joined file gets one pad at the very start.
  const hash = cacheKey("cloud-raw-human1", voice.model, voice.voice, baseInstructions(role, voice), clean, hostSpeed());
  const file = path.join(audioDir(), `turn-${hash}.mp3`);
  if (await exists(file)) return file;
  await mkdir(audioDir(), { recursive: true });
  const config = loadConfig();
  const payload: Record<string, unknown> = { model: voice.model, voice: voice.voice, input: clean, response_format: "mp3" };
  if (voice.instructions && !voice.model.startsWith("tts-1")) payload.instructions = voice.instructions;
  if (voice.speed && voice.speed !== 1) payload.speed = voice.speed;
  const response = await fetch(`${config.ttsBaseUrl}/audio/speech`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.ttsApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(25_000),
  });
  if (!response.ok) throw new Error(`tts ${response.status} ${voice.model} ${voice.voice}`);
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
  await tightenPauses(file);
  await shiftPitch(file, voice.pitch);
  return file;
}

// Integrated loudness of a clip in LUFS, or null when ffmpeg cannot measure it.
export async function measureLufs(file: string): Promise<number | null> {
  try {
    const { stderr } = await exec(
      ffmpegBin(),
      ["-hide_banner", "-nostats", "-i", file, "-af", "ebur128=framelog=quiet", "-f", "null", "-"],
      { timeout: 25_000, maxBuffer: 8 * 1024 * 1024 },
    );
    const summary = stderr.slice(stderr.lastIndexOf("Summary:"));
    const m = /I:\s+(-?[\d.]+) LUFS/.exec(summary);
    const value = m ? Number(m[1]) : NaN;
    return Number.isFinite(value) && value > -70 ? value : null;
  } catch {
    return null;
  }
}

// Gentle per-line pitch shift that keeps the tempo. Only used for OpenAI fallback; never used for ElevenLabs.
async function shiftPitch(file: string, factor: number) {
  try {
    const sampleRate = (await parseFile(file)).format.sampleRate || 24000;
    const filter = pitchFilter(factor, sampleRate);
    if (!filter) return;
    const tmp = file + ".pitch.mp3";
    await exec(
      ffmpegBin(),
      ["-y", "-hide_banner", "-loglevel", "error", "-i", file, "-af", filter, "-c:a", "libmp3lame", "-b:a", "128k", tmp],
      { timeout: 25_000 },
    );
    await rename(tmp, file);
  } catch (error) {
    console.error("[radio] could not shift pitch", error);
    await unlinkQuiet(file + ".pitch.mp3");
  }
}

// Longest pause kept inside a spoken clip. Longer gaps are shortened to this, never removed
// entirely, and the start of the clip is never touched.
export const MAX_INNER_PAUSE_S = INNER_PAUSE_KEEP_S;
export const INNER_PAUSE_OVER_S = INNER_PAUSE_TRIGGER_S;

export async function tightenPauses(file: string) {
  const tmp = file + ".tight.mp3";
  try {
    await exec(
      ffmpegBin(),
      [
        "-y", "-hide_banner", "-loglevel", "error",
        "-i", file,
        "-af",
        "silenceremove=start_periods=0:stop_periods=-1:stop_threshold=-45dB:stop_duration=" + INNER_PAUSE_TRIGGER_S + ":stop_silence=" + INNER_PAUSE_KEEP_S + ":detection=rms",
        "-c:a", "libmp3lame", "-b:a", "128k",
        tmp,
      ],
      { timeout: 25_000 },
    );
    await rename(tmp, file);
  } catch (error) {
    console.error("[radio] could not tighten pauses", error);
    await unlinkQuiet(tmp);
  }
}

// Join already-rendered turn clips into one broadcast clip: each turn is gain-matched to the
// same loudness, only its trailing silence is trimmed (the start of a line is never touched),
// turns are separated by a short gap, and the whole clip gets the usual lead-in pad.
export async function joinTurns(files: string[], target: string, gapMs = DIALOGUE_GAP_MS) {
  const gains: number[] = [];
  for (const file of files) {
    await applyBroadcastPolish(file);
    const lufs = await measureLufs(file);
    const gain = lufs === null ? 0 : Math.max(-12, Math.min(12, DIALOGUE_TARGET_LUFS - lufs));
    gains.push(Math.round(gain * 10) / 10);
  }
  const inputs: string[] = [];
  for (const file of files) inputs.push("-i", file);
  const chains: string[] = [];
  const labels: string[] = [];
  files.forEach((_, i) => {
    const lead = i === 0 ? TTS_LEAD_IN_MS : gapMs;
    chains.push(
      `[${i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `volume=${gains[i]}dB,` +
        // Trim trailing silence only: reverse, drop leading quiet, reverse back.
        `areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=${TAIL_KEEP_S},areverse,` +
        `adelay=${lead}:all=true[t${i}]`,
    );
    labels.push(`[t${i}]`);
  });
  chains.push(`${labels.join("")}concat=n=${files.length}:v=0:a=1,alimiter=limit=0.95:level=false[out]`);
  const tmp = `${target}.join.mp3`;
  await exec(
    ffmpegBin(),
    [
      "-y", "-hide_banner", "-loglevel", "error",
      ...inputs,
      "-filter_complex", chains.join(";"),
      "-map", "[out]",
      "-c:a", "libmp3lame", "-b:a", "128k", "-ar", "44100", "-ac", "2",
      tmp,
    ],
    { timeout: 60_000 },
  );
  await rename(tmp, target);
  return { gains };
}

function dialogueKey(turns: DialogueTurn[]) {
  const h = createHash("sha256");
  h.update(`dialogue\nspeed${hostSpeed()}\npause${INNER_PAUSE_TRIGGER_S}/${INNER_PAUSE_KEEP_S}\nhuman1\npad${TTS_LEAD_IN_MS}\ngap${DIALOGUE_GAP_MS}\nlufs${DIALOGUE_TARGET_LUFS}\n`);
  for (const t of turns) {
    const config = loadConfig();
    const v =
      t.role === "cohost"
        ? { model: config.ttsModel, voice: config.cohostVoice, instructions: withPace(config.cohostInstructions) }
        : { model: config.ttsModel, voice: config.ttsVoice, instructions: withPace(config.ttsInstructions) };
    h.update(`${v.model}\n${v.voice}\n${v.instructions}\n${t.text}\n`);
  }
  return h.digest("hex").slice(0, 24);
}

// A two-voice break as one clip. Tries ElevenLabs primary first (no pitch shift), then falls
// back to OpenAI TTS if ElevenLabs is unset or fails. Returns null when no cloud voice is
// configured, when fresh synthesis is gated off (0 listeners) and uncached, or when all providers fail.
export async function synthesizeDialogue(
  turns: DialogueTurn[],
  options?: SynthOptions,
): Promise<SynthResult | null> {
  const config = loadConfig();
  if ((!config.elevenLabsApiKey && !config.ttsApiKey) || !turns.length) return null;
  const canGenerate = shouldGenerateFreshTts(options);

  // 1. ElevenLabs primary two-voice synthesis.
  if (config.elevenLabsApiKey) {
    for (const model of elevenLabsModelChain(config.elevenLabsModel)) {
      const elHash = dialogueCacheKey(
        "elevenlabs" + EL_DELIVERY_TAG,
        turns.map((t) => ({
          model,
          voiceId: elevenLabsVoiceId(t.role, config),
          text: t.text,
          speed: elevenLabsSpeed(),
        })),
      );
      const hit = await cached(elHash, "cloud").catch(() => null);
      if (hit) return hit;
      if (!canGenerate) return null;
      const files: string[] = [];
      try {
        for (const [n, t] of turns.entries()) {
          const file = await elevenLabsTurnClip(t.text, t.role, config, {
            previousText: n > 0 ? turns[n - 1]!.text : undefined,
            nextText: n < turns.length - 1 ? turns[n + 1]!.text : undefined,
          }, model);
          if (!file) throw new Error("empty dialogue turn");
          files.push(file);
        }
        const target = path.join(audioDir(), `${elHash}.mp3`);
        await joinTurns(files, target);
        for (const file of files) await unlinkQuiet(file);
        await mixMusicBed(target);
        return { url: `/api/media/${elHash}.mp3`, durationMs: await durationMs(target), engine: "cloud" };
      } catch (error) {
        for (const file of files) await unlinkQuiet(file);
        console.error("[radio] elevenlabs dialogue tts failed", model, error);
      }
    }
  }

  // 2. OpenAI TTS fallback.
  if (!config.ttsApiKey) return null;
  const hash = dialogueKey(turns);
  const hit = await cached(hash, "cloud").catch(() => null);
  if (hit) return hit;
  if (!canGenerate) return null;
  const files: string[] = [];
  try {
    for (const t of turns) {
      const file = await cloudClip(t.text, t.role);
      if (!file) return null;
      files.push(file);
    }
    const target = path.join(audioDir(), `${hash}.mp3`);
    await joinTurns(files, target);
    await mixMusicBed(target);
    for (const file of files) await unlinkQuiet(file);
    return { url: `/api/media/${hash}.mp3`, durationMs: await durationMs(target), engine: "cloud" };
  } catch (error) {
    for (const file of files) await unlinkQuiet(file);
    console.error("[radio] dialogue tts failed", error);
    return null;
  }
}

// ---------- admin voice preview ----------
// Renders one piece of text in any OpenAI voice and instructions through the same join step the
// station uses (matched to the station loudness, usual lead-in), so a sample sounds as it would on
// air. Nothing is aired or cached for air. Used by POST /api/admin/voice-preview.

export const PREVIEW_VOICES: string[] = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse", "marin", "cedar"];
export const PREVIEW_MAX_TEXT = 900;
export const PREVIEW_MAX_INSTRUCTIONS = 700;
export const PREVIEW_DAILY_CAP = 60;

let previewDay = "";
let previewCount = 0;

export function reservePreview() {
  const day = new Date().toISOString().slice(0, 10);
  if (day !== previewDay) {
    previewDay = day;
    previewCount = 0;
  }
  if (previewCount >= PREVIEW_DAILY_CAP) return false;
  previewCount += 1;
  return true;
}

export type VoicePreviewInput = { voice: string; instructions?: string; text: string; model?: string; speed?: number; stationPace?: boolean };

export async function renderVoicePreview(input: VoicePreviewInput): Promise<{ audio: Buffer; lufs: number | null; durationMs: number }> {
  const config = loadConfig();
  if (!config.ttsApiKey) throw new Error("no tts key");
  const model = input.model?.trim() || config.ttsModel;
  const payload: Record<string, unknown> = { model, voice: input.voice, input: input.text, response_format: "mp3" };
  // stationPace renders exactly as the station airs it now: pace instructions, host speed and tightened pauses.
  const variation = input.stationPace ? lineVariation(input.speed ?? hostSpeed(), input.text) : null;
  const instructions = input.stationPace
    ? (withPace(input.instructions ?? "") + (variation?.nudge ?? "")).trim()
    : input.instructions;
  if (instructions && !model.startsWith("tts-1")) payload.instructions = instructions;
  const speed = variation ? variation.speed : (input.speed ?? 1);
  if (speed !== 1) payload.speed = speed;
  const response = await fetch(`${config.ttsBaseUrl}/audio/speech`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.ttsApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`tts ${response.status} ${model} ${input.voice}`);
  await mkdir(audioDir(), { recursive: true });
  const stamp = createHash("sha256").update(`${Date.now()}${Math.random()}`).digest("hex").slice(0, 16);
  const raw = path.join(audioDir(), `preview-raw-${stamp}.mp3`);
  const out = path.join(audioDir(), `preview-${stamp}.mp3`);
  try {
    await writeFile(raw, Buffer.from(await response.arrayBuffer()));
    if (input.stationPace) {
      await tightenPauses(raw);
      if (variation) await shiftPitch(raw, variation.pitch);
    }
    await joinTurns([raw], out);
    return { audio: await readFile(out), lufs: await measureLufs(out), durationMs: await durationMs(out) };
  } finally {
    await unlinkQuiet(raw);
    await unlinkQuiet(out);
  }
}
