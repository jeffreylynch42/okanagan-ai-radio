import { createHash } from "crypto";
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";

export const AIRED_TTL_MS = 8 * 60 * 60 * 1000;
export const TITLE_OVERLAP = 0.6;

export type AiredItem = {
  id: string;
  fingerprint: string;
  airedAt: number;
  title?: string;
  summary?: string;
  source?: string;
};

export type AiredMark = {
  id: string;
  fingerprint: string;
  title?: string;
  summary?: string;
  source?: string;
};

export type AiredLog = {
  v: 1;
  items: AiredItem[];
  lastCategory: string | null;
  phraseIndex: number;
  lastSongTitle: string | null;
};

const STOP = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "between", "by", "for", "from", "in", "into",
  "is", "it", "its", "near", "of", "on", "or", "over", "than", "that", "the", "this", "to", "under",
  "was", "were", "with", "along", "across", "around", "during", "including", "following", "after",
  "before", "about", "plus", "via", "per", "up", "out", "off", "then", "into",
  "miles", "mile", "km", "kms", "north", "south", "east", "west", "n", "s", "e", "w",
  "section", "sections", "condition", "conditions", "update", "report", "highway", "hwy", "rd",
  "road", "roads", "street", "st", "ave", "avenue", "drive", "dr", "exit", "interchange",
  "between", "near",
]);

const STATUS_WORDS = [
  "reopened", "reopen", "opened", "open", "cleared", "lifted", "closed", "closure", "blocked",
  "shut", "slippery", "icy", "ice", "bare", "dry", "incident", "collision", "accident", "stall",
  "construction", "fog", "visibility", "delayed", "delay", "cancelled", "canceled", "postponed",
  "approved", "rejected", "fatal", "killed", "evacuated", "warning", "ended", "reduced", "raised",
  "flooded", "washout",
];

function airedPath() {
  return path.join(path.dirname(libraryRoot()), "aired.json");
}

export function storyId(story: { url?: string; title: string; source?: string }) {
  const raw = (story.url || `${story.source ?? ""}:${story.title}`).trim().toLowerCase();
  return createHash("sha256").update(raw).digest("hex").slice(0, 20);
}

