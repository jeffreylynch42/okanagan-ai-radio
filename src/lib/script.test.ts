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
  hasFluff,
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
    assert.match(writeIdScript(ctx), /Okanagan Radio/);
    assert.match(writeIdScript(ctx), /evening|night/);
    assert.doesNotMatch(writeIdScript(ctx), /friends-only internet station/);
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

  it("names the source and does not moralize the news", () => {
    const script = writeNewsScript(ctx);
    assert.match(script, /Council approves the new park/);
    assert.match(script, /Castanet/);
    assert.doesNotMatch(script, /Rockets won/);
    assert.doesNotMatch(script, /matters if you're|daily life here|here's what can actually/i);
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
      description: "A slow one about Knox Mountain after dark. Original song made with Suno by Jeff Lynch.",
    });
    assert.match(script, /Lake Light/);
    assert.match(script, /Okanagan Radio/);
    assert.match(script, /Knox Mountain/);
    assert.doesNotMatch(script, /Jeff Lynch|Suno|made with|original song/i);
    assert.doesNotMatch(script, /royalty-free/);
  });

  it("labels fallback music as royalty-free", () => {
    const script = writeFallbackIntro({ title: "Local Forecast", artist: "Kevin MacLeod" });
    assert.match(script, /royalty-free/);
    assert.match(script, /Kevin MacLeod/);
    assert.doesNotMatch(script, /Suno/);
  });
});

describe("fluff filter", () => {
  it("rejects stock AI phrases and allows a tight news line", () => {
    assert.equal(hasFluff("Folks, let's dive in to today's headlines."), true);
    assert.equal(hasFluff("It's important to note the highway is closed."), true);
    assert.equal(hasFluff("Stay tuned for more after this song."), true);
    assert.equal(
      hasFluff("Council approved the new park. That's from Castanet."),
      false,
    );
  });
});
