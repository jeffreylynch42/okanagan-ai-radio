import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VOTE_REMINDER_LINES,
  VOTE_REMINDER_MAX_GAP_MS,
  VOTE_REMINDER_MIN_GAP_MS,
  pickVoteReminderLine,
  voteReminderDue,
} from "./vote-reminder";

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

  it("asks for thumbs up or down on the website, without naming who made a song or AI", () => {
    assert.ok(VOTE_REMINDER_LINES.length >= 6);
    for (const line of VOTE_REMINDER_LINES) {
      assert.match(line, /thumbs up/i);
      assert.match(line, /thumbs down/i);
      assert.match(line, /okanaganradio\.com|website|site/i);
      assert.doesNotMatch(line, /\b(suno|a\.?i\.?|artist|by)\b/i);
      assert.ok(line.split(/\s+/).length <= 32, line);
    }
    assert.equal(new Set(VOTE_REMINDER_LINES).size, VOTE_REMINDER_LINES.length);
  });
});
