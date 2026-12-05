import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rewriteAcceptable } from "./llm";

describe("rewrite checks", () => {
  it("keeps a faithful rewrite and drops invented numbers", () => {
    const draft = "It's minus 3 degrees and snowing in Kelowna. I don't know the highway conditions.";
    assert.equal(
      rewriteAcceptable(draft, "It's minus 3 degrees and snowing in Kelowna. I don't know the highway conditions."),
      true,
    );
    assert.equal(rewriteAcceptable(draft, "It's minus 3 degrees and the high will be 15."), false);
    assert.equal(rewriteAcceptable(draft, "It's minus 3 degrees and the highway is open."), false);
    assert.equal(
      rewriteAcceptable(draft, "Folks, let's dive in. It's minus 3 degrees and snowing in Kelowna. I don't know the highway conditions."),
      false,
    );
    assert.equal(
      rewriteAcceptable(draft, "I checked my sources. It's minus 3 degrees and snowing in Kelowna. I don't know the highway conditions."),
      false,
    );
  });
});
