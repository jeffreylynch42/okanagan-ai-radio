import assert from "node:assert/strict";
import { test } from "node:test";
import { newsBreakParts, newsStructureProblems, reactionProblems } from "@/lib/news-break";
import { banterProblems, withCohostOpener, COHOST_OPENER, type Turn } from "@/lib/banter";

const tow = {
  title: "Vernon tow truck driver seriously injured in hit-and-run crash on Highway 97",
  summary:
    "A tow truck driver suffered serious injuries in a hit-and-run collision on Highway 97 in Vernon early Monday, and police are looking for the driver responsible. Police said the collision took place at about 7:50 a.m. in the 7600 block of Highway 97. The tow truck operator was responding to a call when he was struck.",
};
const deskTow =
  "From Castanet: A tow truck driver suffered serious injuries in a hit-and-run collision on Highway 97 in Vernon early Monday, and police are looking for the driver responsible. It's 8:30 in the evening in Kelowna. Okanagan Radio.";

test("the read is the story and its credit, without the time and station close", () => {
  const parts = newsBreakParts(deskTow, [tow])!;
  assert.match(parts.read, /^A tow truck driver suffered serious injuries/);
  assert.match(parts.read, /That's according to Castanet\.$/);
  assert.doesNotMatch(parts.read, /Okanagan Radio|8:30/);
  assert.equal(parts.outlet, "Castanet");
  assert.ok(parts.extra.some((s) => /7:50/.test(s)));
});

test("a source with nothing more has no extra facts", () => {
  const parts = newsBreakParts("Crash cleared from Highway 97. That's from Castanet. It's 8:30 in the evening in Kelowna. Okanagan Radio.", [
    { title: "Crash cleared from Highway 97", summary: "" },
  ])!;
  assert.deepEqual(parts.extra, []);
});

test("the story must come first after the opener, with the credit", () => {
  const parts = newsBreakParts(deskTow, [tow])!;
  const good = withCohostOpener<Turn>([
    { speaker: "cohost", text: parts.read },
    { speaker: "host", text: "Police put the collision at about 7:50 a.m. in the 7600 block of Highway 97." },
  ]);
  assert.equal(good[0]!.text, COHOST_OPENER);
  assert.deepEqual(newsStructureProblems(good, parts), []);
  // Reactions first, story never said: rejected.
  const bad = withCohostOpener<Turn>([
    { speaker: "host", text: "That's tough to hear about the tow truck driver." },
    { speaker: "cohost", text: "Yeah, I hope they catch the driver soon. That's according to Castanet." },
  ]);
  assert.ok(newsStructureProblems(bad, parts).includes("story not read first"));
  const noCredit = withCohostOpener<Turn>([{ speaker: "cohost", text: parts.read.replace(/ That's according to Castanet\./, "") }]);
  assert.ok(newsStructureProblems(noCredit, parts).includes("credit not in the read"));
});

const ctx = (parts: NonNullable<ReturnType<typeof newsBreakParts>>) => ({
  read: parts.read,
  extra: parts.extra,
  source: `${parts.extra.join(" ")} ${parts.read}`,
  clock: "8:30 in the evening",
  lastSongTitle: "Winter Lights on Bernard Avenue",
  category: "local",
});

test("a reaction that adds a source fact passes", () => {
  const parts = newsBreakParts(deskTow, [tow])!;
  const turns: Turn[] = [
    { speaker: "host", text: "Police say it happened at about 7:50 a.m. in the 7600 block of Highway 97." },
    { speaker: "cohost", text: "The tow truck operator was responding to a call when he was struck." },
  ];
  assert.deepEqual(reactionProblems(turns, ctx(parts)), []);
});

test("filler, questions, teasing, songs and empty reactions are rejected", () => {
  const parts = newsBreakParts(deskTow, [tow])!;
  const c = ctx(parts);
  const bad = (text: string, speaker: "host" | "cohost" = "host") => reactionProblems([{ speaker, text }], c);
  assert.ok(bad("Drive careful out there.").length);
  assert.ok(bad("Really hope they find them soon.").includes("banned phrase"));
  assert.ok(bad("That's tough to hear about the tow truck driver.").length);
  assert.ok(bad("Did you hear it happened at about 7:50 a.m.?").includes("question"));
  assert.ok(bad("Jamie, you would have missed that 7:50 a.m. crash.").includes("names the other host"));
  assert.ok(bad("After Winter Lights on Bernard Avenue, the operator was responding to a call.").includes("song title"));
  assert.ok(bad("Gotta support them, especially after the crash.").length);
  assert.ok(bad("It is a bad one.").includes("no new fact"));
  assert.ok(bad("It happened at 9:15 a.m. while the operator was responding to a call.").some((p) => p.startsWith("new number")));
  assert.ok(reactionProblems([{ speaker: "cohost", text: "The operator was responding to a call." }], c).includes("host reacts first"));
});

test("filler phrases are in the guard for any banter", () => {
  const input = { source: "A crash on Highway 97. That's from Castanet.", category: "local", clock: "", lastSongTitle: null, opener: "cohost" as const };
  for (const line of ["Drive careful out there!", "Let's keep our fingers crossed.", "That's tough to hear.", "Gotta support them."]) {
    const turns: Turn[] = [
      { speaker: "cohost", text: "A crash on Highway 97, that's from Castanet." },
      { speaker: "host", text: `${line} Highway 97 is busy today for everyone driving.` },
    ];
    assert.ok(banterProblems(turns, input).includes("banned phrase"), line);
  }
});

test("a bare headline is joined by its first detail sentence, and old or framing text is dropped", () => {
  const loans = {
    title: "B.C. student loans to begin flowing after accidental freeze",
    summary: "Finance Minister Peter Milobar had said last Thursday that loan payments to students at public post-secondary schools were inadvertently stopped.",
  };
  const parts = newsBreakParts("B.C. student loans to begin flowing after accidental freeze. That's from CBC. It's 8:13 in the evening in Kelowna. Okanagan Radio.", [loans])!;
  assert.match(parts.read, /freeze\. Finance Minister Peter Milobar had said last Thursday .* stopped\. That's from CBC\.$/);
  assert.deepEqual(parts.extra, []);
  const crash = newsBreakParts("Crash cleared from Highway 97. Drivers should expect delays. That's according to Castanet.", [
    { title: "Crash cleared from Highway 97", summary: "UPDATE 2:45 p.m. The crash has now been cleared and traffic is flowing again. ORIGINAL 1:45 p.m. A crash is slowing Harvey Avenue east of Gordon Drive." },
  ])!;
  // "Traffic is flowing again" adds nothing to "crash cleared": not a new fact.
  assert.deepEqual(crash.extra, []);
  const stats = newsBreakParts("It's 9:35 at night in Kelowna. B.C. retail lost 12,300 jobs last month, leaving 317,200 people in that work, Statistics Canada says.", [])!;
  assert.match(stats.read, /^B\.C\. retail lost 12,300 jobs/);
});

test("the time line is dropped whatever the wording or position", () => {
  const a = newsBreakParts("RCMP blocked off an intersection in Rutland. That's according to Castanet. It's 9:40 at night in Kelowna. Okanagan Radio.", [])!;
  assert.equal(a.read, "RCMP blocked off an intersection in Rutland. That's according to Castanet.");
  const b = newsBreakParts("RCMP blocked off an intersection in Rutland. That's according to Castanet. It's 8:34 in the evening in Kelowna. Okanagan Radio.", [])!;
  assert.equal(b.read, a.read);
});
