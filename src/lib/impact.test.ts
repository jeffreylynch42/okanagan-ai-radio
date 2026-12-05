import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isImpactStory, isSkippedStory } from "./impact";

describe("impact filter", () => {
  it("keeps practical items that affect daily life", () => {
    assert.equal(isImpactStory("Bank of Canada raises the policy rate by 25 basis points to 2½%"), true);
    assert.equal(isImpactStory("Slippery sections between Mission Creek Bridge and Highway 97 (Kelowna)"), true);
    assert.equal(isImpactStory("Kelowna's 2027 budget approved, invests in public safety and transportation"), true);
    assert.equal(isImpactStory("It's business licence renewal time: Deadline January 15"), true);
    assert.equal(isImpactStory("Road closures and parking restrictions this weekend for Parade with a Purpose"), true);
    assert.equal(isImpactStory("BC Hydro applying to raise residential rates"), true);
  });

  it("drops fluff, gossip, and horse-race politics", () => {
    assert.equal(isImpactStory("Bank of Canada announces finalists for the twelfth annual Governor’s Challenge"), false);
    assert.equal(isImpactStory("Wine column: The etiquette of giving wine as a hostess gift"), false);
    assert.equal(isImpactStory("Outrageously oversized and gooey cookies for the holiday season"), false);
    assert.equal(isImpactStory("Polls show the party pulling ahead in the leadership race"), false);
    assert.equal(isSkippedStory("Police concerned as missing youth out of contact for several days"), true);
    assert.equal(isImpactStory("Legacy of popular Kelowna teacher and coach lives on"), false);
  });

  it("lets official road and alert items through", () => {
    assert.equal(
      isImpactStory("CONSTRUCTION on Highway 97", "Electrical maintenance in Kelowna.", { official: true }),
      true,
    );
  });
});
