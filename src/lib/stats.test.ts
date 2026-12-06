import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markAired } from "./aired";
import { HOST_NAME } from "./config";
import { breakProblems } from "./desk";
import { hasFluff } from "./script";
import {
  SERIES,
  composeStatFacts,
  formatCount,
  formatPercent,
  monthLabel,
  spokenPeriod,
  spokenFigures,
  percentChange,
  rankStatFacts,
  changeIsSane,
  scaleValue,
  type SeriesData,
  type StatPoint,
} from "./stats";
import type { ContentBrief } from "./types";
import { pickUpdate } from "./updates";

function pt(refPer: string, value: number, release = "2026-12-04T08:30:00-05:00"): StatPoint {
  return { refPer, value, releaseTime: release, statusCode: 0, securityLevelCode: 0 };
}

function series(id: string, points: StatPoint[]): SeriesData {
  const def = SERIES.find((item) => item.id === id);
  if (!def) throw new Error(id);
  return { def, points };
}

const fixture: SeriesData[] = [
  series("ca_unemp", [pt("2025-11-01", 6.6), pt("2026-10-01", 6.7), pt("2026-11-01", 6.4)]),
  series("bc_unemp", [pt("2025-11-01", 6.4), pt("2026-10-01", 6.3), pt("2026-11-01", 5.9)]),
  series("ca_emp", [pt("2025-11-01", 21135.9), pt("2026-10-01", 21100.1), pt("2026-11-01", 21124.0)]),
  series("bc_emp", [pt("2025-11-01", 2949.5), pt("2026-10-01", 2941.3), pt("2026-11-01", 2954.9)]),
  series("kel_unemp", [pt("2025-11-01", 10.4), pt("2026-10-01", 9.6), pt("2026-11-01", 8.0)]),
  series("kel_emp", [pt("2025-11-01", 132.1), pt("2026-10-01", 129.9), pt("2026-11-01", 136.9)]),
  series("ca_earn", [pt("2025-09-01", 1314.65, "2026-11-26T08:30:00-05:00"), pt("2026-09-01", 1357.92, "2026-11-26T08:30:00-05:00")]),
  series("bc_earn", [pt("2025-09-01", 1309.68, "2026-11-26T08:30:00-05:00"), pt("2026-08-01", 1369.5, "2026-11-26T08:30:00-05:00"), pt("2026-09-01", 1374.36, "2026-11-26T08:30:00-05:00")]),
  series("ca_cpi", [pt("2025-10-01", 165.3, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 170.4, "2026-11-16T08:30:00-05:00")]),
  series("bc_cpi", [pt("2025-10-01", 159.4, "2026-11-16T08:30:00-05:00"), pt("2026-09-01", 163.5, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 163.4, "2026-11-16T08:30:00-05:00")]),
  series("ca_rent", [pt("2025-10-01", 166.1, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 169.0, "2026-11-16T08:30:00-05:00")]),
  series("bc_rent", [pt("2025-10-01", 164.7, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 166.9, "2026-11-16T08:30:00-05:00")]),
  series("ca_food", [pt("2025-10-01", 196.9, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 201.6, "2026-11-16T08:30:00-05:00")]),
  series("bc_food", [pt("2025-10-01", 189.9, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 194.4, "2026-11-16T08:30:00-05:00")]),
  series("ca_gas", [pt("2025-10-01", 199.4, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 261.0, "2026-11-16T08:30:00-05:00")]),
  series("bc_gas", [pt("2025-10-01", 221.3, "2026-11-16T08:30:00-05:00"), pt("2026-10-01", 282.9, "2026-11-16T08:30:00-05:00")]),
  series("kel_starts", [pt("2025-10-01", 182, "2026-11-18T08:30:00-05:00"), pt("2026-09-01", 126, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 129, "2026-11-18T08:30:00-05:00")]),
  series("kel_starts_sf", [pt("2025-10-01", 20, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 27, "2026-11-18T08:30:00-05:00")]),
  series("kel_starts_apt", [pt("2025-10-01", 140, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 78, "2026-11-18T08:30:00-05:00")]),
  series("kel_under", [
    pt("2025-10-01", 6197, "2026-11-18T08:30:00-05:00"),
    pt("2025-11-01", 5768, "2026-11-18T08:30:00-05:00"),
    pt("2026-08-01", 4034, "2026-11-18T08:30:00-05:00"),
    pt("2026-09-01", 3862, "2026-11-18T08:30:00-05:00"),
    pt("2026-10-01", 3204, "2026-11-18T08:30:00-05:00"),
  ]),
  series("kel_complete", [pt("2025-10-01", 188, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 839, "2026-11-18T08:30:00-05:00")]),
  series("ca_starts", [pt("2025-10-01", 19806, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 21059, "2026-11-18T08:30:00-05:00")]),
  series("ca_starts_sf", [pt("2025-10-01", 4003, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 3498, "2026-11-18T08:30:00-05:00")]),
  series("ca_starts_multi", [pt("2025-10-01", 15803, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 17561, "2026-11-18T08:30:00-05:00")]),
  series("bc_starts", [pt("2025-10-01", 2784, "2026-11-18T08:30:00-05:00"), pt("2026-10-01", 3794, "2026-11-18T08:30:00-05:00")]),
  series("bc_const", [pt("2025-11-01", 264.1), pt("2026-10-01", 264.4), pt("2026-11-01", 259.2)]),
  series("bc_mfg", [pt("2025-11-01", 185.2), pt("2026-10-01", 180.9), pt("2026-11-01", 185.5)]),
  series("bc_retail", [pt("2025-11-01", 341.8), pt("2026-10-01", 329.5), pt("2026-11-01", 317.2)]),
  series("bc_health", [pt("2025-11-01", 413.6), pt("2026-10-01", 439.8), pt("2026-11-01", 444.4)]),
  series("bc_foodsvc", [pt("2025-11-01", 193.5), pt("2026-10-01", 188.8), pt("2026-11-01", 188.9)]),
];

