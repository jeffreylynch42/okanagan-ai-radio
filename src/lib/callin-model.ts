import { classifyLanguage } from "@/lib/review";

// Pure call-in rules: state machine, limits, name cleaning, audio sniffing, host lines.
// Nothing here touches the disk, so it is all unit tested.

// New calls go straight to "approved" (queued for the next host break) or, when the automatic
// screen fails, "skipped". "pending" only exists now as the admin's "hold".
export type CallinStatus = "pending" | "approved" | "aired" | "rejected" | "skipped";
export type CallinAction = "approve" | "reject" | "hold";

export type CallinEntry = {
  id: string;
  name: string;
  status: CallinStatus;
  createdAt: number;
  durationMs: number;
  bytes: number;
  /** sha256 prefix of the oar_vid cookie and the client IP. Never sent to a browser. */
  visitor: string;
  ip: string;
  reviewedAt?: number;
  approvedAt?: number;
  airedAt?: number;
  /** What the caller said, from the transcription step. */
  transcript?: string;
  /** Why the automatic screen skipped it. Only on skipped calls. */
  skipReason?: string;
  /** The host reaction that aired after it. */
  reaction?: string;
};

export const MAX_CALLIN_BYTES = 2 * 1024 * 1024;
export const MAX_CALLIN_SECONDS = 30;
/** Recordings run a touch long (timer lag, encoder tail). Anything past this is trimmed. */
export const TRIM_CALLIN_SECONDS = 32;
export const MIN_CALLIN_MS = 1000;
/** Quiet added in front of every recording so its first word is never clipped. */
export const CALLIN_LEAD_MS = 350;
export const CALLIN_PER_VISITOR_PER_HOUR = 3;
export const CALLIN_PER_IP_PER_HOUR = 10;
/** Calls waiting for a host break (queued or held). Past this the line says it is full. */
export const CALLIN_PENDING_CAP = 12;
export const CALLIN_KEEP_DAYS = 14;
export const CALLIN_MAX_ENTRIES = 200;
const HOUR_MS = 3600_000;

export function isCallinId(value: string) {
  return /^[a-f0-9-]{36}$/i.test(value);
}

export function cleanCallerName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{M}' .-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20)
    .trim();
  if (cleaned.length < 2) return "";
  // A name that would not pass the request line's language filter is simply not read out.
  if (classifyLanguage(cleaned) !== "ok") return "";
  return cleaned;
}

const TRANSITIONS: Record<CallinStatus, Partial<Record<CallinAction, CallinStatus>>> = {
  pending: { approve: "approved", reject: "rejected" },
  approved: { reject: "rejected", hold: "pending" },
  // Approving an aired call-in again is the admin's explicit "play it once more".
  aired: { approve: "approved", reject: "rejected" },
  rejected: { approve: "approved", hold: "pending" },
  // The admin can overrule the automatic screen.
  skipped: { approve: "approved", reject: "rejected" },
};

export function applyAction(entry: CallinEntry, action: CallinAction, now: number): CallinEntry | null {
  const status = TRANSITIONS[entry.status][action];
  if (!status) return null;
  const next: CallinEntry = { ...entry, status, reviewedAt: now };
  if (status === "approved") next.approvedAt = now;
  return next;
}

export function markAired(entry: CallinEntry, now: number, reaction?: string): CallinEntry | null {
  if (entry.status !== "approved") return null;
  return { ...entry, status: "aired", airedAt: now, ...(reaction ? { reaction } : {}) };
}

/** Oldest approval goes first. */
export function pickNextApproved(entries: CallinEntry[]): CallinEntry | null {
  const approved = entries.filter((entry) => entry.status === "approved");
  if (!approved.length) return null;
  return [...approved].sort(
    (a, b) => (a.approvedAt ?? a.createdAt) - (b.approvedAt ?? b.createdAt) || a.createdAt - b.createdAt,
  )[0]!;
}

export type RateVerdict =
  | { ok: true }
  | { ok: false; status: number; error: string; retryAfterSec?: number };

