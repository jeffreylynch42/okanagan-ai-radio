import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContentBrief, Story } from "./types";
import { markAired } from "./aired";
import { HOST_NAME } from "./config";
import { mentionsHost } from "./script";
import { pickUpdate } from "./updates";

function story(partial: Partial<Story> & Pick<Story, "title" | "url" | "source">): Story {
  return { place: "Kelowna", publishedAt: Date.parse("2026-12-05T18:00:00Z"), summary: "", scope: "local", ...partial };
}

const brief: ContentBrief = {
  fetchedAt: Date.now(),
  weather: null,
  forecasts: [
    {
      place: "Kelowna",
      tempC: -3,
      feelsC: -6,
      code: 73,
      summary: "snow",
      windKmh: 12,
      precipMm: 0.6,
      todayMax: 1,
      todayMin: -5,
      precipProb: 40,
      sunrise: "",
      sunset: "2026-12-05T16:05",
      tomorrowSummary: "partly cloudy",
      tomorrowMax: 2,
      tomorrowMin: -4,
    },
  ],
  roads: [story({ title: "Slippery sections between Pennask Summit and Loon Lake Road on Highway 97C", url: "https://example/97c", source: "DriveBC", place: "Highway 97C", summary: "Slippery sections between Pennask Summit and Loon Lake Road (Pennask Summit)." })],
  news: [story({ title: "Council approves the new park", url: "https://example/park", source: "Castanet", summary: "Kelowna council voted 7 to 2 on Monday to build the new park on Lakeshore Road. Construction starts in the spring." })],
  events: [story({ title: "Saturday market returns downtown", url: "https://example/market", source: "Kelowna Now", summary: "The downtown Kelowna market returns on Saturday, December 12 with registration open for vendors." })],
  sports: [story({ title: "Rockets win 4-2 at Prospera Place", url: "https://example/rockets", source: "Castanet Sports" })],
  wider: [story({ title: "BC Hydro applying to raise residential rates", url: "https://example/hydro", source: "CBC British Columbia", scope: "provincial", place: "B.C.", summary: "BC Hydro wants rates up 3.5 percent in April." })],
  newsStale: false,
  errors: [],
};

describe("update rotation", () => {
  it("cycles categories and does not repeat a story in the same window", () => {
    const aired = { items: [] as ReturnType<typeof markAired>, last: null as string | null, phrase: 0 };
    const lines: string[] = [];
    const categories: string[] = [];
    let namedLast = false;
    for (let i = 0; i < 6; i += 1) {
      const pick = pickUpdate({
        brief,
        aired: aired.items,
        lastCategory: aired.last,
        lastSongTitle: "Vineyard Road",
        phraseIndex: aired.phrase,
        now: new Date("2026-12-05T19:20:00Z"),
        timeZone: "America/Vancouver",
        hostName: HOST_NAME,
        mentionHost: !namedLast,
      });
      lines.push(pick.script);
      categories.push(pick.category);
      const named = mentionsHost(pick.script, HOST_NAME);
      if (namedLast) assert.equal(named, false);
      namedLast = named;
      if (pick.category !== "backsell") aired.last = pick.category;
      aired.phrase += 1;
      for (const item of pick.aired) aired.items = markAired(aired.items, item);
    }
    assert.deepEqual(categories.slice(0, 5), ["local", "weather", "roads", "wider", "events"]);
    assert.ok(categories[5] === "events" || categories[5] === "backsell");
    assert.equal(new Set(lines).size, 6);
    for (const line of lines) assert.ok(line.split(/\s+/).length <= 70);
    assert.match(lines[0]!, /new park|7 to 2/);
    assert.match(lines[1]!, /Kelowna/i);
    assert.match(lines[2]!, /Highway 97C/);
    assert.match(lines[2]!, /DriveBC/);
    assert.match(lines[3]!, /BC Hydro/);
    assert.doesNotMatch(lines.join(" "), /\b(vibes?|cozy|stay tuned|whether you're|in the loop|folks)\b/i);
    assert.doesNotMatch(lines.join(" "), /confirmed brief|won't guess|I checked/i);
    assert.ok(lines.some((line) => mentionsHost(line, HOST_NAME)));
    assert.ok(lines.some((line) => !mentionsHost(line, HOST_NAME)));
    const seventh = pickUpdate({
      brief,
      aired: aired.items,
      lastCategory: aired.last,
      lastSongTitle: "Vineyard Road",
      phraseIndex: aired.phrase,
      now: new Date("2026-12-05T19:20:00Z"),
      timeZone: "America/Vancouver",
      hostName: HOST_NAME,
    });
    assert.equal(seventh.category, "backsell");
    assert.match(seventh.script, /Vineyard Road/);
  });
});

describe("update rotation", () => {
  it("does not air a reworded road story or the same category twice when others are fresh", () => {
    const full: ContentBrief = {
      ...brief,
      roads: [
        story({ title: "Slippery sections between Pennask Summit and Loon Lake Road on Highway 97C", url: "https://example/97c-a", source: "DriveBC", place: "Highway 97C", summary: "Slippery sections near Pennask." }),
        story({ title: "Slippery sections between Loon Lake Road (34 miles west of Pennask Summit) and Aspen Grove on Highway 97C", url: "https://example/97c-b", source: "DriveBC", place: "Highway 97C", summary: "Slippery sections near Loon Lake." }),
        story({ title: "Slippery sections between Exit 286 and Helmer Road on Highway 5", url: "https://example/hwy5", source: "DriveBC", place: "Highway 5", summary: "Slippery sections on the Coquihalla." }),
      ],
    };
    let items: ReturnType<typeof markAired> = [];
    let last: string | null = null;
    const picks: { category: string; title: string }[] = [];
    for (let i = 0; i < 8; i += 1) {
      const pick = pickUpdate({
        brief: full,
        aired: items,
        lastCategory: last,
        lastSongTitle: "Vineyard Road",
        phraseIndex: i,
        now: new Date("2026-12-05T19:20:00Z"),
        timeZone: "America/Vancouver",
        hostName: HOST_NAME,
      });
      picks.push({ category: pick.category, title: pick.title });
      if (pick.category !== "backsell") last = pick.category;
      for (const item of pick.aired) items = markAired(items, item);
    }
    const titles = picks.map((item) => item.title);
    assert.equal(titles.filter((title) => /97C|Pennask|Loon Lake/.test(title)).length, 1);
    assert.ok(titles.some((title) => /Highway 5|Helmer|Coquihalla/.test(title)));
    for (let i = 1; i < picks.length; i += 1) {
      if (picks[i]!.category === "backsell") continue;
      assert.notEqual(picks[i]!.category, picks[i - 1]!.category);
    }
  });
});
