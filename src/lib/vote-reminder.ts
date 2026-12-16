// Vote reminders (Jeff, Dec 15 8:44 PM): now and then a host, in the song intro, asks listeners to
// tap thumbs up or thumbs down on the song on the website. Short, natural and varied, never the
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
  "Love this one or can't stand it? Don't just sit there, hit thumbs up or thumbs down on okanaganradio.com. You decide what plays more.",
  "Here's the deal: if this song's a banger, smash that thumbs up on okanaganradio.com. If it's a dud, give it the thumbs down. Be honest.",
  "You've got an opinion, we know you do. Thumbs up or thumbs down on this one, right on okanaganradio.com. Make it count.",
  "Time to be the judge. Thumbs up if this one's a keeper, thumbs down if you'd rather skip it, on okanaganradio.com.",
  "Don't keep it to yourself. Give this song a thumbs up or a thumbs down on okanaganradio.com, and we'll take the hint.",
  "Keeper or skipper? Tell us with a thumbs up or a thumbs down on okanaganradio.com.",
  "Your vote runs this station. Thumbs up or thumbs down on this one at okanaganradio.com, and don't be shy about it.",
  "Quick, before the chorus hits: thumbs up or thumbs down on this song, on okanaganradio.com. Pick one.",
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
