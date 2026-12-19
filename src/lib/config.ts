import { stationSettingsModule } from "@/lib/station-settings-bridge";
export type AppConfig = {
  stationName: string;
  hostName: string;
  city: string;
  region: string;
  latitude: number;
  longitude: number;
  timezone: string;
  passcode: string;
  adminPasscode: string;
  /** Extra revocable admin passcodes (ADMIN_EXTRA_PASSCODES, comma- or newline-separated). */
  adminExtraPasscodes: string[];
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  ttsApiKey: string;
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsInstructions: string;
  elevenLabsApiKey: string;
  elevenLabsBaseUrl: string;
  elevenLabsModel: string;
  elevenLabsVoiceWhiskey: string;
  elevenLabsVoiceJrock: string;
  cohostName: string;
  cohostVoice: string;
  cohostInstructions: string;
  banterEnabled: boolean;
  libraryDir: string;
  contentRefreshMs: number;
  requestLimitPerHour: number;
  requestMinIntervalMs: number;
};

function num(value: string | undefined, fallback: number) {
  if (!value) return fallback;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

// On-air DJ name. Override with the HOST_NAME env var.
export const HOST_NAME = "Lakeshore Luke";

// ElevenLabs defaults. Dec 18 2026 evening: Jeff picked the eleven_v3 audition voices, so the
// default model is eleven_v3 (most expressive), with eleven_turbo_v2_5 and then OpenAI as fallbacks.
// Whiskey Neeks (host): Jessica — playful, bright, warm conversational North American female.
export const DEFAULT_ELEVENLABS_MODEL = "eleven_v3";
export const ELEVENLABS_FALLBACK_MODEL = "eleven_turbo_v2_5";
export const DEFAULT_ELEVENLABS_VOICE_WHISKEY = "cgSgspJ2msm6clMCkdW9";
// J Rock (cohost): Liam, friendly conversational American male. Jeff picked Liam from the Dec 18 2026
// audition clips (Jessica from Pair A + Liam from Pair B). Before that: Roger, and earlier Chris.
export const DEFAULT_ELEVENLABS_VOICE_JROCK = "TX3LPaxmHKxFdv7VOQHJ";

export function loadConfig(): AppConfig {
  return applyStationSettings(loadEnvConfig());
}

/** Environment and built-in defaults only, before any Host & Station Settings saved in /admin. */
/** The station is branded "Okanagan Radio"; the older "Okanagan AI Radio" name is mapped to it. */
function publicStationName(value: string | undefined) {
  const name = value?.trim();
  if (!name || /^okanagan ai radio$/i.test(name)) return "Okanagan Radio";
  return name;
}

export function loadEnvConfig(): AppConfig {
  const hostName = process.env.HOST_NAME?.trim() || HOST_NAME;
  const llmKey = process.env.LLM_API_KEY?.trim() ?? "";
  const llmBase = (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const ttsBase = (process.env.TTS_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
  const ttsDisabled = process.env.TTS_DISABLE === "1";
  const llmIsOpenAi =
    !process.env.LLM_BASE_URL || process.env.LLM_BASE_URL.includes("api.openai.com");
  const ttsKey = ttsDisabled
    ? ""
    : (process.env.TTS_API_KEY?.trim() || (llmIsOpenAi && !process.env.TTS_BASE_URL ? llmKey : ""));
  const elevenLabsKey = ttsDisabled ? "" : (process.env.ELEVENLABS_API_KEY?.trim() ?? "");
  const elevenLabsBase = (process.env.ELEVENLABS_BASE_URL || "https://api.elevenlabs.io/v1").replace(/\/$/, "");

  return {
    stationName: publicStationName(process.env.STATION_NAME),
    hostName,
    city: process.env.STATION_CITY?.trim() || "Kelowna",
    region: process.env.STATION_REGION?.trim() || "the Okanagan",
    latitude: num(process.env.STATION_LAT, 49.888),
    longitude: num(process.env.STATION_LON, -119.496),
    timezone: process.env.STATION_TIMEZONE?.trim() || "America/Vancouver",
    passcode: process.env.STATION_PASSCODE?.trim() ?? "",
    adminPasscode: process.env.ADMIN_PASSCODE?.trim() ?? "",
    adminExtraPasscodes: parsePasscodeList(process.env.ADMIN_EXTRA_PASSCODES),
    llmApiKey: llmKey,
    llmBaseUrl: llmBase,
    llmModel: process.env.LLM_MODEL?.trim() || "gpt-4o-mini",
    ttsApiKey: ttsKey,
    ttsBaseUrl: ttsBase,
    ...ttsChoice(),
    elevenLabsApiKey: elevenLabsKey,
    elevenLabsBaseUrl: elevenLabsBase,
    elevenLabsModel: process.env.ELEVENLABS_MODEL?.trim() || DEFAULT_ELEVENLABS_MODEL,
    elevenLabsVoiceWhiskey: process.env.ELEVENLABS_VOICE_WHISKEY?.trim() || DEFAULT_ELEVENLABS_VOICE_WHISKEY,
    elevenLabsVoiceJrock: process.env.ELEVENLABS_VOICE_JROCK?.trim() || DEFAULT_ELEVENLABS_VOICE_JROCK,
    ttsInstructions: process.env.TTS_INSTRUCTIONS?.trim() || ttsInstructionsFor(hostName),
    cohostName: process.env.COHOST_NAME?.trim() || COHOST_NAME,
    // Same model and price as Luke, a clearly different (female) voice.
    cohostVoice: process.env.COHOST_VOICE?.trim() || COHOST_VOICE,
    cohostInstructions:
      process.env.COHOST_TTS_INSTRUCTIONS?.trim() ||
      cohostInstructionsFor(process.env.COHOST_NAME?.trim() || COHOST_NAME, hostName),
    // Two-host banter needs the writing step. BANTER_DISABLE=1 turns it off.
    banterEnabled: Boolean(llmKey) && process.env.BANTER_DISABLE !== "1",
    libraryDir: process.env.LIBRARY_DIR?.trim() || "",
    contentRefreshMs: Math.max(5, num(process.env.CONTENT_REFRESH_MINUTES, 15)) * 60_000,
    requestLimitPerHour: Math.max(1, num(process.env.REQUEST_LIMIT_PER_HOUR, 6)),
    requestMinIntervalMs: Math.max(10, num(process.env.REQUEST_MIN_INTERVAL_SECONDS, 180)) * 1000,
  };
}

// Upbeat small-town country-radio host. gpt-4o-mini-tts honors these; tts-1 ignores them.
// The first tonight-calm prompt made Luke sound flat and sad, so this one asks for energy and a smile.
export function ttsInstructionsFor(hostName: string) {
  return `You are ${hostName}, a friendly, outgoing co-host of a small-town country radio station, Okanagan Radio in Kelowna, reading a short live break. Upbeat, warm and energetic, with a real smile in your voice, like the local DJ everybody likes who loves the valley and the music. Easy, natural pace, about the speed of a relaxed chat, with natural emphasis on the important words and a bright lift at the start of each line. Sound like you are talking to a friend, never reading. Not cheesy, not shouty, no ad-announcer hype. Even for news, road reports and numbers, stay clear and straight but warm and engaged, never flat or gloomy. Canadian English. Hit the first word cleanly, at full volume, with no fade-in.`;
}

export const DEFAULT_TTS_INSTRUCTIONS = ttsInstructionsFor(HOST_NAME);

// Co-host. Renamed from Kalamalka Kate to Jamie (Jeff, Dec 8). Override with COHOST_NAME.
export const COHOST_NAME = "Jamie";
export const COHOST_VOICE = "coral";

// How the co-host opens every segment she speaks in. Added in code (withCohostOpener), not by the writer.
export const COHOST_OPENER = "What's up, Kelowna? It's your girl Jamie.";

// First names the two use with each other on air.
export function shortName(name: string) {
  const clean = name.trim().replace(/\s+/g, " ");
  // The original "Place + first name" DJ names go by their first name ("Lakeshore Luke" -> "Luke").
  // Any other multi-word name is a nickname said in full ("Whiskey Neeks", "J Rock").
  if (/^(lakeshore luke|kalamalka kate)$/i.test(clean)) return clean.split(" ").at(-1)!;
  return clean;
}

export function cohostInstructionsFor(cohostName: string, hostName: string) {
  return `You are ${cohostName}, one of the two equal co-hosts of a small-town country radio station, Okanagan Radio in Kelowna, trading lines with your fellow co-host ${shortName(hostName)}. Bright, warm and easygoing, with a real smile in your voice and a playful, teasing edge, like the friend who always has a comeback. Easy, natural pace, about the speed of a relaxed chat, conversational, reacting to what was just said. Not cheesy, not shouty, no ad-announcer hype. For news, roads and numbers, stay clear and straight but warm. Canadian English. Hit the first word cleanly, at full volume, with no fade-in.`;
}

// Brighter, more expressive male voice on the same model at the same price.
const BRIGHT_VOICE = "verse";

function ttsChoice() {
  const model = process.env.TTS_MODEL?.trim() || "gpt-4o-mini-tts";
  // "ash" was the sedate first default and reads low and flat; treat it like an unset voice.
  const voice = process.env.TTS_VOICE?.trim() || "ash";
  if (model === "gpt-4o-mini-tts" && voice === "ash") return { ttsModel: model, ttsVoice: BRIGHT_VOICE };
  // The first Render blueprint pinned tts-1 / alloy. Treat that pair as unmigrated.
  if (model === "tts-1" && (voice === "alloy" || !process.env.TTS_VOICE)) {
    return { ttsModel: "gpt-4o-mini-tts", ttsVoice: BRIGHT_VOICE };
  }
  return { ttsModel: model, ttsVoice: voice };
}

/** Split a comma- or newline-separated list of passcodes; trims entries and drops empty ones. */
export function parsePasscodeList(raw: string | undefined) {
  return (raw ?? "")
    .split(/[,\r\n]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

// Applies Host & Station Settings saved in /admin. Loaded lazily to avoid an import cycle.
function applyStationSettings(config: AppConfig): AppConfig {
  try {
    const mod = stationSettingsModule();
    const settings = mod.getStationSettings();
    return {
      ...config,
      hostName: settings.host.name,
      cohostName: settings.cohost.name,
      ttsVoice: settings.host.voice,
      cohostVoice: settings.cohost.voice,
      ttsInstructions: settings.host.voiceStyle,
      cohostInstructions: settings.cohost.voiceStyle,
    };
  } catch {
    return config;
  }
}