function numbersIn(text: string) {
  return spokenFigures(text);
}

const NOW = Date.parse("2026-12-05T19:00:00-07:00");
function factsFrom(data = fixture) {
  return composeStatFacts(data, NOW);
}

describe("official stats", () => {
  it("speaks months, counts and percents plainly", () => {
    assert.equal(monthLabel("2026-11-01"), "November 2026");
    assert.equal(spokenPeriod("2026-11-01", NOW), "last month");
    assert.equal(spokenPeriod("2026-10-01", NOW), "in October");
    assert.equal(spokenPeriod("2026-09-01", NOW), "in September");
    assert.equal(formatCount(136900), "136,900");
    assert.equal(formatPercent(8), "8");
    assert.equal(formatPercent(6.4), "6.4");
    assert.equal(Math.round(percentChange(261, 199.4)!), 31);
  });

  it("scales CMA employment from thousands and leaves rates alone", () => {
    const kel = fixture.find((item) => item.def.id === "kel_emp")!;
    assert.equal(scaleValue(136.9, kel.def), 136900);
    const rate = fixture.find((item) => item.def.id === "kel_unemp")!;
    assert.equal(scaleValue(8, rate.def), 8);
  });

  it("builds short sourced breaks from fetched points only, including surprising ones", () => {
    const facts = factsFrom();
    assert.ok(facts.length >= 6);
    const surprise = facts.filter((fact) => fact.kind === "surprise");
    assert.ok(surprise.length >= 3, surprise.map((f) => f.id).join(","));
    const kelStarts = facts.find((fact) => fact.id === "kel-starts")!;
    assert.match(kelStarts.body, /129 homes in October/);
    assert.match(kelStarts.body, /182 a year ago/);
    assert.match(kelStarts.body, /CMHC/);
    assert.doesNotMatch(kelStarts.body, /single-family|apartments/);
    const kelJobless = facts.find((fact) => fact.id === "kel-unemployment")!;
    assert.match(kelJobless.body, /Kelowna's jobless rate fell to 8 percent last month/);
    assert.match(kelJobless.body, /down from 10\.4 a year ago/);
    assert.match(kelJobless.body, /Statistics Canada says/);
    assert.doesNotMatch(kelJobless.body, /9\.6|5\.9|November 2026|three-month average|Kelowna area/);
    const gas = facts.find((fact) => fact.id === "gasoline")!;
    assert.equal(gas.kind, "surprise");
    assert.match(gas.body, /Gas prices in B\.C\. were up 28 percent in October from a year ago/);
    assert.match(gas.body, /Statistics Canada says/);
    assert.doesNotMatch(gas.body, /31 percent|November/);
    const retail = facts.find((fact) => fact.id.startsWith("bc-jobs") && /retail/.test(fact.body))!;
    assert.match(retail.body, /317,200/);
    assert.match(retail.body, /24,600/);
    for (const fact of facts) {
      assert.equal(hasFluff(fact.body), false, fact.body);
      assert.deepEqual(breakProblems(fact.body), [], fact.body);
      const words = fact.body.split(/\s+/).filter(Boolean);
      assert.ok(words.length <= 40, `${words.length} ${fact.body}`);
      assert.ok(spokenFigures(fact.body).length <= 2, fact.body);
      assert.doesNotMatch(fact.body, /in the Kelowna area|November 2026|October 2026|September 2026/);
      assert.ok(fact.source === "Statistics Canada" || fact.source === "CMHC");
      assert.ok(fact.period);
    }
  });

  it("does not invent figures: every number in a break appears in the source points", () => {
    const allowed = new Set<string>();
    for (const item of fixture) {
      for (const point of item.points) {
        const scaled = scaleValue(point.value, item.def);
        allowed.add(formatCount(scaled));
        allowed.add(String(Math.round(scaled)));
        allowed.add(formatPercent(point.value));
        allowed.add(formatPercent(scaled));
        if (item.def.unit === "persons") allowed.add(formatCount(scaled));
      }
    }
    // Derived, still from those points.
    allowed.add("31"); // gasoline 261 vs 199.4
    allowed.add("28"); // bc gas 282.9 vs 221.3 -> 27.8 rounded to 27.8? formatPercent 27.8
    allowed.add("27.8");
    allowed.add("29"); // starts 129 vs 182
    allowed.add("3.1"); // canada cpi
    allowed.add("2.5");
    allowed.add("1.7");
    allowed.add("1.3");
    allowed.add("2.4");
    allowed.add("23,900");
    allowed.add("13,600");
    allowed.add("7,000");
    allowed.add("24,600");
    allowed.add("30,800");
    allowed.add("4,600");
    allowed.add("5,200");
    allowed.add("12,300");
    allowed.add("10,000");
    allowed.add("6.3");
    allowed.add("5.9");
    allowed.add("10.4");
    allowed.add("9.6");
    for (const fact of factsFrom()) {
      for (const raw of numbersIn(fact.body)) {
        const year = /(?:19|20)\d{2}/.test(raw);
        if (year) continue;
        assert.ok(allowed.has(raw) || allowed.has(raw.replace(/,/g, "")), `${raw} in ${fact.body}`);
      }
    }
  });

  it("skips an unreliable point instead of reading it", () => {
    const bad: SeriesData[] = [
      series("kel_starts", [pt("2026-10-01", 129, "2026-11-18T08:30:00-05:00")].map((point) => ({ ...point, statusCode: 8 }))),
    ];
    assert.equal(composeStatFacts(bad).some((fact) => fact.id === "kel-starts"), false);
  });

  it("keeps a large but consistent year-over-year move and drops a 10x unit error", () => {
    assert.equal(
      changeIsSane({ current: 3204, compare: 6197, history: [6197, 5768, 5523, 5471, 5228, 4787, 4442, 4488, 4203, 4302, 4034, 3862, 3204] }),
      true,
    );
    assert.equal(
      changeIsSane({ current: 261, compare: 199.4, history: [199.4, 189.5, 196.3, 238, 259.3, 273.7, 245.8, 254.6, 252.2, 267.6, 261] }),
      true,
    );
    assert.equal(changeIsSane({ current: 1_369_000, compare: 136_900, history: [132_100, 129_900, 1_369_000] }), false);
    const broken = fixture.map((item) => {
      if (item.def.id !== "kel_emp") return item;
      const points = item.points.map((point) => point.refPer === "2026-11-01" ? { ...point, value: 1369.0 } : point);
      return { ...item, points };
    });
    const facts = composeStatFacts(broken, NOW);
    const kel = facts.find((fact) => fact.id === "kel-employment");
    assert.equal(kel, undefined);
  });

  it("airs stats as an occasional slot and does not repeat the same one right away", () => {
    const facts = factsFrom();
    const brief: ContentBrief = {
      fetchedAt: Date.now(),
      weather: null,
      forecasts: [],
      roads: [],
      news: [],
      events: [],
      sports: [],
      wider: [],
      stats: facts,
      newsStale: false,
      errors: [],
    };
    const now = new Date("2026-12-05T19:00:00-07:00");
    let items: ReturnType<typeof markAired> = [];
    const scripts: string[] = [];
    const titles: string[] = [];
    let last: string | null = "wider";
    for (let i = 0; i < 6; i += 1) {
      const pick = pickUpdate({
        brief,
        aired: items,
        lastCategory: last,
        lastSongTitle: "Ice Wine Harvest",
        phraseIndex: i,
        now,
        timeZone: "America/Vancouver",
        hostName: HOST_NAME,
        mentionHost: i % 2 === 0,
      });
      if (pick.category === "stats") {
        scripts.push(pick.script);
        titles.push(pick.title);
      }
      if (pick.category !== "backsell") last = pick.category;
      for (const item of pick.aired) items = markAired(items, item, now.getTime());
    }
    assert.ok(scripts.length >= 1);
    assert.equal(new Set(titles).size, titles.length);
    for (const script of scripts) {
      assert.doesNotMatch(script, /\b(vibes?|cozy|stay tuned|whether you're|Suno)\b/i);
      assert.ok(script.split(/\s+/).length <= 80);
    }
    const ranked = rankStatFacts(facts, now.getTime());
    assert.ok(ranked[0]!.releasedAt >= ranked.at(-1)!.releasedAt || /Kelowna|gasoline|jobs/i.test(ranked[0]!.title + ranked[0]!.body));
  });
});
