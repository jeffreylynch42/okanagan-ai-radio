import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CALLIN_PENDING_CAP,
  applyAction,
  callinIntro,
  callinThanks,
  checkRate,
  cleanCallerName,
  markAired,
  pickNextApproved,
  sniffAudio,
  splitExpired,
  type CallinEntry,
} from "./callin-model";

const HOUR = 3600_000;
function entry(over: Partial<CallinEntry> = {}): CallinEntry {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    name: "Sarah",
    status: "pending",
    createdAt: 1_000_000,
    durationMs: 9000,
    bytes: 90_000,
    visitor: "v1",
    ip: "i1",
    ...over,
  };
}

describe("call-in state machine", () => {
  it("approves and rejects pending calls, and stamps the approval", () => {
    const approved = applyAction(entry(), "approve", 5000)!;
    assert.equal(approved.status, "approved");
    assert.equal(approved.approvedAt, 5000);
    assert.equal(applyAction(entry(), "reject", 5000)!.status, "rejected");
    assert.equal(applyAction(entry(), "hold", 5000), null);
  });

  it("only an approved call can be aired, and it airs once", () => {
    assert.equal(markAired(entry(), 9), null);
    const aired = markAired(entry({ status: "approved" }), 9)!;
    assert.equal(aired.status, "aired");
    assert.equal(aired.airedAt, 9);
    assert.equal(markAired(aired, 10), null);
  });

  it("lets the admin approve an aired or rejected call again, but not air a rejected one", () => {
    assert.equal(applyAction(entry({ status: "aired" }), "approve", 1)!.status, "approved");
    assert.equal(applyAction(entry({ status: "rejected" }), "approve", 1)!.status, "approved");
    assert.equal(applyAction(entry({ status: "approved" }), "hold", 1)!.status, "pending");
    assert.equal(applyAction(entry({ status: "skipped" }), "approve", 1)!.status, "approved");
    assert.equal(applyAction(entry({ status: "skipped" }), "hold", 1), null);
    assert.equal(applyAction(entry({ status: "rejected" }), "reject", 1), null);
  });

  it("picks the oldest approval first and ignores everything else", () => {
    const a = entry({ id: "a".repeat(36), status: "approved", approvedAt: 300 });
    const b = entry({ id: "b".repeat(36), status: "approved", approvedAt: 100 });
    const c = entry({ id: "c".repeat(36), status: "pending", approvedAt: 1 });
    const d = entry({ id: "d".repeat(36), status: "aired", approvedAt: 2 });
    assert.equal(pickNextApproved([a, b, c, d])!.id, b.id);
    assert.equal(pickNextApproved([c, d]), null);
  });
});

