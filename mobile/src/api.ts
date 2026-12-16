import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
import { Platform } from "react-native";
import { STATION_URL } from "./config";

// The same shapes the website reads from /api/now (src/lib/types.ts in the web app), trimmed to what the app shows.
export type NowTrack = {
  origin: "library" | "fallback";
  title: string;
  trackId?: string;
};

export type NowSegment = {
  id: string;
  kind: "talk" | "music";
  topic: string;
  title: string;
  startTime: number;
  durationMs: number;
  track: NowTrack | null;
};

export type NowState = {
  hostName: string;
  serverNow: number;
  listeners: number;
  segment: NowSegment | null;
  offsetMs: number;
  next: NowSegment[];
  upNext: { title: string; topic: string; kind: string }[];
};

export type Vote = 1 | -1 | 0;

// The web preview (expo web) is served next to a proxy, so it talks to the station on its own origin.
const BASE = Platform.OS === "web" ? "" : STATION_URL;
// Android's networking stack says "okhttp", which the station treats as a bot when counting listeners.
const HEADERS: Record<string, string> =
  Platform.OS === "web" ? {} : { "User-Agent": `OkanaganRadioApp/1.0 (${Platform.OS})` };

const DEVICE_KEY = "oar_device";
const DEVICE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
let device: Promise<string> | null = null;

/** One random id per install, the same idea as the website's localStorage id. Votes are one per device per song. */
export function deviceId() {
  if (!device) {
    device = (async () => {
      try {
        const saved = await AsyncStorage.getItem(DEVICE_KEY);
        if (saved && DEVICE_RE.test(saved)) return saved;
      } catch {
        // fall through and make a new one
      }
      const fresh = Crypto.randomUUID();
      try {
        await AsyncStorage.setItem(DEVICE_KEY, fresh);
      } catch {
        // the id still works for this session
      }
      return fresh;
    })();
  }
  return device;
}

export function topicLabel(topic: string) {
  switch (topic) {
    case "weather":
      return "Weather";
    case "news":
      return "Headlines";
    case "events":
      return "Around the valley";
    case "intro":
      return "Introducing a song";
    case "song":
      return "Song";
    case "request":
      return "Listener request";
    case "callin":
      return "Caller on the line";
    case "banter":
      return "From the booth";
    case "id":
      return "Station ID";
    default:
      return "On air";
  }
}

export async function streamUrl() {
  const params = new URLSearchParams({ player: "1", device: await deviceId(), t: String(Date.now()) });
  return { uri: `${STATION_URL}/stream?${params}`, headers: HEADERS };
}

export async function fetchNow(live: boolean): Promise<NowState> {
  const params = new URLSearchParams({ live: live ? "1" : "0", player: "1", device: await deviceId() });
  const response = await fetch(`${BASE}/api/now?${params}`, { headers: HEADERS, cache: "no-store" });
  if (!response.ok) throw new Error(`now ${response.status}`);
  return (await response.json()) as NowState;
}

export async function fetchVote(trackId: string): Promise<Vote> {
  const params = new URLSearchParams({ trackId, device: await deviceId() });
  const response = await fetch(`${BASE}/api/vote?${params}`, { headers: HEADERS, cache: "no-store" });
  if (!response.ok) return 0;
  const body = (await response.json().catch(() => null)) as { vote?: Vote } | null;
  return body?.vote === 1 || body?.vote === -1 ? body.vote : 0;
}

/** Same rule as the website: tapping your current choice again takes it back (vote 0). */
export async function sendVote(trackId: string, vote: Vote): Promise<Vote> {
  const params = new URLSearchParams({ device: await deviceId() });
  const response = await fetch(`${BASE}/api/vote?${params}`, {
    method: "POST",
    headers: { ...HEADERS, "Content-Type": "application/json" },
    body: JSON.stringify({ trackId, vote }),
  });
  const body = (await response.json().catch(() => ({}))) as { vote?: Vote; error?: string };
  if (!response.ok) throw new Error(body.error || "That vote didn't go through. Try again.");
  return body.vote === 1 || body.vote === -1 || body.vote === 0 ? body.vote : vote;
}

export type CallinResult = { ok: true; onAir: boolean } | { ok: false; error: string };

/** Posts a recording the same way the website does: multipart field "audio", optional "name". */
export async function sendCallin(fileUri: string, name: string): Promise<CallinResult> {
  // The station keys call-in limits off the visitor cookie, which /api/now sets to this device id.
  await fetchNow(false).catch(() => undefined);
  const body = new FormData();
  if (Platform.OS === "web") {
    const blob = await (await fetch(fileUri)).blob();
    body.append("audio", blob, "callin.webm");
  } else {
    // React Native's FormData takes a file descriptor object.
    body.append("audio", { uri: fileUri, name: "callin.m4a", type: "audio/mp4" } as unknown as Blob);
  }
  body.append("name", name.trim());
  try {
    const response = await fetch(`${BASE}/api/callin`, { method: "POST", headers: HEADERS, body });
    const result = (await response.json().catch(() => ({}))) as { onAir?: boolean; error?: string };
    if (!response.ok) return { ok: false, error: result.error || "The call didn't go through. Try again." };
    return { ok: true, onAir: result.onAir !== false };
  } catch {
    return { ok: false, error: "No connection. Check your signal and try again." };
  }
}
