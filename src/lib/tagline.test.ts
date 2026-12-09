import assert from "node:assert/strict";
import { test } from "node:test";
import { taglineDue } from "@/lib/tagline";
import { COHOST_OPENER, withCohostOpener, withCohostOpenerText, type Turn } from "@/lib/banter";
import { newsBreakParts, newsStructureProblems } from "@/lib/news-break";

const TZ = "America/Vancouver";
const at = (iso: string) => Date.parse(iso);

test("the tagline is due on Jamie's first segment after the hour turns, at most about once an hour", () => {
  // Never said: due.
  assert.equal(taglineDue(null, at("2026-12-09T05:10:00Z"), TZ), true);
  // Said at 9:05 PT; 9:40 PT is the same hour and only 35 min later: not due.
  assert.equal(taglineDue(at("2026-12-09T05:05:00Z"), at("2026-12-09T05:40:00Z"), TZ), false);
  // 10:03 PT is a new hour but only 58 min later: due (within ~60 min).
  assert.equal(taglineDue(at("2026-12-09T05:05:00Z"), at("2026-12-09T06:03:00Z"), TZ), true);
  // Said at 9:50 PT; 10:05 PT is a new hour but only 15 min later: not due.
  assert.equal(taglineDue(at("2026-12-09T05:50:00Z"), at("2026-12-09T06:05:00Z"), TZ), false);
  // Long gap in the same hour-of-day the next day: due.
  assert.equal(taglineDue(at("2026-12-09T05:05:00Z"), at("2026-12-10T05:20:00Z"), TZ), true);
  // 70 min later inside one hour (impossible?) still due by the max gap.
  assert.equal(taglineDue(at("2026-12-09T05:00:00Z"), at("2026-12-09T05:00:00Z") + 80 * 60_000, TZ), true);
});

test("outside the tagline slot Jamie starts normally, and a writer copy is stripped", () => {
  const turns: Turn[] = [
    { speaker: "cohost", text: "What's up, Kelowna? It's your girl Jamie. RCMP blocked off an intersection in Rutland." },
    { speaker: "host", text: "The intersection is largely closed to vehicles." },
    { speaker: "cohost", text: "What's up Kelowna? It's your girl, Jamie." },
  ];
  const out = withCohostOpener(turns, false);
  assert.deepEqual(out.map((t) => t.text), ["RCMP blocked off an intersection in Rutland.", "The intersection is largely closed to vehicles."]);
  assert.equal(withCohostOpenerText("What's up, Kelowna? It's your girl Jamie. Next up, Vineyard Road.", false), "Next up, Vineyard Road.");
  const withIt = withCohostOpener(turns, true);
  assert.equal(withIt[0]!.text, COHOST_OPENER);
  assert.equal(withIt.filter((t) => /your girl/i.test(t.text)).length, 1);
});

test("a duo news break without the tagline still has Jamie reading the story first", () => {
  const tow = { title: "Vernon tow truck driver seriously injured in hit-and-run crash on Highway 97", summary: "" };
  const parts = newsBreakParts("From Castanet: A tow truck driver suffered serious injuries in a hit-and-run collision on Highway 97 in Vernon early Monday, and police are looking for the driver responsible. It's 8:30 in the evening in Kelowna. Okanagan Radio.", [tow])!;
  const turns: Turn[] = [
    { speaker: "cohost", text: parts.read },
    { speaker: "host", text: "Police put the collision at about 7:50 a.m." },
  ];
  assert.deepEqual(newsStructureProblems(withCohostOpener(turns, false), parts), []);
  assert.deepEqual(newsStructureProblems(withCohostOpener(turns, true), parts), []);
  const lukeFirst: Turn[] = [{ speaker: "host", text: "Rough news." }, { speaker: "cohost", text: parts.read }];
  assert.ok(newsStructureProblems(lukeFirst, parts).includes("story not read by Jamie"));
});
