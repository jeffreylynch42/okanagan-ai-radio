import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { markAired } from "./aired";
import {
  breakProblems,
  composeRoadReports,
  composeStoryText,
  isWorthAiring,
  notableWeather,
  sameTopic,
  splitSentences,
  toSpoken,
} from "./desk";
import { HOST_NAME } from "./config";
import { hasFluff, mentionsHost } from "./script";
import type { ContentBrief, Story } from "./types";
import { pickUpdate } from "./updates";

const NOW = Date.parse("2026-12-06T02:20:00Z");

function story(partial: Partial<Story> & Pick<Story, "title" | "source">): Story {
  return { url: `https://example/${partial.title}`, place: "Kelowna", publishedAt: NOW - 3600_000, summary: "", scope: "local", ...partial };
}

describe("spoken text", () => {
  it("expands dates, strips years and DriveBC time zones, and drops URLs", () => {
    assert.equal(toSpoken("The deadline is Jan. 15, 2027, and a $25 fee applies."), "The deadline is January 15, and a $25 fee applies.");
    assert.equal(toSpoken("Starting 7:00 AM PCT on Wednesday"), "Starting 7 a.m. on Wednesday");
    assert.equal(toSpoken("up 3.5% see https://x.ca/a now"), "up 3.5 percent see now");
    assert.equal(toSpoken("Coun. Brady Rogers"), "Councillor Brady Rogers");
  });

  it("does not split on initials or abbreviations", () => {
    assert.equal(splitSentences("Coast to Coast on K.L.O. Road was sold. It reopened.").length, 2);
  });
});

describe("story lines", () => {
  it("reads the lede as written, then one detail sentence, and never a cut-off sentence", () => {
    const text = composeStoryText(
      story({
        title: "Missing wage top-ups leave Kelowna daycare staff frustrated",
        source: "Castanet",
        summary:
          "More than 20 staff members at a Kelowna daycare have been shorted on their pay cheques. The daycare was sold on Aug. 1. Employees, whom Castanet News interviewed, say that the owners i",
      }),
    );
    assert.equal(
      text,
      "More than 20 staff members at a Kelowna daycare have been shorted on their pay cheques. The daycare was sold on August 1.",
    );
  });

  it("drops a last sentence the feed cut off with an ellipsis", () => {
    const text = composeStoryText(
      story({
        title: "Council wants co-op housing",
        source: "Castanet",
        summary: "A Kelowna city councillor wants to bring back co-op housing. The number of sales i...",
      }),
    );
    assert.equal(text, "A Kelowna city councillor wants to bring back co-op housing.");
  });

  it("falls back to the headline when the lede is a pun or a quote", () => {
    const text = composeStoryText(
      story({
        title: "Most benchmark housing prices in Okanagan drop",
        source: "Castanet",
        summary: "The housing market had its usual November cooldown, but the figures are more frigid this year. Realtors released November statistics on Friday, and it showed decreases across the board.",
      }),
    );
    assert.match(text!, /^Most benchmark housing prices in Okanagan drop\./);
    assert.doesNotMatch(text!, /cooldown|frigid/);
  });

  it("reads the facts when the first sentence is vague and the second has the figures", () => {
    const text = composeStoryText(
      story({
        title: "Kelowna's business licence renewal deadline is Jan. 15",
        source: "Kelowna Now",
        summary: "The City is reminding business owners that the deadline to renew is coming up. The business licence renewal deadline is Jan. 15, 2027, and a $25 late fee applies after that.",
      }),
    );
    assert.equal(text, "In Kelowna, the business licence renewal deadline is January 15, and a $25 late fee applies after that.");
  });

  it("invents nothing: every number in the line is in the source", () => {
    const src = story({
      title: "Council approves park",
      source: "Castanet",
      summary: "Kelowna council voted 7 to 2 on Monday to build the park on Lakeshore Road. Work starts in spring.",
    });
    const text = composeStoryText(src)!;
    const nums = text.match(/\d+/g) ?? [];
    for (const n of nums) assert.ok(`${src.title} ${src.summary}`.includes(n));
  });
});

