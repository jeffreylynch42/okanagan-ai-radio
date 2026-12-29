import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  REQUEST_REACTION_MAX_TURNS,
  REQUEST_REACTION_MIN_TURNS,
  fallbackRequestReaction,
  parseBanter,
  requestReactionProblems,
  requestReactionSystemPrompt,
  writeRequestReaction,
  type RequestReactionInput,
} from "./banter";
import { SPLICE_GUARD_MS, findSpliceIndex, pickNextSubmission, spliceSubmissions } from "./station";
import type { CallinEntry } from "./callin-model";

const HOSTS = { hostName: "Whiskey Neeks", cohostName: "J Rock" };

function fakeCallin(id: string, createdAt: number, approvedAt = createdAt): CallinEntry {
  return {
    id,
    name: "Niko",
    status: "approved",
    createdAt,
    approvedAt,
    durationMs: 10_000,
    bytes: 20_000,
    visitor: "v1",
    ip: "ip1",
    transcript: "Hey guys!",
  };
}

function fakeRequest(id: string, createdAt: number) {
  return {
    id,
    name: "Dave",
    text: "Tell my wife I am taking the scenic route past the brewery.",
    visitorId: "v2",
    createdAt,
    status: "queued" as const,
  };
}

describe("listener submission priority: FIFO across requests and call-ins", () => {
  it("picks whichever submission arrived first", () => {
    const reqEarly = fakeRequest("r1", 1_000);
    const callLate = fakeCallin("c1", 2_000);
    assert.equal(pickNextSubmission(reqEarly, callLate)?.kind, "request");

    const callEarly = fakeCallin("c2", 500);
    const reqLate = fakeRequest("r2", 1_500);
    assert.equal(pickNextSubmission(reqLate, callEarly)?.kind, "callin");
  });

  it("handles single-source or empty queues", () => {
    assert.equal(pickNextSubmission(fakeRequest("r1", 1_000), null)?.kind, "request");
    assert.equal(pickNextSubmission(null, fakeCallin("c1", 1_000))?.kind, "callin");
    assert.equal(pickNextSubmission(null, null), null);
  });
});

describe("listener submission priority: safe splicing ahead of pre-booked songs", () => {
  const now = 1_000_000;

  it("splices a submission right after the current song when the pre-booked next song is safely past the stream read head", () => {
    const segments = [
      { id: "song1", topic: "song", startTime: now - 120_000, durationMs: 160_000 }, // ends at now + 40s
      { id: "song2", topic: "song", startTime: now + 40_000, durationMs: 180_000 },  // starts at now + 40s (> 24s guard)
    ];
    const req = [{ id: "req1", topic: "request", startTime: 0, durationMs: 18_000 }];
    const result = spliceSubmissions(segments, req, now, SPLICE_GUARD_MS);

    assert.equal(result.spliced, true);
    assert.deepEqual(result.segments.map((s) => s.id), ["song1", "req1", "song2"]);
    // Zero gap, zero overlap: song1 -> req1 -> song2
    assert.equal(result.segments[0]!.startTime, now - 120_000);
    assert.equal(result.segments[1]!.startTime, now + 40_000);
    assert.equal(result.segments[2]!.startTime, now + 58_000);
  });

  it("keeps back-to-back submissions in exact FIFO order ahead of the pre-booked song", () => {
    const segments = [
      { id: "song1", topic: "song", startTime: now - 100_000, durationMs: 140_000 }, // ends at now + 40s
      { id: "song2", topic: "song", startTime: now + 40_000, durationMs: 180_000 },
    ];
    const first = spliceSubmissions(
      segments,
      [{ id: "req1", topic: "request", startTime: 0, durationMs: 15_000 }],
      now,
    );
    const second = spliceSubmissions(
      first.segments,
      [
        { id: "c-intro", topic: "callin", startTime: 0, durationMs: 4_000 },
        { id: "c-msg", topic: "callin", startTime: 0, durationMs: 10_000 },
        { id: "c-react", topic: "callin", startTime: 0, durationMs: 16_000 },
      ],
      now + 2_000,
    );

    assert.equal(second.spliced, true);
    assert.deepEqual(second.segments.map((s) => s.id), ["song1", "req1", "c-intro", "c-msg", "c-react", "song2"]);
    // Verify contiguous timeline with no gaps or overlaps
    for (let i = 1; i < second.segments.length; i += 1) {
      const prev = second.segments[i - 1]!;
      const cur = second.segments[i]!;
      assert.equal(cur.startTime, prev.startTime + prev.durationMs);
    }
  });

  it("does not splice ahead of a song already inside the stream read guard; appends right after it", () => {
    const segments = [
      { id: "song1", topic: "song", startTime: now - 145_000, durationMs: 160_000 }, // ends at now + 15s
      { id: "song2", topic: "song", startTime: now + 15_000, durationMs: 180_000 },  // within 24s guard!
    ];
    assert.equal(findSpliceIndex(segments, now, SPLICE_GUARD_MS), -1);
    const result = spliceSubmissions(
      segments,
      [{ id: "req1", topic: "request", startTime: 0, durationMs: 18_000 }],
      now,
      SPLICE_GUARD_MS,
    );
    assert.equal(result.spliced, false);
    assert.deepEqual(result.segments.map((s) => s.id), ["song1", "song2", "req1"]);
    assert.equal(result.segments[1]!.startTime, now + 15_000);
    assert.equal(result.segments[2]!.startTime, now + 195_000);
  });
});

