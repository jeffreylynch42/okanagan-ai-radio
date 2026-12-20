import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  CALLIN_REACTION_MAX_TURNS,
  CALLIN_REACTION_MIN_TURNS,
  callerSnippet,
  callinReactionProblems,
  callinReactionSystemPrompt,
  fallbackCallinReaction,
  parseBanter,
  writeCallinReaction,
  type CallinReactionInput,
} from "./banter";

// Jeff, Dec 19 2026: when people call in, Whiskey Neeks and J Rock should talk about who called
// and what they talked about, with real dialogue, not a bare "thanks for calling in".

const HOSTS = { hostName: "Whiskey Neeks", cohostName: "J Rock" };

const dana: CallinReactionInput = {
  transcript: "Hey guys, it's Dana from Vernon. I just wanted to say the Saturday market song is my favourite, I play it every weekend.",
  callerName: "Dana",
  clock: "It's 8:15 PM",
  opener: "cohost",
  ...HOSTS,
};

function speakers(turns: { speaker: string }[]) {
  return new Set(turns.map((t) => t.speaker));
}

describe("call-in commentary: prompt and limits", () => {
  it("asks for 3 or 4 lines of real two-host conversation about who called and what they said", () => {
    const prompt = callinReactionSystemPrompt("Whiskey Neeks", "J Rock");
    assert.match(prompt, /3 or 4 lines/);
    assert.match(prompt, /who called/);
    assert.match(prompt, /what they talked about/);
    assert.equal(CALLIN_REACTION_MIN_TURNS, 3);
    assert.equal(CALLIN_REACTION_MAX_TURNS, 4);
  });

  it("accepts a 3-4 line exchange between Whiskey Neeks and J Rock about the caller", () => {
    const turns = parseBanter(
      "J ROCK: Dana from Vernon called in, and the Saturday market song is her favourite.\nWHISKEY NEEKS: Every weekend, she says. That's a loyal listener right there.\nJ ROCK: Love it, Dana. Thanks for calling in from Vernon. Back to the music.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    assert.equal(turns.length, 3);
    assert.deepEqual(callinReactionProblems(turns, dana), []);
  });

  it("no longer throws away lively reactions for a third exclamation mark or a capitalised caller word", () => {
    const turns = parseBanter(
      "J ROCK: Dana from Vernon called in! The Saturday market song is her favourite!\nWHISKEY NEEKS: Every weekend! That's dedication.\nJ ROCK: Thanks, Dana. Back to the music.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    const problems = callinReactionProblems(turns, dana);
    assert.ok(!problems.includes("hype"), problems.join(", "));
    const rocks: CallinReactionInput = { ...dana, transcript: "Hi, it's Mike. This station rocks, keep the country coming." , callerName: "Mike" };
    const t2 = parseBanter(
      "J ROCK: Mike called in to say this station Rocks.\nWHISKEY NEEKS: Well, Mike, we'll keep the country coming.\nJ ROCK: Thanks for calling, Mike. Back to the music.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    const p2 = callinReactionProblems(t2, rocks);
    assert.ok(!p2.some((p) => p.startsWith("new name")), p2.join(", "));
  });

  it("still rejects a generic thank-you that ignores the caller", () => {
    const turns = parseBanter(
      "J ROCK: Thanks for calling in.\nWHISKEY NEEKS: We appreciate it.\nJ ROCK: Back to the music.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    assert.ok(callinReactionProblems(turns, dana).includes("not about the call"));
  });
});

describe("call-in commentary: written-in-code fallback", () => {
  it("has both hosts talk about who called and what they said", () => {
    const turns = fallbackCallinReaction({ transcript: dana.transcript, callerName: "Dana", seed: "abc" });
    assert.ok(turns.length >= 3 && turns.length <= 4);
    assert.equal(speakers(turns).size, 2, "both Whiskey Neeks and J Rock speak");
    const all = turns.map((t) => t.text).join(" ");
    assert.match(all, /Dana/);
    assert.match(all, /Saturday market/i);
    assert.doesNotMatch(all, /suno|\bAI\b/i);
    assert.doesNotMatch(all, /\.\./);
  });

  it("still names the caller when there is no transcript", () => {
    const turns = fallbackCallinReaction({ transcript: "", callerName: "Mike" });
    assert.equal(speakers(turns).size, 2);
    assert.ok(turns.length >= 3);
    assert.match(turns.map((t) => t.text).join(" "), /Mike/);
  });

  it("does not quote a caller who gave out private details", () => {
    assert.equal(callerSnippet("Call me at 250 555 1234 please"), "");
    const turns = fallbackCallinReaction({ transcript: "Call me at 250 555 1234 please", callerName: "Sam" });
    assert.doesNotMatch(turns.map((t) => t.text).join(" "), /555/);
  });

  it("keeps the quote short", () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    assert.ok(callerSnippet(long).split(" ").length <= 16);
  });
});

describe("call-in commentary: writer retry", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  it("tells the second try why the first was rejected", async () => {
    process.env.LLM_API_KEY = "test";
    const users: string[] = [];
    const fake = (async (_url: string, init: { body: string }) => {
      const body = JSON.parse(init.body) as { messages: { role: string; content: string }[] };
      users.push(body.messages.find((m) => m.role === "user")!.content);
      const text =
        users.length === 1
          ? "J ROCK: Thanks for calling in.\nWHISKEY NEEKS: We appreciate it."
          : "J ROCK: Dana from Vernon called in, and the Saturday market song is her favourite.\nWHISKEY NEEKS: Every weekend, she says. That's a loyal listener.\nJ ROCK: Love it, Dana. Back to the music.";
      return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await writeCallinReaction(dana, fake);
    assert.equal(users.length, 2);
    assert.match(users[1]!, /YOUR LAST TRY WAS REJECTED/);
    assert.ok(result.ok);
    if (result.ok) {
      assert.equal(speakers(result.turns).size, 2);
      assert.match(result.turns.map((t) => t.text).join(" "), /Dana/);
    }
  });
});