export function checkRate(input: {
  entries: CallinEntry[];
  visitor: string;
  ip: string;
  now: number;
}): RateVerdict {
  const recent = input.entries.filter((entry) => input.now - entry.createdAt < HOUR_MS);
  const mine = recent.filter((entry) => entry.visitor === input.visitor);
  if (mine.length >= CALLIN_PER_VISITOR_PER_HOUR) {
    const oldest = Math.min(...mine.map((entry) => entry.createdAt));
    return {
      ok: false,
      status: 429,
      error: "You've called in a few times already. Try again in a bit.",
      retryAfterSec: Math.max(1, Math.ceil((oldest + HOUR_MS - input.now) / 1000)),
    };
  }
  const sameIp = recent.filter((entry) => entry.ip === input.ip);
  if (sameIp.length >= CALLIN_PER_IP_PER_HOUR) {
    return { ok: false, status: 429, error: "The call-in line is busy. Try again in a bit.", retryAfterSec: 600 };
  }
  const pending = input.entries.filter((entry) => entry.status === "pending" || entry.status === "approved").length;
  if (pending >= CALLIN_PENDING_CAP) {
    return { ok: false, status: 503, error: "The call-in line is full right now. Try again later.", retryAfterSec: 900 };
  }
  return { ok: true };
}

/** Old aired and rejected calls are dropped so the index and the disk stay small. */
export function splitExpired(entries: CallinEntry[], now: number) {
  const cutoff = now - CALLIN_KEEP_DAYS * 24 * HOUR_MS;
  const keep: CallinEntry[] = [];
  const drop: CallinEntry[] = [];
  for (const entry of entries) {
    const old = (entry.status === "aired" || entry.status === "rejected" || entry.status === "skipped") &&
      (entry.reviewedAt ?? entry.airedAt ?? entry.createdAt) < cutoff;
    (old ? drop : keep).push(entry);
  }
  while (keep.length > CALLIN_MAX_ENTRIES) {
    const index = keep.findIndex((entry) => entry.status === "aired" || entry.status === "rejected" || entry.status === "skipped");
    if (index < 0) break;
    drop.push(...keep.splice(index, 1));
  }
  return { keep, drop };
}

export type SniffedAudio = { ext: string; demuxer: string };

/**
 * What the browser sent, judged by its first bytes. The demuxer is forced on the
 * ffmpeg command so an upload can never steer ffmpeg into a playlist or a URL.
 * Chrome sends webm/opus, iOS Safari sends mp4/aac, Firefox sends ogg/opus.
 */
export function sniffAudio(bytes: Uint8Array): SniffedAudio | null {
  if (bytes.length < 12) return null;
  const at = (offset: number, text: string) =>
    [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return { ext: "webm", demuxer: "matroska,webm" };
  }
  if (at(4, "ftyp")) return { ext: "m4a", demuxer: "mov,mp4,m4a,3gp,3g2,mj2" };
  if (at(0, "OggS")) return { ext: "ogg", demuxer: "ogg" };
  if (at(0, "RIFF") && at(8, "WAVE")) return { ext: "wav", demuxer: "wav" };
  if (at(0, "ID3") || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0 && (bytes[1]! & 0x06) !== 0)) {
    return { ext: "mp3", demuxer: "mp3" };
  }
  return null;
}

function pick<T>(list: T[], seed: string): T {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return list[hash % list.length]!;
}

export function callinIntro(name: string, seed: string) {
  if (name) {
    return pick(
      [
        `We've got a caller on the line. Here's ${name}!`,
        `The phones are lighting up. Here's ${name}, calling in!`,
        `We've got ${name} on the line. Go ahead, ${name}!`,
      ],
      seed,
    );
  }
  return pick(
    [
      "We've got a caller on the line. Here's the message!",
      "The phones are lighting up. Have a listen to this caller!",
      "We've got a listener on the line. Go ahead, caller!",
    ],
    seed,
  );
}

export function callinThanks(name: string, seed: string, hostName: string) {
  if (name) {
    return pick(
      [
        `Thanks for calling in, ${name}! Now, back to the music.`,
        `Love it, ${name}. Thanks for the call. Back to the music.`,
        `That's ${name}, folks. Thanks for calling! Back to the music.`,
      ],
      seed,
    );
  }
  return pick(
    [
      `Thanks for calling in! ${hostName} here, back to the music.`,
      "Love hearing from you. Thanks for the call! Back to the music.",
      "Thanks for the call, whoever you are! Back to the music.",
    ],
    seed,
  );
}

export function publicCallin(entry: CallinEntry) {
  return {
    id: entry.id,
    name: entry.name,
    status: entry.status,
    createdAt: entry.createdAt,
    durationMs: entry.durationMs,
    bytes: entry.bytes,
    reviewedAt: entry.reviewedAt ?? null,
    airedAt: entry.airedAt ?? null,
    transcript: entry.transcript ?? null,
    skipReason: entry.skipReason ?? null,
    reaction: entry.reaction ?? null,
  };
}
