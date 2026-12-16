// Timing and used stories for the call-in topic segment, saved on disk (callin-topic.json) so a
// restart neither repeats a segment too soon nor reuses a story.
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";
import type { UsedStory } from "@/lib/quirky";

// Never more often than this.
export const TOPIC_MIN_GAP_MS = 90 * 60_000;
// By this long since the last one, the next host break tries again.
export const TOPIC_MAX_GAP_MS = 120 * 60_000;
// After a skip (no funny story, or nothing passed the checks), wait before trying again.
export const TOPIC_RETRY_MS = 15 * 60_000;
// Stories stay "used" for this long.
export const TOPIC_USED_TTL_MS = 30 * 24 * 3600_000;

export type TopicState = { lastAiredAt: number | null; used: UsedStory[] };

export function topicDue(lastAiredAt: number | null, at: number, roll = Math.random()): boolean {
  if (lastAiredAt === null || !Number.isFinite(lastAiredAt)) return true;
  const gap = at - lastAiredAt;
  if (gap < TOPIC_MIN_GAP_MS) return false;
  if (gap >= TOPIC_MAX_GAP_MS) return true;
  return roll < (gap - TOPIC_MIN_GAP_MS) / (TOPIC_MAX_GAP_MS - TOPIC_MIN_GAP_MS);
}

function statePath() {
  return path.join(path.dirname(libraryRoot()), "callin-topic.json");
}

export function loadTopicState(now = Date.now()): TopicState {
  try {
    const file = statePath();
    if (!existsSync(file)) return { lastAiredAt: null, used: [] };
    const saved = JSON.parse(readFileSync(file, "utf8")) as { lastAiredAt?: unknown; used?: unknown };
    const used = Array.isArray(saved.used)
      ? (saved.used as UsedStory[]).filter(
          (u) => u && typeof u.id === "string" && typeof u.at === "number" && now - u.at < TOPIC_USED_TTL_MS,
        )
      : [];
    return {
      lastAiredAt: typeof saved.lastAiredAt === "number" && Number.isFinite(saved.lastAiredAt) ? saved.lastAiredAt : null,
      used,
    };
  } catch {
    return { lastAiredAt: null, used: [] };
  }
}

let chain: Promise<void> = Promise.resolve();
export function saveTopicState(state: TopicState) {
  const file = statePath();
  const text = JSON.stringify(state);
  chain = chain.then(async () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      await writeFile(file + ".tmp", text);
      await rename(file + ".tmp", file);
    } catch (error) {
      console.error("[radio] could not save call-in topic state", error);
    }
  });
  return chain;
}
