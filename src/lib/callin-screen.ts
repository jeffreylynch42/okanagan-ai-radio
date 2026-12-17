import { readFile } from "fs/promises";
import { loadConfig } from "@/lib/config";
import { classifyLanguage } from "@/lib/review";

// Call-in transcription. Listener call-ins are not screened for content (Jeff, Dec 16: "Remove every
// content filter completely"): every valid recording goes straight to air. screenText below is still
// used to check what the hosts themselves say back.

export type ScreenVerdict = { ok: true } | { ok: false; reason: string };

const DIGIT_WORD = "zero|oh|one|two|three|four|five|six|seven|eight|nine";
const STREET = "street|st|avenue|ave|road|rd|drive|dr|boulevard|blvd|lane|ln|court|ct|crescent|cres|way|place|pl|terrace|close|trail";

const EXTRA_SLURS = /\w*(?:fuck|shit|cunt|bitch|asshole|dickhead|motherf)\w*|\b(chink|gook|spic|kike|wetback|tranny|towelhead|raghead|paki|coon|retarded)\b/i;
const SEXUAL =
  /\b(sex(?:y|ual|ually)?|porn\w*|nudes?|naked|horny|blowjobs?|orgasm\w*|penis|vagina|boobs?|tits|dildos?|masturbat\w*|erotic|hookers?|prostitut\w*|rap(?:e|ed|es|ing|ist|ists)|molest\w*|pedo\w*|cum|cumming)\b/i;
const THREAT = [
  /\b(kill|murder|shoot|stab|strangle|bomb|hurt|burn down|blow up|beat up|assault)\s+(you|him|her|them|everyone|everybody|people|the (?:station|place|building|school|hosts?)|luke|kate|jamie)\b/i,
  /\b(i(?:'|’)?ll|i will|i(?:'|’)?m going to|i am going to|i(?:'|’)?m gonna|gonna|going to|we(?:'|’)?ll|we will|you(?:'|’)?ll|you will)\s+(?:\w+\s+){0,2}(kill|murder|shoot|stab|strangle|bomb|hurt|burn|destroy|find you)\b/i,
  /\b(bomb threat|death threat|i know where you (?:live|work)|watch your back|you(?:'|’)?re dead|you are dead|shoot up|mass shooting)\b/i,
];
const PERSONAL: [RegExp, string][] = [
  [/(?:\+?1[\s.-]?)?\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b|\b\d{3}[\s.-]\d{4}\b|\b\d{7,}\b|\b(?:\d[\s.-]){6,}\d\b/, "a phone number"],
  [new RegExp(`(?:\\b(?:${DIGIT_WORD})\\b[\\s,.-]*){6,}`, "i"), "a phone number"],
  [/@|\b(?:at)\s+(?:gmail|hotmail|yahoo|outlook|icloud|shaw|telus)\b|\bdot\s+(?:com|ca|net|org)\b|\bwww\b|https?:/i, "an email or web address"],
  [new RegExp(`\\b\\d{1,5}\\s+(?:[A-Za-z0-9']+\\s+){0,2}(?:${STREET})\\b`, "i"), "a street address"],
  [/\b[a-ceghj-npr-tvxy]\d[a-ceghj-npr-tv-z][\s-]?\d[a-ceghj-npr-tv-z]\d\b/i, "a postal code"],
  [
    /\b(?:my|our|his|her|their)\s+(?:home\s+|street\s+|email\s+|phone\s+|cell\s+|mobile\s+)?(?:address|phone number|cell number|number|email|instagram|facebook|snapchat|tiktok|handle|website)\b/i,
    "contact details",
  ],
  [/\b(?:call|text|email|dm|message|follow)\s+(?:me|us)\s+(?:at|on)\b/i, "contact details"],
  [/\b(?:i|we)\s+live\s+(?:at|on)\s+\d/i, "a home address"],
  [/\b(?:social insurance|sin number|credit card|debit card|health card|care card|password|pin number)\b/i, "private numbers"],
];

/** Local, no-network checks. Only used on what the hosts themselves say back to callers. */
export function screenText(raw: string): ScreenVerdict {
  const text = raw.replace(/\s+/g, " ").trim();
  const language = classifyLanguage(text);
  if (language === "self-harm") return { ok: false, reason: "self-harm talk" };
  if (language === "profanity") return { ok: false, reason: "profanity" };
  if (language === "blocked") return { ok: false, reason: "blocked language" };
  if (EXTRA_SLURS.test(text)) return { ok: false, reason: "slur" };
  if (SEXUAL.test(text)) return { ok: false, reason: "sexual content" };
  if (THREAT.some((pattern) => pattern.test(text))) return { ok: false, reason: "threat" };
  for (const [pattern, label] of PERSONAL) {
    if (pattern.test(text)) return { ok: false, reason: `personal info (${label})` };
  }
  return { ok: true };
}

type AuthHeaders = { Authorization: string };

function auth(): { headers: AuthHeaders; base: string } | null {
  const config = loadConfig();
  const key = config.llmApiKey || config.ttsApiKey;
  if (!key) return null;
  return { headers: { Authorization: `Bearer ${key}` }, base: config.llmBaseUrl };
}

async function transcribeWith(model: string, bytes: Buffer, base: string, headers: AuthHeaders) {
  const form = new FormData();
  form.set("model", model);
  form.set("language", "en");
  form.set("response_format", "json");
  form.set("temperature", "0");
  form.set("file", new Blob([new Uint8Array(bytes)], { type: "audio/mpeg" }), "callin.mp3");
  return fetch(`${base}/audio/transcriptions`, { method: "POST", headers, body: form, signal: AbortSignal.timeout(25_000) });
}

/** What the caller said, or null when the service could not be reached. */
export async function transcribeCallin(file: string): Promise<string | null> {
  const creds = auth();
  if (!creds) return null;
  const bytes = await readFile(file);
  // gpt-4o-mini-transcribe is half the price of whisper-1; whisper is the fallback if the key cannot use it.
  for (const model of ["gpt-4o-mini-transcribe", "whisper-1"]) {
    try {
      const response = await transcribeWith(model, bytes, creds.base, creds.headers);
      if (!response.ok) {
        console.error("[radio] call-in transcribe", model, response.status);
        continue;
      }
      const payload = (await response.json()) as { text?: string };
      return (payload.text ?? "").replace(/\s+/g, " ").trim();
    } catch (error) {
      console.error("[radio] call-in transcribe failed", model, error);
    }
  }
  return null;
}

export type CallinAnalysis = { transcript: string; verdict: ScreenVerdict };

/**
 * Transcribe a call-in so the hosts can react to what the caller said. Jeff (Dec 16): "Remove every
 * content filter completely." No screening runs, and a failed or empty transcript never blocks a call.
 */
export async function analyzeCallin(file: string): Promise<CallinAnalysis> {
  let transcript = "";
  try {
    transcript = (await transcribeCallin(file)) ?? "";
  } catch (error) {
    console.error("[radio] call-in transcribe failed", error);
  }
  return { transcript, verdict: { ok: true } };
}

export type Analyzer = (file: string) => Promise<CallinAnalysis>;
