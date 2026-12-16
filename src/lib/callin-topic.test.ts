import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { classifyRegion, quirkScore, storyUsed, topicParts, usedMark } from "./quirky";
import { buildTopicTurns, parseTopicReply, topicProblems, CALLIN_INVITES } from "./callin-topic";
import { topicDue, TOPIC_MAX_GAP_MS, TOPIC_MIN_GAP_MS } from "./callin-topic-state";
import type { Turn } from "./banter";

const halloween = {
  title: "Kelowna woman brings Halloween spirit to Christmas in pursuit of international title",
  summary:
    "A Kelowna woman is turning to Christmas carols and a Jack Skellington costume in a bid to win an international Halloween competition and raise money for seriously ill children.",
  url: "https://example.com/halloween",
  source: "Castanet",
  place: "Kelowna",
  publishedAt: Date.now(),
  scope: "local" as const,
};
const chicken = {
  title: "B.C. library crafts chicken's leg brace with 3D printer",
  summary: "The Cranbrook library says the chicken is recovering and that the leg brace it made for her using its 3D printer fits her perfectly.",
  url: "https://example.com/chicken",
  source: "Global News",
  place: "",
  publishedAt: Date.now(),
  scope: "provincial" as const,
};

describe("quirky story selection", () => {
  it("accepts real stories with a funny premise", () => {
    // Worthy charity story: skipped since Jeff asked for odd, edgy stories (Dec 15 9 PM).
    assert.equal(quirkScore(halloween), 0);
    assert.ok(quirkScore({ ...halloween, summary: "A Kelowna woman is turning to Christmas carols and a Jack Skellington costume." }) > 0);
    assert.ok(quirkScore(chicken) > 0);
    assert.ok(quirkScore({ title: "Bear caught raiding bakery in Vernon", summary: "Staff found the bear eating doughnuts." }) > 0);
    assert.ok(quirkScore({ title: "Goose holds up traffic on Penticton street", summary: "" }) > 0);
  });

  it("skips worthy charity stories and boosts odd, chaotic ones", () => {
    assert.equal(quirkScore({ title: "Kelowna students hold bake sale to raise money for charity", summary: "They dressed as chickens." }), 0);
    const calm = quirkScore({ title: "Deer wanders through Vernon park", summary: "" });
    const chaos = quirkScore({ title: "Deer causes chaos after wandering into Vernon store", summary: "" });
    assert.ok(chaos > calm);
  });

  it("rejects serious, harmful, crime and political stories", () => {
    assert.equal(quirkScore({ title: "Bear shot by conservation officers after attacking dog in Kelowna", summary: "" }), 0);
    assert.equal(quirkScore({ title: "Kelowna RCMP commander replaced following public dispute with city", summary: "" }), 0);
    assert.equal(quirkScore({ title: "Kelowna council approves budget", summary: "" }), 0);
    assert.equal(quirkScore({ title: "Two hurt in crash on Highway 97", summary: "" }), 0);
    assert.equal(quirkScore({ title: "Premier announces new housing plan", summary: "" }), 0);
  });

  it("prefers the Okanagan, then B.C., then Canada, and skips stories from elsewhere", () => {
    assert.equal(classifyRegion(halloween), "okanagan");
    assert.equal(classifyRegion(chicken), "bc");
    assert.equal(classifyRegion({ title: "P.E.I. grandmother keeps snowball", summary: "A Canadian oddity.", scope: "national" }), "canada");
    assert.equal(classifyRegion({ title: "Florida man wrestles alligator", summary: "In Miami.", scope: "national" }), null);
  });

  it("reads the story from the outlet's words, with where and the credit", () => {
    const parts = topicParts(halloween)!;
    assert.ok(parts);
    assert.match(parts.read, /Kelowna/);
    assert.match(parts.read, /Jack Skellington/);
    assert.match(parts.read, /That's according to Castanet\.$/);
    const c = topicParts(chicken)!;
    assert.match(c.read, /Cranbrook/);
    assert.match(c.read, /3D printer/);
  });

  it("does not reuse a story", () => {
    const used = [usedMark(halloween, Date.now())];
    assert.equal(storyUsed(halloween, used), true);
    assert.equal(storyUsed({ ...halloween, url: "https://other.example/x" }, used), true);
    assert.equal(storyUsed(chicken, used), false);
  });
});

describe("call-in topic timing", () => {
  const MIN = 60_000;
  it("airs no more than about once every 1.5 to 2 hours", () => {
    const last = 1_000_000_000_000;
    assert.equal(topicDue(null, last), true);
    assert.equal(topicDue(last, last + 89 * MIN, 0), false);
    assert.equal(topicDue(last, last + TOPIC_MIN_GAP_MS - 1, 0), false);
    assert.equal(topicDue(last, last + 100 * MIN, 0.2), true);
    assert.equal(topicDue(last, last + 100 * MIN, 0.9), false);
    assert.equal(topicDue(last, last + TOPIC_MAX_GAP_MS, 0.99), true);
  });
});

describe("call-in topic script", () => {
  const parts = topicParts(halloween)!;

  it("parses reactions and the question", () => {
    const parsed = parseTopicReply("LUKE: Christmas carols in a Jack Skellington costume is a bold mix of holidays.\nQUESTION: Is this a bold Halloween move or a Christmas crime?");
    assert.ok(parsed);
    assert.equal(parsed!.reactions.length, 1);
    assert.equal(parsed!.reactions[0]!.speaker, "host");
    assert.equal(parsed!.question, "Is this a bold Halloween move or a Christmas crime?");
    assert.equal(parseTopicReply("LUKE: No question here."), null);
  });

  it("puts the story first, then reactions, then the question and the call-in invitation", () => {
    const reactions: Turn[] = [{ speaker: "host", text: "Christmas carols in a Jack Skellington costume is a bold mix of holidays." }];
    const turns = buildTopicTurns(parts, reactions, "Is this a bold Halloween move or a Christmas crime?", "cohost", 0);
    assert.equal(turns[0]!.speaker, "cohost");
    assert.equal(turns[0]!.text, parts.read);
    const last = turns.at(-1)!;
    assert.match(last.text, /Halloween move or a Christmas crime\?/);
    assert.ok(last.text.includes(CALLIN_INVITES[0]!));
    assert.match(last.text, /Call the station button/);
  });

  it("accepts grounded funny lines and a fun question", () => {
    const reactions: Turn[] = [{ speaker: "host", text: "Christmas carols in a Jack Skellington costume is a bold mix of holidays." }];
    assert.deepEqual(topicProblems(reactions, "Is this a bold Halloween move or a Christmas crime?", parts), []);
  });

  it("rejects invented details, corny lines, mean lines and missing questions", () => {
    assert.ok(topicProblems([{ speaker: "host", text: "She practised for 47 days in a Batman costume." }], "What's your oddest costume?", parts).some((p) => /new/.test(p)));
    assert.ok(topicProblems([{ speaker: "host", text: "Talk about a spooky Christmas, pun intended." }], "What's your oddest costume?", parts).includes("corny"));
    assert.ok(topicProblems([{ speaker: "host", text: "Only a weirdo would wear that." }], "Is this bold or a crime?", parts).includes("mean or swearing"));
    assert.ok(topicProblems([{ speaker: "host", text: "That is a bold mix of holidays." }], "Tell us your costume?", parts).includes("question does not pick a side"));
    assert.ok(topicProblems([], "What's your oddest costume?", parts).includes("no reaction"));
  });

  it("allows cheeky questions and rhetorical jabs, but not swearing or politics", () => {
    const q = "Is this a bold Halloween move or a Christmas crime?";
    assert.deepEqual(topicProblems([{ speaker: "host", text: "Seriously, Jamie? Christmas carols in a Jack Skellington costume?" }, { speaker: "cohost", text: "Hey, I'd wear it. You'd be too scared, Luke." }], q, parts), []);
    assert.ok(topicProblems([{ speaker: "host", text: "That's some crap timing." }], q, parts).includes("mean or swearing"));
    assert.ok(topicProblems([{ speaker: "host", text: "A bold mix of holidays." }], "Is this bold or should the premier ban it?", parts).some((p) => p === "off limits" || /^new/.test(p)));
  });

  it("invites listeners through the Call the station button on the website", () => {
    for (const invite of CALLIN_INVITES) {
      assert.match(invite, /Call the station button/);
      assert.match(invite, /okanaganradio\.com/);
    }
  });
});