describe("call-in limits", () => {
  const now = 10 * HOUR;
  const mine = (n: number, age = 1000) =>
    Array.from({ length: n }, (_, i) => entry({ id: `${i}`.padStart(36, "0"), createdAt: now - age - i }));

  it("allows three an hour per listener, then says when to come back", () => {
    assert.equal(checkRate({ entries: mine(2), visitor: "v1", ip: "i1", now }).ok, true);
    const blocked = checkRate({ entries: mine(3), visitor: "v1", ip: "i1", now });
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.status, 429);
      assert.ok(blocked.retryAfterSec! > 3000);
    }
  });

  it("frees the listener once the calls are over an hour old", () => {
    assert.equal(checkRate({ entries: mine(3, HOUR + 5), visitor: "v1", ip: "i1", now }).ok, true);
  });

  it("caps one IP across many cookies, and the pending queue overall", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      entry({ id: `${i}`.padStart(36, "0"), visitor: `v${i + 10}`, createdAt: now - 1000 }),
    );
    assert.equal(checkRate({ entries: many, visitor: "fresh", ip: "i1", now }).ok, false);
    assert.equal(checkRate({ entries: many, visitor: "fresh", ip: "other", now }).ok, true);
    const full = Array.from({ length: CALLIN_PENDING_CAP }, (_, i) =>
      entry({ id: `${i}`.padStart(36, "0"), status: "approved", visitor: `x${i}`, ip: `y${i}`, createdAt: now - 5 * HOUR }),
    );
    const verdict = checkRate({ entries: full, visitor: "fresh", ip: "other", now });
    assert.equal(verdict.ok, false);
  });

  it("drops only old aired and rejected calls", () => {
    const now2 = 100 * 24 * HOUR;
    const old = 80 * 24 * HOUR;
    const list = [
      entry({ id: "1".repeat(36), status: "aired", airedAt: old }),
      entry({ id: "2".repeat(36), status: "rejected", createdAt: old, reviewedAt: old }),
      entry({ id: "3".repeat(36), status: "approved", createdAt: old }),
      entry({ id: "4".repeat(36), status: "aired", airedAt: now2 - HOUR }),
      entry({ id: "5".repeat(36), status: "skipped", createdAt: old, reviewedAt: old }),
    ];
    const { keep, drop } = splitExpired(list, now2);
    assert.deepEqual(drop.map((item) => item.id[0]), ["1", "2", "5"]);
    assert.deepEqual(keep.map((item) => item.id[0]), ["3", "4"]);
  });
});

describe("caller names and host lines", () => {
  it("keeps a plain first name and drops digits, links, and rude names", () => {
    assert.equal(cleanCallerName("  Sarah  "), "Sarah");
    assert.equal(cleanCallerName("Jean-Luc"), "Jean-Luc");
    assert.equal(cleanCallerName("Zoë"), "Zoë");
    assert.equal(cleanCallerName("bob123 http://x.co"), "bob http x.co");
    assert.equal(cleanCallerName("shit"), "");
    assert.equal(cleanCallerName(""), "");
    assert.equal(cleanCallerName(42), "");
    assert.ok(cleanCallerName("A".repeat(60)).length <= 20);
  });

  it("introduces and thanks with or without a name, never naming the music tool", () => {
    for (const seed of ["a", "b", "c", "d"]) {
      assert.match(callinIntro("Sarah", seed), /Sarah/);
      assert.doesNotMatch(callinIntro("", seed), /undefined|\$\{/);
      assert.match(callinThanks("Sarah", seed, "Riley"), /music/);
      assert.match(callinThanks("", seed, "Riley"), /music/);
      assert.doesNotMatch(callinIntro("", seed) + callinThanks("", seed, "Riley"), /suno/i);
    }
  });
});

describe("audio sniffing", () => {
  const pad = (head: number[], extra: Record<number, string> = {}) => {
    const bytes = new Uint8Array(32);
    bytes.set(head);
    for (const [at, text] of Object.entries(extra)) bytes.set([...text].map((c) => c.charCodeAt(0)), Number(at));
    return bytes;
  };
  it("recognises Chrome webm, Safari mp4, Firefox ogg, wav and mp3", () => {
    assert.equal(sniffAudio(pad([0x1a, 0x45, 0xdf, 0xa3]))!.ext, "webm");
    assert.equal(sniffAudio(pad([0, 0, 0, 0x18], { 4: "ftypisom" }))!.ext, "m4a");
    assert.equal(sniffAudio(pad([], { 0: "OggS" }))!.ext, "ogg");
    assert.equal(sniffAudio(pad([], { 0: "RIFF", 8: "WAVE" }))!.ext, "wav");
    assert.equal(sniffAudio(pad([], { 0: "ID3" }))!.ext, "mp3");
  });
  it("refuses playlists, scripts and junk", () => {
    assert.equal(sniffAudio(new TextEncoder().encode("#EXTM3U\nhttp://example.com/x.ts\n")), null);
    assert.equal(sniffAudio(new TextEncoder().encode("<html>not audio at all</html>")), null);
    assert.equal(sniffAudio(new Uint8Array(4)), null);
  });
});
