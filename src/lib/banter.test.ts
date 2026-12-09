import assert from "node:assert/strict";
import { test } from "node:test";
import { banterProblems, banterScript, banterSystemPrompt, parseBanter, type BanterInput } from "@/lib/banter";

const input: BanterInput = {
  source: "Kelowna's housing starts hit 412 units last month, up from 280 a year earlier. That's from Statistics Canada.",
  category: "stats",
  clock: "It's 9:40",
  lastSongTitle: "Knox Mountain Sunrise",
  opener: "host",
};

test("parses speaker lines and merges repeats", () => {
  const turns = parseBanter("LUKE: Housing starts hit 412 last month.\nKATE: Up from 280!\nKATE: That's a lot of framing crews.", "Lakeshore Luke", "Jamie");
  assert.ok(turns);
  assert.equal(turns!.length, 2);
  assert.equal(turns![1]!.speaker, "cohost");
  assert.match(banterScript(turns!), /^Luke: .* Jamie: /);
});

test("rejects unknown speakers and prose", () => {
  assert.equal(parseBanter("BOB: hi there"), null);
  assert.equal(parseBanter("Here is your banter"), null);
});

test("clean exchange passes", () => {
  const turns = parseBanter(
    "LUKE: Kate, Statistics Canada says Kelowna had 412 housing starts last month.\nKATE: Up from 280 a year earlier. That's a lot of framing crews out there, Luke.\nLUKE: Busy hammers all over town.",
  )!;
  assert.deepEqual(banterProblems(turns, input), []);
});

test("invented numbers, names and dates are caught", () => {
  const turns = parseBanter(
    "LUKE: Statistics Canada says 412 housing starts last month.\nKATE: And Mayor Dyas says 500 more are coming Monday.",
  )!;
  const problems = banterProblems(turns, input);
  assert.ok(problems.some((p) => p.startsWith("new number 500")));
  assert.ok(problems.some((p) => p.startsWith("new name")));
  assert.ok(problems.some((p) => p.startsWith("new date")));
});

test("lost source credit, AI mentions and fluff are caught", () => {
  const turns = parseBanter("LUKE: 412 housing starts last month, folks.\nKATE: Even the AI couldn't build that fast.")!;
  const problems = banterProblems(turns, input);
  assert.ok(problems.includes("lost source"));
  assert.ok(problems.includes("credit"));
  assert.ok(problems.includes("banned phrase"));
});

test("one voice or too long fails", () => {
  const solo = parseBanter("LUKE: Statistics Canada says 412 housing starts last month, up from 280.")!;
  assert.ok(banterProblems(solo, input).includes("one voice"));
  const long = parseBanter(`LUKE: ${"word ".repeat(50)}Statistics Canada.\nKATE: ${"more ".repeat(50)}`)!;
  assert.ok(banterProblems(long, input).includes("too long"));
});

test("prompt keeps facts locked and never credits songs", () => {
  const p = banterSystemPrompt();
  assert.match(p, /only the facts in the SOURCE/);
  assert.match(p, /Never say who made/);
});

test("credited outlet is found with abbreviations", async () => {
  const { creditedOutlet } = await import("@/lib/banter");
  assert.equal(creditedOutlet("Basic ICBC rates will remain unchanged through to 2028. That's from the B.C. government. It's 9:46 at night in Kelowna. Okanagan Radio."), "B.C. government");
  assert.equal(creditedOutlet("From Castanet: More than 20 staff members were shorted. Okanagan Radio."), "Castanet");
  assert.equal(creditedOutlet("The deadline is January 15. That's according to Kelowna Now. It's 9:46 at night in Kelowna."), "Kelowna Now");
  assert.equal(creditedOutlet("Kelowna's jobless rate fell to 8 percent, Statistics Canada says."), null);
});

test("Jamie opens every segment she speaks in, as her own first turn", async () => {
  const { withCohostOpener, withCohostOpenerText, COHOST_OPENER } = await import("@/lib/banter");
  assert.equal(COHOST_OPENER, "What's up, Kelowna? It's your girl Jamie.");
  const lukeFirst = parseBanter("LUKE: From Castanet: crews were busy.\nJAMIE: Hope everyone's okay.\nLUKE: Me too.")!;
  const a = withCohostOpener(lukeFirst);
  assert.deepEqual(a.map((t) => t.speaker), ["cohost", "host", "cohost", "host"]);
  assert.equal(a[0]!.text, COHOST_OPENER);
  const jamieFirst = parseBanter("JAMIE: What's up, Kelowna? It's your girl Jamie. Statistics Canada says 412.\nLUKE: Busy.")!;
  const b = withCohostOpener(jamieFirst);
  assert.equal(b[0]!.text, COHOST_OPENER);
  assert.equal(b[1]!.text, "Statistics Canada says 412.");
  const soloLuke: { speaker: "host" | "cohost"; text: string }[] = [{ speaker: "host", text: "It's 9 in the morning." }];
  assert.deepEqual(withCohostOpener(soloLuke), soloLuke);
  assert.equal(withCohostOpenerText("Next up, Vineyard Road."), "What's up, Kelowna? It's your girl Jamie. Next up, Vineyard Road.");
});
