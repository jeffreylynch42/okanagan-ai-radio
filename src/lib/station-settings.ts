import { registerStationSettings } from "@/lib/station-settings-bridge";
// Host & Station Settings saved from /admin (Jeff and Niko). Overrides live in
// station-settings.json beside the song library on the persistent disk. Anything not saved keeps
// the value the station uses today (environment variables and built-in defaults), so with no file
// on disk nothing on air changes.
import { randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "fs";
import { rename, unlink, writeFile } from "fs/promises";
import path from "path";
import { loadEnvConfig } from "@/lib/config";
import { DEFAULT_HOST_SPEED, PREVIOUS_DEFAULT_HOST_SPEED } from "@/lib/tts-speed";

export const SETTINGS_VOICES = [
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "fable",
  "nova",
  "onyx",
  "sage",
  "shimmer",
  "verse",
  "marin",
  "cedar",
] as const;

export const NAME_MAX = 40;
export const PERSONA_MAX = 400;
export const VOICE_STYLE_MAX = 400;
export const DIRECTIONS_MAX = 600;
export const SPEED_MIN = 0.9;
export const SPEED_MAX = 1.4;

export type HostSettings = {
  name: string;
  voice: string;
  persona: string;
  voiceStyle: string;
};

export type StationSettings = {
  host: HostSettings;
  cohost: HostSettings;
  hostSpeed: number;
  extraDirections: string;
  callinTopicsEnabled: boolean;
  voteRemindersEnabled: boolean;
  localUpdatesEnabled: boolean;
};

type HostOverrides = Partial<HostSettings>;
export type SettingsOverrides = {
  host?: HostOverrides;
  cohost?: HostOverrides;
  hostSpeed?: number;
  extraDirections?: string;
  callinTopicsEnabled?: boolean;
  voteRemindersEnabled?: boolean;
  localUpdatesEnabled?: boolean;
};

// Same folder as libraryRoot() (beside the song library), computed without loadConfig(): loadConfig
// applies these settings, so calling it from here would recurse.
export function settingsPath() {
  const configured = process.env.LIBRARY_DIR?.trim();
  const root = path.resolve(configured || path.join(process.cwd(), "data", "library"));
  return path.join(path.dirname(root), "station-settings.json");
}

let cached: { file: string; mtimeMs: number; size: number; overrides: SettingsOverrides; updatedAt: number | null } | null =
  null;

function readSaved(): { overrides: SettingsOverrides; updatedAt: number | null } {
  const file = settingsPath();
  try {
    const stat = statSync(file);
    if (cached && cached.file === file && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return { overrides: cached.overrides, updatedAt: cached.updatedAt };
    }
    const parsed = JSON.parse(readFileSync(file, "utf8")) as { overrides?: unknown; updatedAt?: unknown };
    const overrides =
      parsed && typeof parsed.overrides === "object" && parsed.overrides !== null
        ? sanitizeStored(parsed.overrides as Record<string, unknown>)
        : {};
    const updatedAt = typeof parsed?.updatedAt === "number" ? parsed.updatedAt : stat.mtimeMs;
    cached = { file, mtimeMs: stat.mtimeMs, size: stat.size, overrides, updatedAt };
    return { overrides, updatedAt };
  } catch {
    return { overrides: {}, updatedAt: null };
  }
}

// Keeps only well-formed stored values, so a hand-edited or damaged file can never break the station.
function sanitizeStored(raw: Record<string, unknown>): SettingsOverrides {
  const out: SettingsOverrides = {};
  for (const key of ["host", "cohost"] as const) {
    const value = raw[key];
    if (!value || typeof value !== "object") continue;
    const host: HostOverrides = {};
    for (const field of ["name", "voice", "persona", "voiceStyle"] as const) {
      const v = (value as Record<string, unknown>)[field];
      if (typeof v !== "string") continue;
      if (field === "voice" && !(SETTINGS_VOICES as readonly string[]).includes(v)) continue;
      if (field === "name" && (!v.trim() || v.length > NAME_MAX)) continue;
      host[field] = v;
    }
    out[key] = host;
  }
  if (typeof raw.hostSpeed === "number" && raw.hostSpeed >= SPEED_MIN && raw.hostSpeed <= SPEED_MAX) {
    // A saved 1.08 is the pre-Dec 18 default; let it follow the slightly calmer new default.
    if (raw.hostSpeed !== PREVIOUS_DEFAULT_HOST_SPEED) out.hostSpeed = raw.hostSpeed;
  }
  if (typeof raw.extraDirections === "string") out.extraDirections = raw.extraDirections;
  for (const key of ["callinTopicsEnabled", "voteRemindersEnabled", "localUpdatesEnabled"] as const) {
    if (typeof raw[key] === "boolean") out[key] = raw[key];
  }
  return out;
}

function envHostSpeed() {
  const raw = Number(process.env.TTS_SPEED);
  if (Number.isFinite(raw) && raw >= 0.75 && raw <= 1.5 && raw !== PREVIOUS_DEFAULT_HOST_SPEED) return raw;
  return DEFAULT_HOST_SPEED;
}

/** The settings the station uses with nothing saved in /admin. */
export function defaultStationSettings(): StationSettings {
  const config = loadEnvConfig();
  return {
    host: {
      name: config.hostName,
      voice: config.ttsVoice,
      persona: "",
      voiceStyle: config.ttsInstructions,
    },
    cohost: {
      name: config.cohostName,
      voice: config.cohostVoice,
      persona: "",
      voiceStyle: config.cohostInstructions,
    },
    hostSpeed: envHostSpeed(),
    extraDirections: "",
    callinTopicsEnabled: process.env.CALLIN_TOPIC_ENABLED === "1",
    voteRemindersEnabled: true,
    localUpdatesEnabled: true,
  };
}

function merge(defaults: StationSettings, overrides: SettingsOverrides): StationSettings {
  return {
    host: { ...defaults.host, ...(overrides.host ?? {}) },
    cohost: { ...defaults.cohost, ...(overrides.cohost ?? {}) },
    hostSpeed: overrides.hostSpeed ?? defaults.hostSpeed,
    extraDirections: overrides.extraDirections ?? defaults.extraDirections,
    callinTopicsEnabled: overrides.callinTopicsEnabled ?? defaults.callinTopicsEnabled,
    voteRemindersEnabled: overrides.voteRemindersEnabled ?? defaults.voteRemindersEnabled,
    localUpdatesEnabled: overrides.localUpdatesEnabled ?? defaults.localUpdatesEnabled,
  };
}

/** Defaults with any saved overrides applied. Read by file mtime so saves apply to the next break. */
export function getStationSettings(): StationSettings {
  return merge(defaultStationSettings(), readSaved().overrides);
}

export function getSettingsUpdatedAt() {
  return readSaved().updatedAt;
}

export function getSavedOverrides(): SettingsOverrides {
  return readSaved().overrides;
}

export type ValidationResult = { ok: true; overrides: SettingsOverrides } | { ok: false; error: string };

function cleanText(value: string) {
  return value.replace(/\r\n?/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function validateHost(
  label: string,
  raw: unknown,
  current: HostOverrides | undefined,
): { ok: true; value: HostOverrides } | { ok: false; error: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: `${label} must be an object.` };
  const out: HostOverrides = { ...(current ?? {}) };
  for (const [field, value] of Object.entries(raw as Record<string, unknown>)) {
    if (field === "name") {
      if (typeof value !== "string") return { ok: false, error: `${label} name must be text.` };
      const name = cleanText(value).replace(/\s*\n\s*/g, " ");
      if (name.length < 1 || name.length > NAME_MAX) {
        return { ok: false, error: `${label} name must be 1 to ${NAME_MAX} characters.` };
      }
      if (name.includes('"')) return { ok: false, error: `${label} name can't contain quote marks.` };
      out.name = name;
    } else if (field === "voice") {
      if (typeof value !== "string" || !(SETTINGS_VOICES as readonly string[]).includes(value.trim().toLowerCase())) {
        return { ok: false, error: `${label} voice must be one of: ${SETTINGS_VOICES.join(", ")}.` };
      }
      out.voice = value.trim().toLowerCase();
    } else if (field === "persona" || field === "voiceStyle") {
      const max = field === "persona" ? PERSONA_MAX : VOICE_STYLE_MAX;
      const title = field === "persona" ? "personality" : "delivery style";
      if (typeof value !== "string") return { ok: false, error: `${label} ${title} must be text.` };
      const text = cleanText(value);
      if (text.length > max) return { ok: false, error: `${label} ${title} is limited to ${max} characters.` };
      out[field] = text;
    } else {
      return { ok: false, error: `Unknown ${label} field: ${field}.` };
    }
  }
  return { ok: true, value: out };
}

/**
 * Validates a settings patch from the admin page and merges it onto the currently saved overrides.
 * Only fields present in the patch change.
 */
export function validateSettingsPatch(patch: unknown, current: SettingsOverrides = getSavedOverrides()): ValidationResult {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return { ok: false, error: "Send a JSON object." };
  const next: SettingsOverrides = {
    ...current,
  };
  if (current.host) next.host = { ...current.host };
  else delete next.host;
  if (current.cohost) next.cohost = { ...current.cohost };
  else delete next.cohost;
  for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
    if (key === "host" || key === "cohost") {
      const result = validateHost(key === "host" ? "Host 1" : "Host 2", value, current[key]);
      if (!result.ok) return result;
      next[key] = result.value;
    } else if (key === "hostSpeed") {
      const speed = typeof value === "string" ? Number(value) : value;
      if (typeof speed !== "number" || !Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) {
        return { ok: false, error: `Speaking speed must be between ${SPEED_MIN} and ${SPEED_MAX}.` };
      }
      next.hostSpeed = Math.round(speed * 100) / 100;
    } else if (key === "extraDirections") {
      if (typeof value !== "string") return { ok: false, error: "Extra directions must be text." };
      const text = cleanText(value);
      if (text.length > DIRECTIONS_MAX) {
        return { ok: false, error: `Extra directions are limited to ${DIRECTIONS_MAX} characters.` };
      }
      next.extraDirections = text;
    } else if (key === "callinTopicsEnabled" || key === "voteRemindersEnabled" || key === "localUpdatesEnabled") {
      if (typeof value !== "boolean") return { ok: false, error: `${key} must be true or false.` };
      next[key] = value;
    } else {
      return { ok: false, error: `Unknown setting: ${key}.` };
    }
  }
  // Drop host fields that are blank or equal to the default, so saving the form unchanged writes nothing new.
  const defaults = defaultStationSettings();
  for (const key of ["host", "cohost"] as const) {
    const host = next[key];
    if (!host) continue;
    for (const field of ["name", "voice", "voiceStyle"] as const) {
      if (host[field] !== undefined && (host[field]!.trim() === "" || host[field]!.trim() === defaults[key][field].trim())) {
        delete host[field];
      }
    }
    if (host.persona !== undefined && host.persona.trim() === "") delete host.persona;
    if (Object.keys(host).length === 0) delete next[key];
  }
  if (next.hostSpeed !== undefined && next.hostSpeed === defaults.hostSpeed) delete next.hostSpeed;
  if (next.extraDirections !== undefined && next.extraDirections.trim() === "") delete next.extraDirections;
  for (const key of ["callinTopicsEnabled", "voteRemindersEnabled", "localUpdatesEnabled"] as const) {
    if (next[key] !== undefined && next[key] === defaults[key]) delete next[key];
  }
  return { ok: true, overrides: next };
}

let chain: Promise<unknown> = Promise.resolve();
function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.catch(() => undefined);
  return run;
}