export function storyCompareText(value: string) {
  return value.replace(/\b(?:last|next)\s+update:.*$/i, " ").replace(/\s+/g, " ").trim();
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

export function tokens(value: string) {
  const words = fingerprintText(value).split(" ").filter(Boolean);
  return new Set(words.filter((word) => word.length > 1 && !STOP.has(word)));
}

export function tokenOverlap(a: string, b: string) {
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

function itemText(item: AiredItem) {
  const raw = item.title ? `${item.title} ${item.summary ?? ""}` : item.fingerprint;
  return storyCompareText(raw);
}

export function extractHighways(value: string) {
  const text = fingerprintText(value);
  const found = new Set<string>();
  for (const match of text.matchAll(/\b(?:highway|hwy)\s*(97[abc]?|\d{1,3})\b/g)) found.add(match[1]!);
  for (const match of text.matchAll(/\b(97[abc])\b/g)) found.add(match[1]!);
  if (/\b(coquihalla|coq)\b/.test(text)) found.add("coquihalla");
  if (/\b(okanagan connector|connector)\b/.test(text)) found.add("connector");
  if (/\bwestside\b/.test(text)) found.add("westside");
  return found;
}

export function conditionType(value: string) {
  const text = fingerprintText(value);
  if (/\b(reopened|reopen|opened again|open again|now open|restriction lifted|restrictions lifted|cleared)\b/.test(text)) {
    return "open";
  }
  if (/\b(closed|closure|shut down|blocked)\b/.test(text)) return "closed";
  if (/\b(slippery|ice|icy|snow packed|hard pack|winter condition|winter conditions)\b/.test(text)) return "slippery";
  if (/\b(limited visibility|fog|whiteout)\b/.test(text)) return "visibility";
  if (/\b(collision|incident|accident|stall|spin out|vehicle fire)\b/.test(text)) return "incident";
  if (/\b(construction|lane closure|paving|work zone)\b/.test(text)) return "construction";
  if (/\b(delay|queue|slow moving)\b/.test(text)) return "delay";
  return "";
}

const PLACE_NOISE = new Set(["lake", "lakes", "river", "creek", "bridge", "summit", "hill", "hills", "road", "roads"]);

export function placeTokens(value: string) {
  const words = tokens(value);
  for (const highway of extractHighways(value)) words.delete(highway);
  const condition = conditionType(value);
  if (condition) words.delete(condition);
  for (const word of [...words]) {
    if (PLACE_NOISE.has(word) || STATUS_WORDS.includes(word) || /^\d+$/.test(word)) words.delete(word);
  }
  return words;
}

export function sameRoadStory(a: string, b: string) {
  a = storyCompareText(a);
  b = storyCompareText(b);
  const highwaysA = extractHighways(a);
  const highwaysB = extractHighways(b);
  let sharedHighway = false;
  for (const highway of highwaysA) if (highwaysB.has(highway)) sharedHighway = true;
  if (!sharedHighway) return false;
  const conditionA = conditionType(a) || "update";
  const conditionB = conditionType(b) || "update";
  if (conditionA !== conditionB) return false;
  const placesA = placeTokens(a);
  const placesB = placeTokens(b);
  if (!placesA.size || !placesB.size) return true;
  let shared = 0;
  for (const place of placesA) if (placesB.has(place)) shared += 1;
  return shared >= 2 || shared / Math.min(placesA.size, placesB.size) >= 0.4;
}

function statusTokens(value: string) {
  const words = fingerprintText(value).split(" ").filter(Boolean);
  return new Set(words.filter((word) => STATUS_WORDS.includes(word)));
}

function setsEqual(a: Set<string>, b: Set<string>) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

export function hasMaterialChange(previous: AiredItem, story: { title: string; summary?: string }) {
  const prevText = itemText(previous);
  const nextText = storyCompareText(`${story.title} ${story.summary ?? ""}`);
  const prevCondition = conditionType(prevText);
  const nextCondition = conditionType(nextText);
  if (prevCondition && nextCondition && prevCondition !== nextCondition) return true;
  const prevStatus = statusTokens(prevText);
  const nextStatus = statusTokens(nextText);
  if (!setsEqual(prevStatus, nextStatus) && (prevStatus.size > 0 || nextStatus.size > 0)) return true;
  return false;
}

export function isNearDuplicate(previous: AiredItem, story: { title: string; summary?: string; url?: string; source?: string }) {
  if (previous.id === storyId(story)) return true;
  const prevText = itemText(previous);
  const nextTitle = storyCompareText(story.title);
  const nextText = storyCompareText(`${story.title} ${story.summary ?? ""}`);
  const roadA = extractHighways(prevText);
  const roadB = extractHighways(nextText);
  if (roadA.size && roadB.size) return sameRoadStory(prevText, nextText);
  if (tokenOverlap(previous.title || prevText, nextTitle) > TITLE_OVERLAP) return true;
  if (tokenOverlap(prevText, nextText) > TITLE_OVERLAP) return true;
  return false;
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

export function isFreshStory(
  items: AiredItem[],
  story: { title: string; summary?: string; url?: string; source?: string },
  now = Date.now(),
) {
  const freshItems = pruneAired(items, now);
  const matches = freshItems.filter((item) => isNearDuplicate(item, story));
  if (!matches.length) return true;
  return matches.every((item) => hasMaterialChange(item, story));
}

export function markAired(
  items: AiredItem[],
  idOrMark: string | AiredMark,
  fingerprintOrNow?: string | number,
  maybeNow?: number,
) {
  const entry: AiredMark =
    typeof idOrMark === "string"
      ? { id: idOrMark, fingerprint: typeof fingerprintOrNow === "string" ? fingerprintOrNow : "" }
      : idOrMark;
  const when =
    typeof idOrMark === "string"
      ? (typeof maybeNow === "number" ? maybeNow : Date.now())
      : (typeof fingerprintOrNow === "number" ? fingerprintOrNow : Date.now());
  const next = pruneAired(items, when).filter((item) => item.id !== entry.id);
  next.push({
    id: entry.id,
    fingerprint: entry.fingerprint,
    airedAt: when,
    title: entry.title,
    summary: entry.summary,
    source: entry.source,
  });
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
