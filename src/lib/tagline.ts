// Jamie's tagline, "What's up, Kelowna? It's your girl Jamie.", is her occasional signature, not a
// line she says in every segment (Jeff, Dec 8 9:46 PM). She says it at most once per ~60 minutes of
// airtime: on her first segment after the gap, which in practice is her first break after the top
// of an hour. The last-said time is saved on disk so a restart does not make her repeat it.
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";

// Never more often than this.
export const TAGLINE_MIN_GAP_MS = 55 * 60_000;
// After this gap, her next segment gets it even inside the same clock hour.
export const TAGLINE_MAX_GAP_MS = 75 * 60_000;

export function hourKey(at: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}`;
}

// Whether Jamie's tagline is due at this segment's air time.
export function taglineDue(lastSaidAt: number | null, at: number, timeZone: string): boolean {
  if (lastSaidAt === null || !Number.isFinite(lastSaidAt)) return true;
  const gap = at - lastSaidAt;
  if (gap < TAGLINE_MIN_GAP_MS) return false;
  if (gap >= TAGLINE_MAX_GAP_MS) return true;
  return hourKey(at, timeZone) !== hourKey(lastSaidAt, timeZone);
}

function taglinePath() {
  return path.join(path.dirname(libraryRoot()), "jamie-tagline.json");
}

export function loadTaglineLastSaid(): number | null {
  try {
    const file = taglinePath();
    if (!existsSync(file)) return null;
    const saved = JSON.parse(readFileSync(file, "utf8")) as { lastSaidAt?: unknown };
    return typeof saved.lastSaidAt === "number" && Number.isFinite(saved.lastSaidAt) ? saved.lastSaidAt : null;
  } catch {
    return null;
  }
}

let chain: Promise<void> = Promise.resolve();
export function saveTaglineLastSaid(lastSaidAt: number) {
  const file = taglinePath();
  const text = JSON.stringify({ lastSaidAt });
  chain = chain.then(async () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      await writeFile(`${file}.tmp`, text);
      await rename(`${file}.tmp`, file);
    } catch (error) {
      console.error("[radio] could not save Jamie tagline time", error);
    }
  });
  return chain;
}