async function atomicWrite(file: string, contents: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  await writeFile(temp, contents, "utf8");
  await rename(temp, file);
  cached = null;
}

export function saveSettingsOverrides(overrides: SettingsOverrides, at = Date.now()) {
  return lock(async () => {
    await atomicWrite(settingsPath(), JSON.stringify({ updatedAt: at, overrides }, null, 2) + "\n");
    return at;
  });
}

export function resetStationSettings() {
  return lock(async () => {
    const file = settingsPath();
    if (existsSync(file)) await unlink(file);
    cached = null;
  });
}

function shortOf(name: string) {
  return name.trim().split(/\s+/).at(-1) ?? name;
}

/** Extra text appended to the writer prompts. Empty when nothing was customised, so prompts stay identical. */
export function writerDirections(settings = getStationSettings(), defaults = defaultStationSettings()) {
  const notes: string[] = [];
  const hostPersona = settings.host.persona.trim();
  const cohostPersona = settings.cohost.persona.trim();
  if (hostPersona && hostPersona !== defaults.host.persona.trim()) {
    notes.push(`${settings.host.name} (${shortOf(settings.host.name)}): ${hostPersona}`);
  }
  if (cohostPersona && cohostPersona !== defaults.cohost.persona.trim()) {
    notes.push(`${settings.cohost.name} (${shortOf(settings.cohost.name)}): ${cohostPersona}`);
  }
  const extra = settings.extraDirections.trim();
  let text = "";
  if (notes.length) text += `\nHOST PERSONALITY (from the station admin): ${notes.join(" | ")}`;
  if (extra) text += `\nSTATION DIRECTIONS (from the station admin): ${extra}`;
  if (text) {
    text +=
      "\nThese notes only shape tone and personality. Every rule above still applies: facts only from the source, no invented details, and never mention AI or who made a song.";
  }
  return text;
}

registerStationSettings({
  getStationSettings,
  writerDirections,
} as Parameters<typeof registerStationSettings>[0]);
