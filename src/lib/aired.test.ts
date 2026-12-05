import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  AIRED_TTL_MS,
  hasMaterialChange,
  isFresh,
  isFreshStory,
  isNearDuplicate,
  markAired,
  sameRoadStory,
  storyFingerprint,
  storyId,
  tokenOverlap,
} from "./aired";

const pennask = {
  title: "Slippery sections between Pennask Summit and Loon Lake Road on Highway 97C",
  url: "https://example/97c-a",
  source: "DriveBC",
  summary: "Slippery sections between Pennask Summit and Loon Lake Road (Pennask Summit).",
};
const loonReword = {
  title: "Slippery sections between Loon Lake Road (34 miles west of Pennask Summit) and Aspen Grove (23 miles east of Merritt) on Highway 97C",
  url: "https://example/97c-b",
  source: "DriveBC",
  summary: "Slippery sections between Loon Lake Road and Aspen Grove.",
};
const closed = {
  title: "Highway 97C is closed between Pennask Summit and Loon Lake Road",
  url: "https://example/97c-c",
  source: "DriveBC",
  summary: "The highway is closed at Pennask Summit.",
};
const coq = {
  title: "Slippery sections between Exit 286: Merritt - 97C (Merritt) and Exit 315: Helmer Road on Highway 5",
  url: "https://example/hwy5",
  source: "DriveBC",
  summary: "Slippery sections on the Coquihalla.",
};

describe("aired log", () => {
  it("blocks a repeat unless the fingerprint changed or the window expired", () => {
    const story = { title: "Slippery sections on Highway 33", url: "https://example/road", summary: "Slippery sections." };
    const id = storyId(story);
    const first = storyFingerprint(story);
    const items = markAired([], id, first, 1_000);
    assert.equal(isFresh(items, id, first, 2_000), false);
    assert.equal(isFresh(items, id, storyFingerprint({ ...story, summary: "The highway is closed." }), 2_000), true);
    assert.equal(isFresh(items, id, first, 1_000 + AIRED_TTL_MS + 1), true);
  });

  it("treats a reworded DriveBC segment as the same story unless the condition changes", () => {
    assert.ok(sameRoadStory(`${pennask.title} ${pennask.summary}`, `${loonReword.title} ${loonReword.summary}`));
    assert.equal(sameRoadStory(`${pennask.title} ${pennask.summary}`, `${coq.title} ${coq.summary}`), false);
    let items = markAired([], { id: storyId(pennask), fingerprint: storyFingerprint(pennask), title: pennask.title, summary: pennask.summary }, 1_000);
    assert.equal(isFreshStory(items, loonReword, 2_000), false);
    assert.equal(isFreshStory(items, closed, 2_000), true);
    assert.equal(isFreshStory(items, coq, 2_000), true);
    assert.ok(hasMaterialChange(items[0]!, closed));
    const stamped97c = {
      ...pennask,
      summary: "Slippery sections between Pennask Summit and Loon Lake Road (Pennask Summit). Last update: December 5th, 2026 at 11:16am PCT. Next update: December 5th, 2026 at 4:00pm PCT.",
    };
    const stampedHwy5 = {
      ...coq,
      summary: "Slippery sections between Exit 286: Merritt - 97C (Merritt) and Exit 315: Helmer Road. Last update: December 5th, 2026 at 11:16am PCT. Next update: December 5th, 2026 at 4:00pm PCT.",
    };
    items = markAired([], { id: storyId(stamped97c), fingerprint: storyFingerprint(stamped97c), title: stamped97c.title, summary: stamped97c.summary }, 1_000);
    assert.equal(isFreshStory(items, stampedHwy5, 2_000), true);
  });

  it("blocks reworded headlines in any category when token overlap is high", () => {
    const first = { title: "Council approves the new park downtown", url: "https://example/park", summary: "Kelowna council voted for a new park." };
    const reword = { title: "Kelowna council approves new park downtown", url: "https://example/park-2", summary: "Council voted to approve a new park." };
    assert.ok(tokenOverlap(first.title, reword.title) > 0.6);
    const items = markAired([], { id: storyId(first), fingerprint: storyFingerprint(first), title: first.title, summary: first.summary }, 1_000);
    assert.equal(isNearDuplicate(items[0]!, reword), true);
    assert.equal(isFreshStory(items, reword, 2_000), false);
  });
});
