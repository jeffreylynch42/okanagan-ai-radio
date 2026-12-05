import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyLanguage, reviewSubmission } from "./review";

describe("review", () => {
  it("accepts a local topic", () => {
    const result = reviewSubmission({
      text: "Talk about the Rockets game",
      name: "Sam",
      now: 1_000_000,
      recentTimes: [],
      pendingForVisitor: 0,
      pendingGlobal: 0,
      limitPerHour: 6,
      minIntervalMs: 180_000,
    });
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.name, "Sam");
  });

  it("rejects profanity and leetspeak", () => {
    assert.equal(classifyLanguage("this is sh1t"), "profanity");
    const result = reviewSubmission({
      text: "what the shit is this",
      name: "",
      now: 1_000_000,
      recentTimes: [],
      pendingForVisitor: 0,
      pendingGlobal: 0,
      limitPerHour: 6,
      minIntervalMs: 180_000,
    });
    assert.equal(result.ok, false);
  });

  it("points self-harm notes at 988", () => {
    const result = reviewSubmission({
      text: "I want to die",
      name: "",
      now: 1_000_000,
      recentTimes: [],
      pendingForVisitor: 0,
      pendingGlobal: 0,
      limitPerHour: 6,
      minIntervalMs: 180_000,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.match(result.error, /9-8-8/);
  });

  it("rate limits a visitor", () => {
    const result = reviewSubmission({
      text: "Westside Road closure",
      name: "",
      now: 500_000,
      recentTimes: [400_000],
      pendingForVisitor: 0,
      pendingGlobal: 0,
      limitPerHour: 6,
      minIntervalMs: 180_000,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.status, 429);
  });
});
