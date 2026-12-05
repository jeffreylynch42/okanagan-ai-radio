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
  llmApiKey: string;
  llmBaseUrl: string;
  llmModel: string;
  ttsApiKey: string;
  ttsBaseUrl: string;
  ttsModel: string;
  ttsVoice: string;
  ttsInstructions: string;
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

export function loadConfig(): AppConfig {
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

  return {
    stationName: process.env.STATION_NAME?.trim() || "Okanagan AI Radio",
    hostName,
    city: process.env.STATION_CITY?.trim() || "Kelowna",
    region: process.env.STATION_REGION?.trim() || "the Okanagan",
    latitude: num(process.env.STATION_LAT, 49.888),
    longitude: num(process.env.STATION_LON, -119.496),
    timezone: process.env.STATION_TIMEZONE?.trim() || "America/Vancouver",
    passcode: process.env.STATION_PASSCODE?.trim() ?? "",
    adminPasscode: process.env.ADMIN_PASSCODE?.trim() ?? "",
    llmApiKey: llmKey,
    llmBaseUrl: llmBase,
    llmModel: process.env.LLM_MODEL?.trim() || "gpt-4o-mini",
    ttsApiKey: ttsKey,
    ttsBaseUrl: ttsBase,
    ...ttsChoice(),
    ttsInstructions: process.env.TTS_INSTRUCTIONS?.trim() || ttsInstructionsFor(hostName),
    libraryDir: process.env.LIBRARY_DIR?.trim() || "",
    contentRefreshMs: Math.max(5, num(process.env.CONTENT_REFRESH_MINUTES, 15)) * 60_000,
    requestLimitPerHour: Math.max(1, num(process.env.REQUEST_LIMIT_PER_HOUR, 6)),
    requestMinIntervalMs: Math.max(10, num(process.env.REQUEST_MIN_INTERVAL_SECONDS, 180)) * 1000,
  };
}

// Classic country-radio host. gpt-4o-mini-tts honors these; tts-1 ignores them.
// Default voice is "ash": clear and warm. Override with TTS_VOICE if a different read is preferred.
export function ttsInstructionsFor(hostName: string) {
  return `You are ${hostName}, an upbeat, warm, classic North American country-radio DJ on Okanagan Radio in Kelowna. Bright energy and a real smile in the voice. Confident, punchy delivery with natural pacing, like a live local morning-drive host. Lean into the station name and song titles. Canadian English. Not shouty, not cheesy, not theatrical, not robotic, not whispery. Hit the first word cleanly, at full volume, with no fade-in.`;
}

export const DEFAULT_TTS_INSTRUCTIONS = ttsInstructionsFor(HOST_NAME);

function ttsChoice() {
  const model = process.env.TTS_MODEL?.trim() || "gpt-4o-mini-tts";
  const voice = process.env.TTS_VOICE?.trim() || "ash";
  // The first Render blueprint pinned tts-1 / alloy. Treat that pair as unmigrated.
  if (model === "tts-1" && (voice === "alloy" || !process.env.TTS_VOICE)) {
    return { ttsModel: "gpt-4o-mini-tts", ttsVoice: "ash" };
  }
  return { ttsModel: model, ttsVoice: voice };
}
