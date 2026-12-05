import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIRED_TTL_MS, isFresh, markAired, storyFingerprint, storyId } from "./aired";

describe("aired log", () => {
  it("blocks a repeat unless the fingerprint changed or the window expired", () => {
    const story = { title: "Slippery sections on Highway 33", url: "https://example/road", summary: "Slippery sections." };
    const id = storyId(story);
    const first = storyFingerprint(story);
    let items = markAired([], id, first, 1_000);
    assert.equal(isFresh(items, id, first, 2_000), false);
    assert.equal(isFresh(items, id, storyFingerprint({ ...story, summary: "The highway is closed." }), 2_000), true);
    assert.equal(isFresh(items, id, first, 1_000 + AIRED_TTL_MS + 1), true);
  });
});
