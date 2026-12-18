import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VOTE_REMINDER_LINES,
  VOTE_REMINDER_MAX_GAP_MS,
  VOTE_REMINDER_MIN_GAP_MS,
  pickVoteReminderLine,
  voteReminderDue,
} from "./vote-reminder";
import { creditSoloScript, soloRoleForTurn } from "./host-balance";

const MIN = 60_000;

describe("vote reminders", () => {
  it("is due on the first song intro when none has aired yet", () => {
    assert.equal(voteReminderDue(null, Date.now()), true);
  });

  it("never airs more often than every 45 minutes, and always by 60", () => {
    const last = 1_000_000_000_000;
    assert.equal(voteReminderDue(last, last + 44 * MIN, 0), false);
    assert.equal(voteReminderDue(last, last + VOTE_REMINDER_MIN_GAP_MS - 1, 0), false);
    assert.equal(voteReminderDue(last, last + VOTE_REMINDER_MAX_GAP_MS, 0.99), true);
    assert.equal(voteReminderDue(last, last + 90 * MIN, 0.99), true);
  });

  it("comes on somewhere between 45 and 60 minutes", () => {
    const last = 1_000_000_000_000;
    assert.equal(voteReminderDue(last, last + 46 * MIN, 0.5), false);
    assert.equal(voteReminderDue(last, last + 58 * MIN, 0.5), true);
  });

  it("spaces reminders 45 to 60 minutes apart across a day of song intros", () => {
    let last: number | null = null;
    const aired: number[] = [];
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let t = 0; t < 24 * 60 * MIN; t += 4 * MIN) {
      if (voteReminderDue(last, t, rand())) {
        aired.push(t);
        last = t;
      }
    }
    for (let i = 1; i < aired.length; i += 1) {
      const gap = aired[i]! - aired[i - 1]!;
      assert.ok(gap >= VOTE_REMINDER_MIN_GAP_MS, "gap " + gap);
      assert.ok(gap <= VOTE_REMINDER_MAX_GAP_MS + 4 * MIN, "gap " + gap);
    }
    assert.ok(aired.length >= 20 && aired.length <= 32, "count " + aired.length);
  });

  it("never picks the same line twice in a row", () => {
    for (let last = 0; last < VOTE_REMINDER_LINES.length; last += 1) {
      for (let k = 0; k < 50; k += 1) {
        const pick = pickVoteReminderLine(last, k / 50);
        assert.notEqual(pick.index, last);
        assert.equal(pick.text, VOTE_REMINDER_LINES[pick.index]);
      }
    }
  });

  it("asks listeners to smash that like button and to hit thumbs down if they don't like the song", () => {
    assert.ok(VOTE_REMINDER_LINES.length >= 6);
    for (const line of VOTE_REMINDER_LINES) {
      assert.match(line, /smash that like button/i);
      assert.match(line, /if you don't like the song, hit that thumbs down/i);
      assert.match(line, /improv/i);
      assert.doesNotMatch(line, /\b(suno|a\.?i\.?|artist)\b/i);
      assert.ok(line.split(/\s+/).length <= 32, line);
    }
    assert.equal(new Set(VOTE_REMINDER_LINES).size, VOTE_REMINDER_LINES.length);
  });

  it("varies the openings so the reminders don't sound repeated", () => {
    const openings = VOTE_REMINDER_LINES.map((line) => line.split(/[.?:,]/)[0]!.trim().toLowerCase());
    assert.equal(new Set(openings).size, VOTE_REMINDER_LINES.length);
  });

  it("is read by both hosts, since either one reads song intros", () => {
    // Song intros alternate between Host 1 and Host 2 (speakSolo), and the reminder rides on the intro.
    const hostLines = VOTE_REMINDER_LINES.filter((_, i) => soloRoleForTurn(i, true) === "host");
    const cohostLines = VOTE_REMINDER_LINES.filter((_, i) => soloRoleForTurn(i, true) === "cohost");
    assert.ok(hostLines.length >= 3 && cohostLines.length >= 3);
    for (const line of [...hostLines, ...cohostLines]) {
      assert.match(line, /smash that like button/i);
      assert.match(line, /thumbs down/i);
    }
    // No line names a host, so re-crediting to J Rock leaves it unchanged.
    for (const line of VOTE_REMINDER_LINES) {
      assert.equal(creditSoloScript(line, "cohost", "Whiskey Neeks", "J Rock"), line);
    }
  });
});
