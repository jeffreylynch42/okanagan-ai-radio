import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ContentBrief } from "./types";
import { HOST_NAME } from "./config";
import {
  firstSentence,
  hostCreditPhrases,
  mentionsHost,
  shouldMentionHost,
  stationOpen,
  tempPhrase,
  writeFallbackIntro,
  writeIdScript,
  writeBanterScript,
  writeLibraryIntro,
  writeNewsScript,
  writeWeatherScript,
  writeRequestScript,
  writeRequestReadout,
  hasFluff,
  normalizeRequestText,
} from "./script";

const brief: ContentBrief = {
  fetchedAt: Date.parse("2026-12-05T03:00:00Z"),
  newsStale: false,
  errors: [],
  forecasts: [],
  roads: [],
  wider: [],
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
  hostName: HOST_NAME,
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
    assert.match(script, /You're locked in to Okanagan Radio/);
    assert.match(script, /Right now in Kelowna/);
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

  it("turns an unsourced banter slot into a short station ID, not filler", () => {
    const script = writeBanterScript({ ...ctx, banterTheme: "season" });
    assert.match(script, /Okanagan Radio/);
    assert.ok(script.split(/\s+/).length <= 20);
    assert.doesNotMatch(script, /long evenings|the lake is never far|holiday plans|days are short/i);
  });

  it("introduces an uploaded song by title only, never reading the description or a credit", () => {
    const script = writeLibraryIntro({
      title: "Lake Light",
      description: "A slow one about Knox Mountain after dark. Original song made with Suno by Jeff Lynch.",
    });
    assert.match(script, /Lake Light/);
    assert.ok(script.split(/\s+/).length <= 8);
    assert.doesNotMatch(script, /Knox Mountain|Jeff Lynch|Suno|made with|original song|laid-back|cozy/i);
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
    assert.equal(hasFluff("I checked the local sources I have, and I don't have a confirmed brief, so I won't guess."), true);
    assert.equal(hasFluff("I don't have a weather reading, so I won't guess."), true);
  });
});