describe("typed request commentary: prompt, validator, retry, and fallback", () => {
  const breweryReq: RequestReactionInput = {
    requestText: "Tell my wife I'm not lost, I'm just taking the scenic route past the brewery.",
    listenerName: "Dave",
    draft: "A message from Dave: Tell my wife I'm not lost, I'm just taking the scenic route past the brewery.",
    hasFact: false,
    clock: "It's 5:20 PM",
    opener: "cohost",
    ...HOSTS,
  };

  it("builds a prompt that asks for 2 or 3 funny alternating lines without re-reading the draft", () => {
    const prompt = requestReactionSystemPrompt("Whiskey Neeks", "J Rock");
    assert.match(prompt, /2 or 3 lines/);
    assert.match(prompt, /two equal co-hosts/);
    assert.match(prompt, /Suno/i);
    assert.equal(REQUEST_REACTION_MIN_TURNS, 2);
    assert.equal(REQUEST_REACTION_MAX_TURNS, 3);
  });

  it("accepts a sharp, specific two-host reaction to a typed request", () => {
    const turns = parseBanter(
      "J ROCK: Dave, buddy, nobody buys the scenic route excuse when it goes right past the brewery.\nWHISKEY NEEKS: Right? He's walking in the door with a brand new story tonight. Good luck, Dave.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    assert.deepEqual(requestReactionProblems(turns, breweryReq), []);
  });

  it("rejects generic thank-you filler and off-topic replies", () => {
    const generic = parseBanter(
      "J ROCK: Love that, Dave! Thanks for the request.\nWHISKEY NEEKS: Appreciate you, keep 'em coming!",
      "Whiskey Neeks",
      "J Rock",
    )!;
    const problems = requestReactionProblems(generic, breweryReq);
    assert.ok(problems.includes("generic thank-you"), problems.join(", "));
    assert.ok(problems.includes("not about the request"), problems.join(", "));
  });

  it("rejects invented numbers or Suno/AI mentions", () => {
    const bad = parseBanter(
      "J ROCK: Dave's brewery detour will cost him 50 bucks and our AI says he's in trouble.\nWHISKEY NEEKS: Definitely a rough night on the scenic route.",
      "Whiskey Neeks",
      "J Rock",
    )!;
    const problems = requestReactionProblems(bad, breweryReq);
    assert.ok(problems.some((p) => p.startsWith("new number")), problems.join(", "));
    assert.ok(problems.includes("credit"), problems.join(", "));
  });

  it("retries once with rejection feedback when the first LLM try is generic", async () => {
    const saved = { ...process.env };
    try {
      process.env.LLM_API_KEY = "test";
      const prompts: string[] = [];
      const fake = (async (_url: string, init: { body: string }) => {
        const body = JSON.parse(init.body) as { messages: { role: string; content: string }[] };
        prompts.push(body.messages.find((m) => m.role === "user")!.content);
        const text =
          prompts.length === 1
            ? "J ROCK: Thanks for the request, Dave!\nWHISKEY NEEKS: Keep 'em coming!"
            : "J ROCK: Dave, nobody buys the scenic route excuse when it runs past the brewery.\nWHISKEY NEEKS: Honestly, bold move putting that on live radio. Good luck at home, Dave.";
        return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
      }) as unknown as typeof fetch;

      const result = await writeRequestReaction(breweryReq, fake);
      assert.equal(prompts.length, 2);
      assert.match(prompts[1]!, /YOUR LAST TRY WAS REJECTED/);
      assert.ok(result.ok);
      if (result.ok) {
        assert.equal(result.turns.length, 2);
        assert.equal(result.turns[0]!.speaker, "cohost");
      }
    } finally {
      process.env = { ...saved };
    }
  });

  it("written-in-code fallback is specific, playful, uses both hosts, and redacts phone numbers", () => {
    const turns = fallbackRequestReaction({
      requestText: breweryReq.requestText,
      listenerName: "Dave",
      hasFact: false,
      opener: "cohost",
      seed: "req-1",
    });
    assert.equal(turns.length, 2);
    assert.equal(new Set(turns.map((t) => t.speaker)).size, 2);
    const all = turns.map((t) => t.text).join(" ");
    assert.match(all, /Dave/);
    assert.match(all, /brewery|scenic/i);
    assert.doesNotMatch(all, /thanks for the request|keep 'em coming/i);

    const privateTurns = fallbackRequestReaction({
      requestText: "Text me at 250 555 1234 please",
      listenerName: "Sam",
      hasFact: false,
      opener: "host",
      seed: "req-2",
    });
    assert.doesNotMatch(privateTurns.map((t) => t.text).join(" "), /555/);
  });
});