describe("what is worth airing", () => {
  it("drops far-away city stories, grim items, raffles and past events from the wider and event slots", () => {
    assert.equal(isWorthAiring(story({ title: "Burnaby students walk out of school", source: "CBC British Columbia", scope: "provincial", summary: "Students at Burnaby North walked out." }), "wider", NOW), false);
    assert.equal(isWorthAiring(story({ title: "Build Canada Homes announces builders in Edmonton", source: "Government of Canada", scope: "national" }), "wider", NOW), false);
    assert.equal(isWorthAiring(story({ title: "B.C. car insurance rates frozen until March 2028", source: "CBC British Columbia", scope: "provincial", summary: "ICBC basic rates stay put." }), "wider", NOW), true);
    assert.equal(isWorthAiring(story({ title: "Rotary Christmas raffle opens", source: "Castanet" }), "local", NOW), false);
    assert.equal(isWorthAiring(story({ title: "Santa's Workshop at school", source: "Kelowna Capital News", summary: "Hundreds of people gathered." }), "events", NOW), false);
    assert.equal(isWorthAiring(story({ title: "Old news", source: "Castanet", publishedAt: NOW - 3 * 24 * 3600_000 }), "local", NOW), false);
  });

  it("recognizes the same story from two outlets", () => {
    assert.equal(
      sameTopic(
        "Helping B.C. drivers save on auto insurance costs Basic ICBC rates will remain unchanged through to 2028",
        "B.C. car insurance rates to be frozen until March 2028 ICBC enhanced care",
      ),
      true,
    );
    assert.equal(
      sameTopic("Peachland tourist hospitalized after crocodile attack at Cozumel resort Roland Marcotte", "B.C. man survives crocodile attack in Mexico Roland Marcotte of Peachland Cozumel"),
      true,
    );
    assert.equal(sameTopic("Kelowna council approves park", "Kelowna daycare staff shorted on pay"), false);
  });
});

describe("road reports", () => {
  const drive = (title: string, summary: string, place = "Highway 97C", age = 2 * 3600_000) =>
    story({ title, summary, source: "DriveBC", place, publishedAt: NOW - age });

  it("merges one highway into short sentences, drops mile offsets, and skips noise", () => {
    const reports = composeRoadReports(
      [
        drive("Dense fog between Trepanier Road and Pennask Summit on Highway 97C", "Dense fog between Trepanier Road and Pennask Summit (Pennask Summit)."),
        drive("Slippery sections between Pennask Summit and Loon Lake Road on Highway 97C", "Slippery sections between Pennask Summit and Loon Lake Road (Pennask Summit)."),
        drive("Slippery sections between Loon Lake Road (34 miles west of Pennask Summit) and Aspen Grove on Highway 97C", "Slippery sections."),
        drive("Fog patches between Highland Valley Copper Mine and the end of Highway 97C (Ashcroft)", "Fog patches."),
        drive("Electrical maintenance at Blair Street, In Merritt on Other Roads", "Electrical maintenance. Starting 10:00 AM PCT on Wednesday December 9, 2026. Right lane closed.", "Other Roads"),
        drive("Dense fog between Trepanier Road and Pennask Summit on Highway 97C", "stale", "Highway 97C", 30 * 3600_000),
      ],
      NOW,
    );
    assert.equal(reports.length, 1);
    const text = reports[0]!.text;
    assert.match(text, /^On Highway 97C, the Okanagan Connector, DriveBC has dense fog between Trepanier Road and Pennask Summit\./);
    assert.match(text, /Slippery sections between Pennask Summit and Aspen Grove\./);
    assert.doesNotMatch(text, /miles|Ashcroft|Merritt|Blair/);
    assert.equal(breakProblems(text).length, 0);
  });
});

