import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveVariety, temposClose, tracksTooSimilar } from "./variety";

describe("variety similarity", () => {
  const maleMidAcoustic = {
    vocal: "male" as const,
    tempoBpm: 108,
    tempoBand: "mid" as const,
    leadInstrument: "acoustic-guitar" as const,
  };
  const maleMidTele = {
    vocal: "male" as const,
    tempoBpm: 112,
    tempoBand: "mid" as const,
    leadInstrument: "telecaster" as const,
  };
  const femaleBalladSteel = {
    vocal: "female" as const,
    tempoBpm: 74,
    tempoBand: "ballad" as const,
    leadInstrument: "pedal-steel" as const,
  };

  it("calls two songs similar when two of vocal, tempo, and lead match", () => {
    assert.equal(tracksTooSimilar(maleMidAcoustic, maleMidTele), true);
    assert.equal(tracksTooSimilar(maleMidAcoustic, femaleBalladSteel), false);
    assert.equal(tracksTooSimilar(maleMidAcoustic, { ...femaleBalladSteel, vocal: "male" }), false);
    assert.equal(
      tracksTooSimilar(maleMidAcoustic, {
        vocal: "female",
        tempoBpm: 108,
        leadInstrument: "acoustic-guitar",
      }),
      true,
    );
  });

  it("treats close tempos as a match", () => {
    assert.equal(temposClose({ tempoBpm: 108 }, { tempoBpm: 112 }), true);
    assert.equal(temposClose({ tempoBpm: 74 }, { tempoBpm: 120 }), false);
    assert.equal(temposClose({ tempoBand: "mid" }, { tempoBand: "mid" }), true);
  });

  it("prefers saved attributes over the audit defaults", () => {
    const resolved = resolveVariety({
      title: "Coffee at the Diner",
      variety: { vocal: "duet", leadInstrument: "fiddle" },
    });
    assert.equal(resolved.vocal, "duet");
    assert.equal(resolved.leadInstrument, "fiddle");
    assert.equal(resolved.tempoBpm, 112);
    assert.equal(resolved.tempoBand, "mid");
  });

  it("fills in the audit for a known library title", () => {
    const resolved = resolveVariety({ title: "Winter Lights on Bernard Avenue" });
    assert.equal(resolved.vocal, "male");
    assert.equal(resolved.tempoBand, "ballad");
    assert.equal(resolved.leadInstrument, "piano");
  });

  it("fills in the audit for the new variety songs", () => {
    const twoStep = resolveVariety({ title: "Saturday Two-Step in Penticton" });
    assert.equal(twoStep.vocal, "female");
    assert.equal(twoStep.tempoBand, "upbeat");
    assert.equal(twoStep.leadInstrument, "fiddle");
    const trail = resolveVariety({ title: "You and Me on the Rail Trail" });
    assert.equal(trail.vocal, "duet");
    const bus = resolveVariety({ title: "The Early Bus from Lake Country" });
    assert.equal(bus.vocal, "female");
    assert.equal(bus.tempoBand, "ballad");
    assert.equal(bus.leadInstrument, "pedal-steel");
  });
});
