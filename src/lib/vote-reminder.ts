// Vote reminders (Jeff, Dec 15 8:44 PM; updated Dec 17 9:14 PM): now and then a host, in the song
// intro, asks listeners to smash that like button when they like the song, and to hit thumbs down
// if they don't like it, because that helps the station improve. Short, natural and varied, never the
// same line twice running, and at most about once every 45 to 60 minutes. The last-said time and
// the last line used are saved on disk (vote-reminder.json) so a restart does not repeat it.
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";

// Never more often than this.
export const VOTE_REMINDER_MIN_GAP_MS = 45 * 60_000;
// After this long, the next song intro carries one.
export const VOTE_REMINDER_MAX_GAP_MS = 60 * 60_000;

export const VOTE_REMINDER_LINES: readonly string[] = [
  "Like this song? Smash that like button. If you don't like the song, hit that thumbs down. It helps the station improve.",
  "Feeling this one? Go ahead and smash that like button. And if you don't like the song, hit that thumbs down, because it helps the station improve.",
  "Got you tapping the wheel? Smash that like button. Not your thing? If you don't like the song, hit that thumbs down. That helps us improve too.",
  "Love it? Smash that like button, right now. If you don't like the song, hit that thumbs down. Every vote helps the station improve.",
  "Don't be shy. If you like it, smash that like button. If you don't like the song, hit that thumbs down. It helps the station improve.",
  "Hearing something you like? Smash that like button. If you don't like the song, hit that thumbs down. It helps the station improve, honest.",
  "Quick favour: smash that like button when you like a song. If you don't like the song, hit that thumbs down. That's how the station improves.",
  "If this one's a keeper, smash that like button. If you don't like the song, hit that thumbs down, and don't hold back. It helps the station improve.",
  "You know what to do if you like it: smash that like button. If you don't like the song, hit that thumbs down. It helps the station improve.",
  "Give us your verdict. Like the song? Smash that like button. If you don't like the song, hit that thumbs down. It helps the station improve.",
];

export type VoteReminderState = { lastSaidAt: number | null; lastIndex: number | null };

// Due once at least 45 minutes have passed. Between 45 and 60 minutes it comes on some intros and
// not others, so it does not land at exactly the same spacing every time; by 60 it is always due.
export function voteReminderDue(lastSaidAt: number | null, at: number, roll = Math.random()): boolean {
  if (lastSaidAt === null || !Number.isFinite(lastSaidAt)) return true;
  const gap = at - lastSaidAt;
  if (gap < VOTE_REMINDER_MIN_GAP_MS) return false;
  if (gap >= VOTE_REMINDER_MAX_GAP_MS) return true;
  const progress = (gap - VOTE_REMINDER_MIN_GAP_MS) / (VOTE_REMINDER_MAX_GAP_MS - VOTE_REMINDER_MIN_GAP_MS);
  return roll < progress;
}

// Picks a line that is not the one used last time.
export function pickVoteReminderLine(lastIndex: number | null, roll = Math.random()): { text: string; index: number } {
  const n = VOTE_REMINDER_LINES.length;
  const choices = Array.from({ length: n }, (_, i) => i).filter((i) => i !== lastIndex);
  const index = choices[Math.min(choices.length - 1, Math.floor(roll * choices.length))]!;
  return { text: VOTE_REMINDER_LINES[index]!, index };
}

function statePath() {
  return path.join(path.dirname(libraryRoot()), "vote-reminder.json");
}

export function loadVoteReminderState(): VoteReminderState {
  try {
    const file = statePath();
    if (!existsSync(file)) return { lastSaidAt: null, lastIndex: null };
    const saved = JSON.parse(readFileSync(file, "utf8")) as { lastSaidAt?: unknown; lastIndex?: unknown };
    return {
      lastSaidAt: typeof saved.lastSaidAt === "number" && Number.isFinite(saved.lastSaidAt) ? saved.lastSaidAt : null,
      lastIndex: typeof saved.lastIndex === "number" && Number.isInteger(saved.lastIndex) ? saved.lastIndex : null,
    };
  } catch {
    return { lastSaidAt: null, lastIndex: null };
  }
}

let chain: Promise<void> = Promise.resolve();
export function saveVoteReminderState(state: VoteReminderState) {
  const file = statePath();
  const text = JSON.stringify(state);
  chain = chain.then(async () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      await writeFile(file + ".tmp", text);
      await rename(file + ".tmp", file);
    } catch (error) {
      console.error("[radio] could not save vote reminder state", error);
    }
  });
  return chain;
}