describe("weather worth saying", () => {
  const base = {
    place: "Kelowna", tempC: 3, feelsC: 1, code: 3, summary: "overcast", windKmh: 8, precipMm: 0, todayMax: 4, todayMin: 0,
    precipProb: 10, sunrise: "", sunset: "", tomorrowSummary: "overcast", tomorrowMax: 4, tomorrowMin: 0, alerts: [],
  };
  it("stays quiet on an ordinary day and speaks up for snow, wind, a big swing or an alert", () => {
    assert.equal(notableWeather([base]).length, 0);
    assert.match(notableWeather([{ ...base, summary: "snow", precipMm: 1, tempC: -4 }])[0]!.text, /snowing in Kelowna, minus 4 degrees/);
    assert.match(notableWeather([{ ...base, windKmh: 55 }])[0]!.text, /55 kilometres an hour/);
    assert.match(notableWeather([{ ...base, tomorrowMax: -6 }])[0]!.text, /colder in Kelowna/);
    assert.match(notableWeather([{ ...base, place: "Big White", summary: "snow", precipMm: 0.8, tempC: -9 }])[0]!.text, /snowing at Big White, minus 9/);
    assert.match(notableWeather([{ ...base, alerts: [{ title: "Snowfall warning in effect for Kelowna", summary: "", url: "" }] }])[0]!.text, /Environment Canada has a snowfall warning/);
  });
});

describe("banned phrases and limits", () => {
  it("flags stock filler and over-long breaks", () => {
    for (const line of ["It's all good vibes tonight.", "Stay tuned for more.", "A cozy evening ahead.", "Whether you're driving or at home.", "Hey folks."]) {
      assert.equal(hasFluff(line), true, line);
    }
    assert.ok(breakProblems(`${"word ".repeat(80)}.`).includes("too long"));
    assert.ok(breakProblems("Made by Suno.").includes("credit"));
    assert.deepEqual(breakProblems("Highway 97C has dense fog. Slow down."), []);
  });
});

describe("fallback and naming", () => {
  const empty: ContentBrief = { fetchedAt: NOW, weather: null, forecasts: [], roads: [], news: [], events: [], sports: [], wider: [], newsStale: false, errors: ["down"] };
  it("falls back to a short station ID when every source fails, and still names the host every other break", () => {
    const named = pickUpdate({ brief: empty, aired: [], lastCategory: null, lastSongTitle: "Ice Wine Harvest", phraseIndex: 0, now: new Date(NOW), timeZone: "America/Vancouver", hostName: HOST_NAME, mentionHost: true });
    assert.equal(named.category, "backsell");
    assert.ok(named.script.split(/\s+/).length <= 25);
    assert.equal(mentionsHost(named.script, HOST_NAME), true);
    const plain = pickUpdate({ brief: empty, aired: [], lastCategory: null, lastSongTitle: null, phraseIndex: 1, now: new Date(NOW), timeZone: "America/Vancouver", hostName: HOST_NAME, mentionHost: false });
    assert.equal(mentionsHost(plain.script, HOST_NAME), false);
    assert.match(plain.script, /Okanagan Radio/);
  });

  it("does not air a story twice, or the same story reworded by another outlet", () => {
    const brief: ContentBrief = {
      ...empty,
      news: [
        story({ title: "Peachland tourist hospitalized after crocodile attack at Cozumel resort", source: "Castanet", summary: "A 69-year-old tourist from Peachland remains hospitalized after a crocodile attacked him at Cozumel. Roland Marcotte is waiting for surgery." }),
        story({ title: "B.C. man survives crocodile attack in Mexico", source: "CBC News", summary: "Roland Marcotte, 69, of Peachland, survived a crocodile attack at Cozumel in early December." }),
      ],
    };
    let items: ReturnType<typeof markAired> = [];
    const scripts: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const pick = pickUpdate({ brief, aired: items, lastCategory: null, lastSongTitle: null, phraseIndex: i, now: new Date(NOW), timeZone: "America/Vancouver", hostName: HOST_NAME });
      scripts.push(pick.script);
      for (const m of pick.aired) items = markAired(items, m, NOW);
    }
    assert.match(scripts[0]!, /crocodile/);
    assert.doesNotMatch(scripts[1]!, /crocodile/);
    assert.doesNotMatch(scripts[2]!, /crocodile/);
  });
});
