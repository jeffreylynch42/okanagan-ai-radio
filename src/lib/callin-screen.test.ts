import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { callinReactionProblems, writeCallinReaction, type CallinReactionInput } from "./banter";
import { analyzeCallin, screenText } from "./callin-screen";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseBanter } from "./banter";

describe("call-in safety screen", () => {
  const clean = [
    "Hey Luke and Kate, the ice is finally off the shoreline at Okanagan Lake this morning and it looked beautiful.",
    "Just wanted to say I drive Highway 97 every day into Kelowna and the music keeps me going.",
    "I work at an orchard in Lake Country and we picked 15,000 pounds of apples in 2026.",
    "Shout out to my crew at the packing house in Oliver, we start at 5 am.",
  ];
  for (const text of clean) {
    it(`lets a normal call through: ${text.slice(0, 40)}`, () => assert.deepEqual(screenText(text), { ok: true }));
  }
  const bad: [string, RegExp][] = [
    ["This is some bullshit, play something else", /profanity|slur/],
    ["you stupid faggot", /profanity|slur/],
    ["I'm going to kill you all", /threat/],
    ["there is a bomb threat at the mall", /threat/],
    ["You can call me at 250-555-1234 anytime", /phone/],
    ["my number is 2 5 0 5 5 5 1 2 3 4", /phone/],
    ["call me at two five zero five five five one two three four", /phone/],
    ["email me at jeff at gmail dot com", /email|contact/],
    ["I live at 1234 Pandosy Street", /address/],
    ["send it to 4 Harvey Avenue", /address/],
    ["my postal code is V1Y 5K2", /postal/],
    ["it was a really sexy song", /sexual/],
    ["I want to kill myself", /self-harm/],
  ];
  for (const [text, reason] of bad) {
    it(`skips: ${text}`, () => {
      const verdict = screenText(text);
      assert.equal(verdict.ok, false);
      if (!verdict.ok) assert.match(verdict.reason, reason);
    });
  }
});

const input: CallinReactionInput = {
  transcript: "I was driving over the William R. Bennett bridge and the lake looked like glass this morning. Love this station.",
  callerName: "Sarah",
  clock: "It's 10:15 in Kelowna",
  opener: "host",
};

describe("host reaction guard", () => {
  it("accepts a reaction that answers what the caller said", () => {
    const turns = parseBanter(
      "LUKE: Glass-flat lake on the bridge, Sarah. That's the best way to start a morning.\nKATE: Beats a traffic jam, Luke. Thanks for the call.\nLUKE: Sure does. Back to the music.",
    )!;
    assert.deepEqual(callinReactionProblems(turns, input), []);
  });
  it("rejects a generic thank-you that ignores the content", () => {
    const turns = parseBanter("LUKE: Thanks so much for calling in, we appreciate it.\nKATE: Always good to hear from our listeners out there.")!;
    assert.ok(callinReactionProblems(turns, input).includes("not about the call"));
  });
  it("rejects invented facts", () => {
    const turns = parseBanter("LUKE: That bridge is 2,000 metres long, Sarah, and the lake looked like glass.\nKATE: Over in Peachland they had fog this morning, Luke.")!;
    const problems = callinReactionProblems(turns, input);
    assert.ok(problems.some((p) => p.startsWith("new number")));
    assert.ok(problems.some((p) => p.startsWith("new name")));
  });
  it("rejects AI talk and hype", () => {
    const turns = parseBanter("LUKE: Our AI loved that lake like glass.\nKATE: Amazing call, Luke, stay tuned for more.")!;
    assert.ok(callinReactionProblems(turns, input).length > 0);
  });
});

describe("reaction writer", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  function reply(content: string): typeof fetch {
    return (async () => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 })) as unknown as typeof fetch;
  }
  it("returns turns that pass, and retries once on a bad draft", async () => {
    process.env.LLM_API_KEY = "test";
    let calls = 0;
    const fake = (async () => {
      calls += 1;
      const text =
        calls === 1
          ? "LUKE: Thanks so much for calling in.\nKATE: We love hearing from you."
          : "LUKE: Lake like glass from the bridge, Sarah. Lovely way to start the day.\nKATE: Sure beats the morning rush, Luke.\nLUKE: Thanks for calling, Sarah. Back to the music.";
      return new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await writeCallinReaction(input, fake);
    assert.equal(calls, 2);
    assert.ok(result.ok);
  });
  it("gives up cleanly when the writer keeps failing or errors", async () => {
    process.env.LLM_API_KEY = "test";
    const bad = await writeCallinReaction(input, reply("nonsense without speakers"));
    assert.equal(bad.ok, false);
    const down = await writeCallinReaction(input, (async () => new Response("no", { status: 500 })) as unknown as typeof fetch);
    assert.equal(down.ok, false);
  });
  it("does not write at all without a key", async () => {
    delete process.env.LLM_API_KEY;
    const none = await writeCallinReaction(input, reply("LUKE: x\nKATE: y"));
    assert.equal(none.ok, false);
  });
});

describe("call-in analysis without screening", () => {
  it("returns the transcript and always approves, even with no transcription service", async () => {
    const saved = { llm: process.env.LLM_API_KEY, tts: process.env.TTS_API_KEY };
    delete process.env.LLM_API_KEY;
    delete process.env.TTS_API_KEY;
    try {
      const dir = await mkdtemp(path.join(tmpdir(), "callin-analysis-"));
      const file = path.join(dir, "call.mp3");
      await writeFile(file, Buffer.alloc(100));
      assert.deepEqual(await analyzeCallin(file), { transcript: "", verdict: { ok: true } });
      assert.deepEqual(await analyzeCallin(path.join(dir, "missing.mp3")), { transcript: "", verdict: { ok: true } });
    } finally {
      if (saved.llm !== undefined) process.env.LLM_API_KEY = saved.llm;
      if (saved.tts !== undefined) process.env.TTS_API_KEY = saved.tts;
    }
  });
});
