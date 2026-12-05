import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContentBrief } from "./types";
import {
  tempPhrase,
  writeFallbackIntro,
  writeIdScript,
  writeBanterScript,
  writeLibraryIntro,
  writeNewsScript,
  writeWeatherScript,
} from "./script";

const brief: ContentBrief = {
  fetchedAt: Date.parse("2026-12-05T03:00:00Z"),
  newsStale: false,
  errors: [],
  news: [
    {
      title: "Council approves the new park",
      url: "https://example.com/park",
      source: "Castanet",
      place: "Kelowna",
      publishedAt: Date.parse("2026-12-05T01:00:00Z"),
    },
  ],
  events: [],
  sports: [],
  weather: {
    tempC: -3.2,
    feelsC: -6,
    code: 73,
    summary: "snow",
    windKmh: 12,
    precipMm: 0.2,
    todayMax: 1,
    todayMin: -5,
    precipProb: 40,
    sunrise: "2026-12-05T07:41",
    sunset: "2026-12-05T16:05",
    tomorrowSummary: "partly cloudy",
    tomorrowMax: 2,
    tomorrowMin: -4,
  },
};

const ctx = {
  stationName: "Okanagan AI Radio",
  hostName: "Riley",
  city: "Kelowna",
  region: "the Okanagan",
  now: new Date("2026-12-05T03:00:00Z"),
  timeZone: "America/Vancouver",
  brief,
};

describe("scripts", () => {
  it("says good evening in Kelowna", () => {
    assert.match(writeIdScript(ctx), /Good evening/);
    assert.match(writeIdScript(ctx), /Okanagan AI Radio/);
  });

  it("speaks the weather we actually have", () => {
    assert.equal(tempPhrase(-3.2), "minus 3 degrees");
    const script = writeWeatherScript(ctx);
    assert.match(script, /minus 3 degrees/);
    assert.match(script, /snow/);
    assert.doesNotMatch(script, /sunny/);
  });

  it("reads the headline and does not invent another", () => {
    const script = writeNewsScript(ctx);
    assert.match(script, /Council approves the new park/);
    assert.doesNotMatch(script, /Rockets won/);
  });

  it("names the source and why a news item matters", () => {
    const script = writeNewsScript(ctx);
    assert.match(script, /Council approves the new park/);
    assert.match(script, /Castanet/);
    assert.doesNotMatch(script, /Rockets won/);
  });

  it("keeps December banter off summer lake filler", () => {
    const script = writeBanterScript({ ...ctx, banterTheme: "season" });
    assert.match(script, /December|winter|Big White|Silver Star/i);
    assert.doesNotMatch(script, /long evenings in the valley/i);
    assert.doesNotMatch(script, /the lake is never far/i);
  });

  it("introduces an uploaded song from its metadata, without adding summer filler", () => {

    const script = writeLibraryIntro({
      title: "Lake Light",
      artist: "Jeff Lynch",
      credit: "Made with Suno",
      description: "A slow one about Knox Mountain after dark.",
    });
    assert.match(script, /Lake Light/);
    assert.match(script, /Jeff Lynch/);
    assert.match(script, /Knox Mountain/);
    assert.match(script, /Made with Suno/);
    assert.doesNotMatch(script, /royalty-free/);
  });

  it("labels fallback music as royalty-free", () => {
    const script = writeFallbackIntro({ title: "Local Forecast", artist: "Kevin MacLeod" });
    assert.match(script, /royalty-free/);
    assert.match(script, /Kevin MacLeod/);
    assert.doesNotMatch(script, /Suno/);
  });
});
