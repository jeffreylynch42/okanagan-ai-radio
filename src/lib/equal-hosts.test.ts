
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creditSoloScript, duoLeadForTurn, leadDuoTurns, soloRoleForTurn, swapSpeakers } from "./host-balance";
import { banterSystemPrompt, callinReactionSystemPrompt, cohostOpener } from "./banter";
import { newsReactionSystemPrompt } from "./news-break";
import { topicSystemPrompt } from "./callin-topic";
import { cohostInstructionsFor, ttsInstructionsFor } from "./config";

const TAG = cohostOpener();

describe("two equal co-hosts", () => {
  it("alternates who leads the two-host segments, 50/50", () => {
    const leads = Array.from({ length: 20 }, (_, i) => duoLeadForTurn(i));
    assert.equal(leads.filter((r) => r === "host").length, 10);
    assert.equal(leads.filter((r) => r === "cohost").length, 10);
    for (let i = 1; i < leads.length; i += 1) assert.notEqual(leads[i], leads[i - 1]);
  });

  it("keeps solo breaks split 50/50 between Whiskey Neeks and J Rock", () => {
    const roles = Array.from({ length: 10 }, (_, i) => soloRoleForTurn(i, true));
    assert.equal(roles.filter((r) => r === "host").length, 5);
    assert.equal(roles.filter((r) => r === "cohost").length, 5);
    assert.equal(creditSoloScript("Whiskey Neeks here on Okanagan Radio.", "cohost", "Whiskey Neeks", "J Rock"), "J Rock here on Okanagan Radio.");
  });

  it("lets J Rock lead unchanged, tagline included", () => {
    const turns = [
      { speaker: "cohost" as const, text: TAG },
      { speaker: "cohost" as const, text: "Story read." },
      { speaker: "host" as const, text: "Reaction." },
    ];
    assert.deepEqual(leadDuoTurns(turns, "cohost", TAG), turns);
  });

  it("lets Whiskey Neeks lead when it is his turn: he reads the story and J Rock reacts", () => {
    const turns = [
      { speaker: "cohost" as const, text: "Story read." },
      { speaker: "host" as const, text: "Reaction." },
      { speaker: "cohost" as const, text: "More." },
    ];
    assert.deepEqual(leadDuoTurns(turns, "host", TAG), [
      { speaker: "host", text: "Story read." },
      { speaker: "cohost", text: "Reaction." },
      { speaker: "host", text: "More." },
    ]);
  });

  it("drops J Rock's tagline turn when Whiskey Neeks leads, since it names J Rock", () => {
    const turns = [
      { speaker: "cohost" as const, text: TAG },
      { speaker: "cohost" as const, text: "Story read." },
      { speaker: "host" as const, text: "Reaction." },
    ];
    const led = leadDuoTurns(turns, "host", TAG);
    assert.deepEqual(led, [
      { speaker: "host", text: "Story read." },
      { speaker: "cohost", text: "Reaction." },
    ]);
    assert.ok(!led.some((t) => t.text === TAG));
  });

  it("swaps speakers without changing the words", () => {
    assert.deepEqual(swapSpeakers([{ speaker: "host" as const, text: "a" }]), [{ speaker: "cohost", text: "a" }]);
  });

  it("tells every writer prompt that the two are equal co-hosts", () => {
    for (const prompt of [
      banterSystemPrompt("Whiskey Neeks", "J Rock"),
      callinReactionSystemPrompt("Whiskey Neeks", "J Rock"),
      newsReactionSystemPrompt("Whiskey Neeks", "J Rock"),
      topicSystemPrompt("Whiskey Neeks", "J Rock"),
    ]) {
      assert.match(prompt, /equal co-hosts/);
    }
    assert.match(ttsInstructionsFor("Whiskey Neeks"), /co-host/);
    assert.match(cohostInstructionsFor("J Rock", "Whiskey Neeks"), /two equal co-hosts/);
    assert.doesNotMatch(cohostInstructionsFor("J Rock", "Whiskey Neeks"), /Bright, quick/);
  });
});
