const WORDS = [
  "fuck",
  "fucking",
  "fucker",
  "shit",
  "shitting",
  "bitch",
  "bastard",
  "asshole",
  "dick",
  "cock",
  "cunt",
  "piss",
  "slut",
  "whore",
  "nigger",
  "nigga",
  "faggot",
  "fag",
  "retard",
  "twat",
  "wanker",
  "bollocks",
];

const PHRASES = [
  "kill yourself",
  "kys",
  "want to die",
  "wanna die",
  "suicide",
  "kill myself",
  "end my life",
  "how to make a bomb",
  "build a bomb",
  "pipe bomb",
  "credit card numbers",
  "child porn",
  "child sex",
];

const SELF_HARM = ["kill yourself", "kys", "want to die", "wanna die", "suicide", "kill myself", "end my life"];

export type ReviewResult =
  | { ok: true; text: string; name: string }
  | { ok: false; status: number; error: string; retryAfterSec?: number };

export function normalizeForFilter(raw: string) {
  return raw
    .toLowerCase()
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/@/g, "a")
    .replace(/0/g, "o")
    .replace(/[1!|]/g, "i")
    .replace(/3/g, "e")
    .replace(/\$/g, "s")
    .replace(/5/g, "s")
    .replace(/7/g, "t")
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function classifyLanguage(raw: string): "ok" | "profanity" | "self-harm" | "blocked" {
  const padded = ` ${normalizeForFilter(raw)} `;
  if (SELF_HARM.some((phrase) => padded.includes(` ${phrase} `))) return "self-harm";
  if (PHRASES.some((phrase) => padded.includes(` ${phrase} `))) return "blocked";
  const tokens = new Set(padded.trim().split(" ").filter(Boolean));
  if (WORDS.some((word) => tokens.has(word))) return "profanity";
  if (PHRASES.some((phrase) => !phrase.includes(" ") && tokens.has(phrase))) return "blocked";
  return "ok";
}

export function cleanPlain(value: string) {
  return value
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function reviewSubmission(input: {
  text: string;
  name: string;
  now: number;
  recentTimes: number[];
  pendingForVisitor: number;
  pendingGlobal: number;
  limitPerHour: number;
  minIntervalMs: number;
}): ReviewResult {
  const text = cleanPlain(input.text);
  const name = cleanPlain(input.name);
  if (text.length < 3) {
    return { ok: false, status: 400, error: "Say a little more than that. A few words is enough." };
  }
  if (text.length > 180) {
    return { ok: false, status: 400, error: "Keep it under 180 characters. The host reads these out loud." };
  }
  if (/(.)\1{7,}/.test(text)) {
    return { ok: false, status: 400, error: "That looks like spam. Try a normal sentence." };
  }
  if (name.length > 24 || (name && !/^[\p{L}][\p{L}\s.'-]{0,23}$/u.test(name))) {
    return {
      ok: false,
      status: 400,
      error: "Use a short first name, or leave the name blank.",
    };
  }

  const language = classifyLanguage(`${name} ${text}`);
  if (language === "self-harm") {
    return {
      ok: false,
      status: 400,
      error: "That won't be read on air. If you're in crisis, call or text 9-8-8 in Canada.",
    };
  }
  if (language === "profanity") {
    return {
      ok: false,
      status: 400,
      error: "That didn't pass the language filter. Rephrase it without the swearing or slur.",
    };
  }
  if (language === "blocked") {
    return { ok: false, status: 400, error: "The host won't take that one. Try a local topic." };
  }

  if (input.pendingGlobal >= 25) {
    return { ok: false, status: 429, error: "The request line is full. Try again after a few are read." };
  }
  if (input.pendingForVisitor >= 2) {
    return {
      ok: false,
      status: 429,
      error: "You already have a couple waiting. Let the host catch up.",
    };
  }

  const hourAgo = input.now - 60 * 60 * 1000;
  const recent = input.recentTimes.filter((stamp) => stamp > hourAgo).sort((a, b) => a - b);
  if (recent.length >= input.limitPerHour) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0]! + 60 * 60 * 1000 - input.now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSec,
      error: `That's enough requests from you for this hour. Try again in about ${Math.ceil(retryAfterSec / 60)} minutes.`,
    };
  }
  const last = recent.at(-1);
  if (last != null && input.now - last < input.minIntervalMs) {
    const retryAfterSec = Math.max(1, Math.ceil((last + input.minIntervalMs - input.now) / 1000));
    return {
      ok: false,
      status: 429,
      retryAfterSec,
      error: `Give it ${Math.max(1, Math.ceil(retryAfterSec / 60))} minute${retryAfterSec > 90 ? "s" : ""} before the next one.`,
    };
  }

  return { ok: true, text, name: name || "A listener" };
}