describe("request copy", () => {
  it("normalizes a clearly mistyped 97C request and airs a weather fact, not a hedge", () => {
    assert.equal(
      normalizeRequestText("Weather on hwy 96c from west kelowna to Merritt"),
      "Weather on Highway 97C, the Okanagan Connector from West Kelowna to Merritt",
    );
    const script = writeRequestScript({
      ...ctx,
      request: { name: "Ryan", text: "Weather on hwy 96c from west kelowna to Merritt", notes: [] },
    });
    assert.match(script ?? "", /Highway 97C/);
    assert.match(script ?? "", /snow|minus 3/i);
    assert.doesNotMatch(script ?? "", /confirmed brief|won't guess|checked the local sources/i);
  });

  it("does not invent a highway number when the typo is ambiguous, and skips a request with no fact", () => {
    assert.equal(normalizeRequestText("what about hwy 96c"), "What about the highway");
    const script = writeRequestScript({
      ...ctx,
      brief: { ...brief, weather: null },
      request: { name: "Ryan", text: "Tell me a secret about the mayor", notes: [] },
    });
    assert.equal(script, null);
  });

  it("airs one confirmed note without a source-check hedge", () => {
    const script = writeRequestScript({
      ...ctx,
      request: {
        name: "Ryan",
        text: "the Westside Road closure",
        notes: [{ source: "DriveBC", text: "Westside Road is closed at Gellatly for a slide." }],
      },
    });
    assert.match(script ?? "", /Westside Road is closed at Gellatly/);
    assert.match(script ?? "", /DriveBC/);
    assert.doesNotMatch(script ?? "", /I checked|I won't guess|confirmed brief/i);
  });
});

describe("request readout", () => {
  it("reads a listener message on air when there is no confirmed fact, instead of dropping it", () => {
    const base = {
      ...ctx,
      brief: { ...brief, weather: null },
      request: { name: "Dave", text: "shout out to my buddy Sam, hope you are having a good day", notes: [] },
    };
    assert.equal(writeRequestScript(base), null);
    const script = writeRequestReadout(base);
    assert.match(script ?? "", /A message from Dave/);
    assert.match(script ?? "", /shout out to my buddy Sam, hope you are having a good day\./i);
    assert.doesNotMatch(script ?? "", /won't guess|checked|don't have/i);
  });

  it("reads an unnamed listener message and keeps its own ending punctuation", () => {
    const script = writeRequestReadout({
      ...ctx,
      request: { name: "A listener", text: "hey guys play something fun tonight!", notes: [] },
    });
    assert.match(script ?? "", /A message from A listener: Hey guys play something fun tonight!$/);
  });
});

describe("firstSentence", () => {
  it("does not split on initials or month abbreviations", () => {
    assert.equal(
      firstSentence("Helping B.C. drivers save on auto insurance costs"),
      "Helping B.C. drivers save on auto insurance costs.",
    );
    assert.equal(
      firstSentence("Kelowna's business licence renewal deadline is Jan. 15."),
      "Kelowna's business licence renewal deadline is Jan. 15.",
    );
  });
});

describe("host credits", () => {
  it("uses the DJ name on the first break and then about every other one", () => {
    assert.equal(HOST_NAME, "Lakeshore Luke");
    assert.equal(shouldMentionHost(false), true);
    assert.equal(shouldMentionHost(true), false);

    const unnamed = writeIdScript(ctx);
    assert.match(unnamed, /Okanagan Radio/);
    assert.equal(mentionsHost(unnamed, HOST_NAME), false);

    const named = writeIdScript({ ...ctx, mentionHost: true, hostPhraseIndex: 0 });
    assert.match(named, /Lakeshore Luke here on Okanagan Radio/);
    assert.equal(mentionsHost(named, HOST_NAME), true);
    assert.doesNotMatch(named, /I'm Lakeshore Luke\. I'm Lakeshore Luke/);
  });

  it("rotates host credits so the same line does not play every time", () => {
    const phrases = hostCreditPhrases(HOST_NAME);
    assert.ok(phrases.includes("Lakeshore Luke here on Okanagan Radio."));
    const opens = [0, 1, 2].map((hostPhraseIndex) => stationOpen({ hostName: HOST_NAME, mentionHost: true, hostPhraseIndex }));
    assert.equal(new Set(opens).size, 3);
    assert.ok(opens.every((line) => mentionsHost(line, HOST_NAME)));
    assert.ok(opens.every((line) => /^(Lakeshore Luke|You're locked in|This is Lakeshore Luke)/.test(line)));
    assert.equal(stationOpen({ hostName: HOST_NAME }), "You're locked in to Okanagan Radio.");
  });

  it("puts the DJ name in song intros, starting with a full sentence, about every other break", () => {
    const track = { title: "Hands on the Roof", description: "A working day on a Kelowna rooftop." };
    const unnamed = writeLibraryIntro(track);
    assert.equal(mentionsHost(unnamed, HOST_NAME), false);
    assert.match(unnamed, /Hands on the Roof/);

    const lines = [0, 1, 2, 3].map((i) => writeLibraryIntro(track, { hostName: HOST_NAME, mentionHost: true, hostPhraseIndex: i }));
    assert.equal(new Set(lines).size, 4);
    for (const line of lines) {
      assert.match(line, /Hands on the Roof/);
      assert.doesNotMatch(line, /^Hands on the Roof/);
      assert.doesNotMatch(line, /rooftop/);
      assert.equal(mentionsHost(line, HOST_NAME), true);
      assert.ok(line.split(/\s+/).length <= 14);
    }
    const plain = [0, 1, 2, 3, 4, 5].map((i) => writeLibraryIntro(track, { hostName: HOST_NAME, mentionHost: false, hostPhraseIndex: i }));
    assert.equal(new Set(plain).size, 6);

    let lastMentioned = false;
    const heard: boolean[] = [];
    for (let i = 0; i < 4; i += 1) {
      const mentionHost = shouldMentionHost(lastMentioned);
      const script = writeLibraryIntro(track, { hostName: HOST_NAME, mentionHost, hostPhraseIndex: i });
      const named = mentionsHost(script, HOST_NAME);
      heard.push(named);
      lastMentioned = named;
    }
    assert.deepEqual(heard, [true, false, true, false]);
    assert.equal(heard[0] || heard[1], true);

    assert.equal(mentionsHost(writeWeatherScript(ctx), HOST_NAME), false);
    const weather = writeWeatherScript({ ...ctx, mentionHost: true, hostPhraseIndex: 0 });
    assert.match(weather, /Lakeshore Luke here on Okanagan Radio/);
  });
});

