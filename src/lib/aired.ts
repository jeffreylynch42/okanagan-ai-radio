import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";

export const AIRED_TTL_MS = 8 * 60 * 60 * 1000;

export type AiredItem = {
  id: string;
  fingerprint: string;
  airedAt: number;
};

export type AiredLog = {
  v: 1;
  items: AiredItem[];
  lastCategory: string | null;
  phraseIndex: number;
  lastSongTitle: string | null;
};

function airedPath() {
  return path.join(path.dirname(libraryRoot()), "aired.json");
}

export function storyId(story: { url?: string; title: string; source?: string }) {
  const raw = (story.url || `${story.source ?? ""}:${story.title}`).trim().toLowerCase();
  return createHash("sha256").update(raw).digest("hex").slice(0, 20);
}

export function fingerprintText(value: string) {
  return value
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function storyFingerprint(story: { title: string; summary?: string }) {
  return fingerprintText(`${story.title} ${story.summary ?? ""}`);
}

export function emptyAired(): AiredLog {
  return { v: 1, items: [], lastCategory: null, phraseIndex: 0, lastSongTitle: null };
}

export function loadAired(): AiredLog {
  try {
    const file = airedPath();
    if (!existsSync(file)) return emptyAired();
    const saved = JSON.parse(readFileSync(file, "utf8")) as AiredLog;
    if (saved.v !== 1 || !Array.isArray(saved.items)) return emptyAired();
    return {
      v: 1,
      items: pruneAired(saved.items),
      lastCategory: saved.lastCategory ?? null,
      phraseIndex: saved.phraseIndex ?? 0,
      lastSongTitle: saved.lastSongTitle ?? null,
    };
  } catch {
    return emptyAired();
  }
}

export function pruneAired(items: AiredItem[], now = Date.now()) {
  return items.filter((item) => now - item.airedAt < AIRED_TTL_MS);
}

export function isFresh(items: AiredItem[], id: string, fingerprint: string, now = Date.now()) {
  const previous = items.find((item) => item.id === id);
  if (!previous) return true;
  if (now - previous.airedAt >= AIRED_TTL_MS) return true;
  return previous.fingerprint !== fingerprint;
}

export function markAired(items: AiredItem[], id: string, fingerprint: string, now = Date.now()) {
  const next = pruneAired(items, now).filter((item) => item.id !== id);
  next.push({ id, fingerprint, airedAt: now });
  return next;
}

export async function saveAired(log: AiredLog) {
  const file = airedPath();
  const body: AiredLog = {
    v: 1,
    items: pruneAired(log.items),
    lastCategory: log.lastCategory,
    phraseIndex: log.phraseIndex,
    lastSongTitle: log.lastSongTitle,
  };
  mkdirSync(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify(body));
  await rename(`${file}.tmp`, file);
}
