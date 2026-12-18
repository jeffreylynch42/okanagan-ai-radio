import test from "node:test";
import assert from "node:assert/strict";
import {
  SPONSORS,
  SPONSOR_EVERY_MAX_SONGS,
  SPONSOR_EVERY_MIN_SONGS,
  SPONSOR_MIN_GAP_MS,
  afterSponsorAired,
  allReads,
  freshSponsorState,
  pickSponsorRead,
  sponsorDue,
  sponsorScript,
  sponsorWords,
  type SponsorState,
} from "@/lib/sponsors";

function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

test("Imagine Floors is the sponsor and has varied solo and two-host reads", () => {
  const sponsor = SPONSORS.find((s) => s.id === "imagine-floors");
  assert.ok(sponsor);
  assert.equal(sponsor!.title, "Sponsored by Imagine Floors");
  assert.ok(sponsor!.reads.length >= 5);
  const styles = new Set(sponsor!.reads.map((r) => r.style));
  assert.ok(styles.has("host") && styles.has("cohost") && styles.has("duo"));
  const ids = allReads().map((r) => r.read.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("every read is about 12 to 20 seconds, names the sponsor and the phone number, and never mentions AI", () => {
  for (const { read } of allReads()) {
    const words = sponsorWords(read);
    // About 2.6 words a second at the host pace.
    // Up to about 24 seconds including the closing thanks to Mark.
    assert.ok(words >= 28 && words <= 66, `${read.id} has ${words} words`);
    const text = read.turns.map((t) => t.text).join(" ");
    assert.match(text, /Imagine Floors/);
    assert.match(text, /two five oh, four eight six, three nine hundred/);
    assert.doesNotMatch(text, /\bAI\b|artificial intelligence|suno/i);
    for (const turn of read.turns) {
      assert.ok(turn.text.trim().length > 0);
      if (read.style !== "duo") assert.equal(turn.speaker, read.style);
    }
    if (read.style === "duo") {
      assert.ok(read.turns.length >= 2);
      assert.ok(new Set(read.turns.map((t) => t.speaker)).size === 2);
    }
  }
});

test("every Imagine Floors read ends with a quick, varied thanks to Mark for the twenty", () => {
  const sponsor = SPONSORS.find((s) => s.id === "imagine-floors")!;
  const tags: string[] = [];
  for (const read of sponsor.reads) {
    const last = read.turns[read.turns.length - 1]!.text;
    const m = last.match(/[^.!?]*\bMark\b[^.!?]*[.!?]$/);
    assert.ok(m, `"${read.id} does not end with a thanks to Mark: ${last}"`);
    assert.match(m![0], /thank/i);
    assert.match(m![0], /twenty/i);
    assert.ok(m![0].trim().split(/\s+/).length <= 9, `"${read.id} closing is too long: ${m![0]}"`);
    assert.equal((read.turns.map((t) => t.text).join(" ").match(/\bMark\b/g) ?? []).length, 1, read.id);
    tags.push(m![0].trim());
  }
  assert.equal(new Set(tags).size, tags.length, "closing thanks should vary between reads");
});

test("scripts label the speakers in two-host reads and stay plain for solo reads", () => {
  const duo = allReads().find((r) => r.read.style === "duo")!.read;
  const solo = allReads().find((r) => r.read.style === "host")!.read;
  const script = sponsorScript(duo, "Whiskey Neeks", "J Rock");
  assert.match(script, /^(Whiskey Neeks|J Rock): /);
  assert.ok(script.includes("J Rock: ") && script.includes("Whiskey Neeks: "));
  assert.equal(sponsorScript(solo, "Whiskey Neeks", "J Rock"), solo.turns[0]!.text);
});

test("a sponsor read is due only after 5 or 6 songs, and never within the minimum gap", () => {
  const now = 1_000_000_000;
  const base: SponsorState = { ...freshSponsorState(0.1), nextAfterSongs: 5, lastAiredAt: now - 60 * 60_000 };
  assert.equal(sponsorDue({ ...base, songsSinceLast: 4 }, now), false);
  assert.equal(sponsorDue({ ...base, songsSinceLast: 5 }, now), true);
  assert.equal(sponsorDue({ ...base, nextAfterSongs: 6, songsSinceLast: 5 }, now), false);
  assert.equal(sponsorDue({ ...base, nextAfterSongs: 6, songsSinceLast: 6 }, now), true);
  assert.equal(sponsorDue({ ...base, songsSinceLast: 9, lastAiredAt: now - SPONSOR_MIN_GAP_MS + 1000 }, now), false);
  assert.equal(sponsorDue({ ...base, songsSinceLast: 9, lastAiredAt: null }, now), true);
  assert.equal(sponsorDue({ ...base, songsSinceLast: 9 }, now, []), false);
});

test("reads rotate through the whole bag before repeating and never air twice in a row", () => {
  const random = seeded(7);
  let state = freshSponsorState(0.9);
  const sequence: string[] = [];
  let at = 0;
  for (let i = 0; i < 60; i += 1) {
    const picked = pickSponsorRead(state, random)!;
    sequence.push(picked.read.id);
    at += 25 * 60_000;
    state = afterSponsorAired(state, picked.read.id, picked.bag, at, random());
    assert.equal(state.songsSinceLast, 0);
    assert.ok(state.nextAfterSongs >= SPONSOR_EVERY_MIN_SONGS && state.nextAfterSongs <= SPONSOR_EVERY_MAX_SONGS);
  }
  for (let i = 1; i < sequence.length; i += 1) assert.notEqual(sequence[i], sequence[i - 1], `repeat at ${i}`);
  const n = allReads().length;
  for (let start = 0; start + n <= sequence.length; start += n) {
    assert.equal(new Set(sequence.slice(start, start + n)).size, n, `bag not complete at ${start}`);
  }
});

test("a stale bag with unknown read ids is ignored", () => {
  const state = { ...freshSponsorState(), bag: ["gone-read"], lastReadId: null };
  const picked = pickSponsorRead(state, seeded(3))!;
  assert.ok(allReads().some((r) => r.read.id === picked.read.id));
});

test("cadence over a simulated day lands around two to three reads an hour", () => {
  // Rotation: update, song, update, song, update, song, id, song. A song is about 3.5 minutes
  // plus a short intro; a break about 40 seconds.
  const random = seeded(11);
  let state = freshSponsorState(random());
  let at = 0;
  let reads = 0;
  const gaps: number[] = [];
  let lastRead = -1;
  for (let slot = 0; slot < 8 * 24 * 4; slot += 1) {
    const kind = ["update", "song", "update", "song", "update", "song", "id", "song"][slot % 8];
    if (kind === "song") {
      at += 3.6 * 60_000;
      state = { ...state, songsSinceLast: state.songsSinceLast + 1 };
    } else if (kind === "update" && sponsorDue(state, at)) {
      const picked = pickSponsorRead(state, random)!;
      state = afterSponsorAired(state, picked.read.id, picked.bag, at, random());
      if (lastRead >= 0) gaps.push(at - lastRead);
      lastRead = at;
      reads += 1;
      at += 18_000;
    } else {
      at += 40_000;
    }
  }
  const hours = at / 3_600_000;
  const perHour = reads / hours;
  console.log(`sponsor reads per hour: ${perHour.toFixed(2)}`);
  assert.ok(perHour >= 1.8 && perHour <= 3.2, `reads per hour ${perHour.toFixed(2)}`);
  for (const gap of gaps) assert.ok(gap >= SPONSOR_MIN_GAP_MS);
});
