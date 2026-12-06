import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cleanVariety, looksLikeMp3, moveTrackOrder, tempoBandFromBpm, validateTrackFields } from "./library-model";

describe("library model", () => {
  it("requires a title and keeps the host script short", () => {
    const ok = validateTrackFields({
      title: "Lake Light",
      artist: "Jeff Lynch",
      credit: "Made with Suno",
      description: "A slow one about the lake.",
    });
    assert.equal(ok.ok, true);
    const missing = validateTrackFields({ title: "  ", artist: "", credit: "", description: "" });
    assert.equal(missing.ok, false);
  });

  it("moves songs up and down without dropping any", () => {
    const tracks = [{ id: "a" }, { id: "b" }, { id: "c" }];
    assert.deepEqual(
      moveTrackOrder(tracks, "b", "up")?.map((track) => track.id),
      ["b", "a", "c"],
    );
    assert.equal(moveTrackOrder(tracks, "a", "up"), null);
    assert.deepEqual(
      moveTrackOrder(tracks, "b", "down")?.map((track) => track.id),
      ["a", "c", "b"],
    );
  });

  it("does not swap a song with a station id", () => {
    const tracks = [
      { id: "song", role: "song" as const },
      { id: "jingle", role: "id" as const },
    ];
    assert.equal(moveTrackOrder(tracks, "song", "down"), null);
    assert.equal(moveTrackOrder(tracks, "jingle", "up"), null);
  });

  it("recognizes an ID3 header and rejects plain text", () => {
    const mp3 = new Uint8Array(80);
    mp3[0] = 0x49;
    mp3[1] = 0x44;
    mp3[2] = 0x33;
    assert.equal(looksLikeMp3(mp3), true);
    assert.equal(looksLikeMp3(new TextEncoder().encode("not a song, just a note")), false);
  });
});

describe("track variety", () => {
  it("keeps only known vocal, tempo, and lead values", () => {
    const cleaned = cleanVariety({
      vocal: "female",
      tempoBpm: "74.4",
      tempoBand: "nope",
      leadInstrument: "pedal-steel",
      feel: "story",
      key: "E major",
    });
    assert.deepEqual(cleaned, {
      vocal: "female",
      tempoBpm: 74,
      tempoBand: "ballad",
      leadInstrument: "pedal-steel",
      feel: "story",
      key: "E major",
    });
    assert.equal(cleanVariety({ vocal: "choir" }), undefined);
  });

  it("maps BPM into ballad, mid, and upbeat bands", () => {
    assert.equal(tempoBandFromBpm(74), "ballad");
    assert.equal(tempoBandFromBpm(112), "mid");
    assert.equal(tempoBandFromBpm(120), "upbeat");
  });
});
