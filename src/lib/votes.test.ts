import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { describe, it } from "node:test";
import {
  applyVote,
  checkVoteRate,
  currentVote,
  emptyStore,
  parseStore,
  parseVoteChoice,
  summarizeSongs,
  tallyTrack,
  votableTrackId,
  votesPath,
} from "./votes";

describe("song votes", () => {
  it("lets a listener like, switch, and undo a song", () => {
    let store = emptyStore();
    store = applyVote(store, "song-a", "listener-1", 1).store;
    assert.equal(currentVote(store, "song-a", "listener-1"), 1);
    assert.deepEqual(tallyTrack(store, "song-a"), { likes: 1, dislikes: 0, net: 1 });

    store = applyVote(store, "song-a", "listener-1", -1).store;
    assert.equal(currentVote(store, "song-a", "listener-1"), -1);
    assert.deepEqual(tallyTrack(store, "song-a"), { likes: 0, dislikes: 1, net: -1 });

    store = applyVote(store, "song-a", "listener-1", 0).store;
    assert.equal(currentVote(store, "song-a", "listener-1"), 0);
    assert.deepEqual(tallyTrack(store, "song-a"), { likes: 0, dislikes: 0, net: 0 });
  });

  it("counts one vote per listener and sorts the admin list by net", () => {
    let store = emptyStore();
    store = applyVote(store, "lake", "a", 1).store;
    store = applyVote(store, "lake", "b", 1).store;
    store = applyVote(store, "lake", "c", -1).store;
    store = applyVote(store, "orchard", "a", 1).store;
    const summary = summarizeSongs(store, [
      { id: "orchard", title: "Orchard Morning" },
      { id: "lake", title: "Lake Light" },
      { id: "quiet", title: "Quiet Road" },
    ]);
    assert.deepEqual(
      summary.map((row) => ({ id: row.id, likes: row.likes, dislikes: row.dislikes, net: row.net })),
      [
        { id: "lake", likes: 2, dislikes: 1, net: 1 },
        { id: "orchard", likes: 1, dislikes: 0, net: 1 },
        { id: "quiet", likes: 0, dislikes: 0, net: 0 },
      ],
    );
  });

  it("only exposes a library song id while a song is playing", () => {
    const songUrl = "/api/library/11111111-1111-4111-8111-111111111111";
    assert.equal(
      votableTrackId({ kind: "music", topic: "song", audioUrl: songUrl }),
      "11111111-1111-4111-8111-111111111111",
    );
    assert.equal(votableTrackId({ kind: "music", topic: "id", audioUrl: songUrl }), undefined);
    assert.equal(votableTrackId({ kind: "talk", topic: "intro", audioUrl: songUrl }), undefined);
    assert.equal(
      votableTrackId({ kind: "music", topic: "song", audioUrl: "/music/local-forecast.mp3" }),
      undefined,
    );
  });

  it("rejects a bad vote value and ignores junk in a saved file", () => {
    assert.equal(parseVoteChoice(1), 1);
    assert.equal(parseVoteChoice(-1), -1);
    assert.equal(parseVoteChoice(0), 0);
    assert.equal(parseVoteChoice("1"), null);
    assert.equal(parseVoteChoice(2), null);
    const store = parseStore({
      votes: { "song-a": { "listener-1": 1, bad: 4, "listener-2": -1 } },
    });
    assert.deepEqual(tallyTrack(store, "song-a"), { likes: 1, dislikes: 1, net: 0 });
  });

  it("rate-limits a burst but allows a quick undo", () => {
    const first = checkVoteRate([], 1_000);
    assert.equal(first.ok, true);
    const tooSoon = checkVoteRate(first.ok ? first.history : [], 1_100);
    assert.equal(tooSoon.ok, false);
    const undo = checkVoteRate(first.ok ? first.history : [], 1_250);
    assert.equal(undo.ok, true);
    const history = Array.from({ length: 40 }, (_, i) => 10_000 + i * 300);
    const burst = checkVoteRate(history, 10_000 + 39 * 300 + 300);
    assert.equal(burst.ok, false);
  });

  it("writes votes next to the library and uses a temp file path", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "oar-votes-"));
    assert.equal(votesPath(root), path.join(root, "votes.json"));
    const target = votesPath(root);
    const temp = `${target}.tmp`;
    await writeFile(temp, JSON.stringify({ votes: { "song-a": { "listener-1": 1 } } }, null, 2));
    const { rename } = await import("fs/promises");
    await rename(temp, target);
    const saved = parseStore(JSON.parse(await readFile(target, "utf8")));
    assert.equal(currentVote(saved, "song-a", "listener-1"), 1);
  });
});
