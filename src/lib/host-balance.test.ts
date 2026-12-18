import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { creditSoloScript, soloRoleForTurn } from "./host-balance";

const HOST = "Whiskey Neeks";
const COHOST = "J Rock";

describe("host balance", () => {
  it("gives Host 1 and Host 2 equal turns across solo breaks", () => {
    const roles = Array.from({ length: 40 }, (_, i) => soloRoleForTurn(i, true));
    assert.equal(roles.filter((r) => r === "host").length, 20);
    assert.equal(roles.filter((r) => r === "cohost").length, 20);
    for (let i = 1; i < roles.length; i += 1) assert.notEqual(roles[i], roles[i - 1]);
  });

  it("keeps Host 1 on every solo break when two-host mode is off", () => {
    for (let i = 0; i < 6; i += 1) assert.equal(soloRoleForTurn(i, false), "host");
  });

  it("credits a solo break to the host who reads it", () => {
    const intro = "Whiskey Neeks here on Okanagan Radio. Snowplow on Highway 97.";
    assert.equal(creditSoloScript(intro, "host", HOST, COHOST), intro);
    assert.equal(
      creditSoloScript(intro, "cohost", HOST, COHOST),
      "J Rock here on Okanagan Radio. Snowplow on Highway 97.",
    );
    assert.equal(
      creditSoloScript("You're locked in to Okanagan Radio, I'm Whiskey Neeks.", "cohost", HOST, COHOST),
      "You're locked in to Okanagan Radio, I'm J Rock.",
    );
  });

  it("leaves breaks that name neither host unchanged for Host 2", () => {
    const plain = "Next up, Log Truck Morning.";
    assert.equal(creditSoloScript(plain, "cohost", HOST, COHOST), plain);
  });
});
