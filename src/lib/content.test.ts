import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { driveBcStories, isUsefulEvent, policyRateStory, selectNews, weatherAlerts } from "./content";

describe("driveBcStories", () => {
  it("keeps Okanagan corridor updates and drops other districts", () => {
    const now = Date.parse("2026-12-05T15:00:00Z");
    const stories = driveBcStories(
      [
        {
          url: "https://api.open511.gov.bc.ca/events/drivebc.ca/a",
          headline: "ROAD_CONDITION",
          description: "Slippery sections between Mission Creek Bridge and Highway 97 (Kelowna).",
          event_type: "ROAD_CONDITION",
          updated: "2026-12-05T06:56:45-07:00",
          roads: [{ name: "Highway 33" }],
        },
        {
          url: "https://api.open511.gov.bc.ca/events/drivebc.ca/b",
          headline: "CONSTRUCTION",
          description: "Rest area closed at Highway 1, Redgrave Rest Area.",
          event_type: "CONSTRUCTION",
          updated: "2026-12-05T06:00:00-07:00",
          roads: [{ name: "Highway 1" }],
        },
      ],
      now,
    );
    assert.equal(stories.length, 1);
    assert.match(stories[0]?.title ?? "", /Slippery sections.*Highway 33|Highway 33/);
    assert.equal(/ROAD CONDITION/i.test(stories[0]?.title ?? ""), false);
    assert.equal(stories[0]?.source, "DriveBC");
  });
});

describe("policyRateStory", () => {
  it("reports a recent rate change and ignores an unchanged rate", () => {
    const now = Date.parse("2026-12-05T00:00:00Z");
    const changed = policyRateStory(
      {
        observations: [
          { d: "2026-10-27", V39079: { v: "2.25" } },
          { d: "2026-10-28", V39079: { v: "2.50" } },
          { d: "2026-12-03", V39079: { v: "2.50" } },
        ],
      },
      now,
    );
    assert.ok(changed);
    assert.match(changed?.title ?? "", /2\.50 percent/);
    assert.match(changed?.title ?? "", /2\.25 percent/);
    assert.match(changed?.title ?? "", /2026-10-28/);

    const stale = policyRateStory(
      {
        observations: [
          { d: "2026-10-27", V39079: { v: "2.25" } },
          { d: "2026-10-28", V39079: { v: "2.50" } },
        ],
      },
      Date.parse("2027-01-20T00:00:00Z"),
    );
    assert.equal(stale, null);
  });
});

describe("weatherAlerts", () => {
  it("drops the no-alert placeholder", () => {
    assert.deepEqual(
      weatherAlerts([{ title: "No alerts in effect, Central Okanagan - including Kelowna", url: "https://example", publishedAt: 1, summary: "No alerts in effect." }]),
      [],
    );
  });
});

describe("selectNews", () => {
  it("keeps a mix of useful local, provincial, and national items", () => {
    const now = Date.parse("2026-12-05T12:00:00Z");
    const selected = selectNews(
      [
        {
          title: "Slippery sections on Highway 33",
          url: "https://example/road",
          source: "DriveBC",
          place: "Highway 33",
          publishedAt: now,
          scope: "local",
          tier: "roads",
        },
        {
          title: "Wine column: The etiquette of giving wine as a hostess gift",
          url: "https://example/wine",
          source: "Kelowna Now",
          place: "Kelowna",
          publishedAt: now,
          scope: "local",
          tier: "filtered",
        },
        {
          title: "BC Hydro applying to raise residential rates",
          url: "https://example/hydro",
          source: "CBC British Columbia",
          place: "B.C.",
          publishedAt: now,
          scope: "provincial",
          tier: "provincial",
        },
        {
          title: "Bank of Canada raises the policy rate by 25 basis points",
          url: "https://example/boc",
          source: "Bank of Canada",
          place: "Canada",
          publishedAt: now,
          scope: "national",
          tier: "official",
        },
      ],
      now,
    );
    assert.ok(selected.roads.some((story) => story.source === "DriveBC"));
    assert.ok(selected.wider.some((story) => story.source === "CBC British Columbia"));
    assert.ok(selected.wider.some((story) => story.source === "Bank of Canada"));
    assert.equal(selected.news.some((story) => /wine column/i.test(story.title)), false);
    assert.equal(selected.wider.some((story) => /wine column/i.test(story.title)), false);
  });
});

describe("isUsefulEvent", () => {
  it("keeps practical community events", () => {
    assert.equal(isUsefulEvent("Road closures and parking restrictions this weekend for Parade with a Purpose"), true);
    assert.equal(isUsefulEvent("Wine column: The etiquette of giving wine as a hostess gift"), false);
    assert.equal(isUsefulEvent("Most benchmark housing prices in Okanagan, Kamloops and Kootenays drop", "The housing market cooled off."), false);
  });
});
