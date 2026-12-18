
import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { DEFAULT_HOST_SPEED, PREVIOUS_DEFAULT_HOST_SPEED } from "./tts-speed";
import { ELEVENLABS_BASE_SPEED, clipCacheKey, dialogueCacheKey, elevenLabsSpeed } from "./tts";
import { ttsInstructionsFor, cohostInstructionsFor } from "./config";

const saved = process.env.ELEVENLABS_SPEED;
after(() => {
  if (saved === undefined) delete process.env.ELEVENLABS_SPEED;
  else process.env.ELEVENLABS_SPEED = saved;
});

describe("gentler host pace", () => {
  it("eases the OpenAI fallback base speed from 1.08 to 1.03", () => {
    assert.equal(PREVIOUS_DEFAULT_HOST_SPEED, 1.08);
    assert.equal(DEFAULT_HOST_SPEED, 1.03);
  });

  it("runs ElevenLabs slightly slower than its natural pace, within 0.7 to 1.2", () => {
    delete process.env.ELEVENLABS_SPEED;
    assert.equal(ELEVENLABS_BASE_SPEED, 0.95);
    assert.equal(elevenLabsSpeed(DEFAULT_HOST_SPEED), 0.95);
    // A deliberately faster or slower host speed scales the ElevenLabs pace in proportion.
    assert.ok(elevenLabsSpeed(1.2) > 0.95);
    assert.ok(elevenLabsSpeed(0.95) < 0.95);
    assert.equal(elevenLabsSpeed(3), 1.2);
    assert.equal(elevenLabsSpeed(0.1), 0.7);
    process.env.ELEVENLABS_SPEED = "1.5";
    assert.equal(elevenLabsSpeed(DEFAULT_HOST_SPEED), 1.2);
    process.env.ELEVENLABS_SPEED = "0.97";
    assert.equal(elevenLabsSpeed(DEFAULT_HOST_SPEED), 0.97);
    delete process.env.ELEVENLABS_SPEED;
  });

  it("includes the ElevenLabs pace in the clip cache keys", () => {
    const a = clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v1", "Thanks for the twenty bucks, Mark!", 1);
    const b = clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v1", "Thanks for the twenty bucks, Mark!", 0.95);
    assert.notEqual(a, b);
    assert.equal(b, clipCacheKey("elevenlabs", "eleven_turbo_v2_5", "v1", "Thanks for the twenty bucks, Mark!", 0.95));
    const d1 = dialogueCacheKey("elevenlabs", [{ model: "m", voiceId: "v", text: "Hi", speed: 1 }]);
    const d2 = dialogueCacheKey("elevenlabs", [{ model: "m", voiceId: "v", text: "Hi", speed: 0.95 }]);
    assert.notEqual(d1, d2);
  });

  it("asks both voices for an easy, relaxed pace instead of a quicker-than-chat pace", () => {
    assert.doesNotMatch(ttsInstructionsFor("Whiskey Neeks"), /quicker than a normal chat/);
    assert.match(ttsInstructionsFor("Whiskey Neeks"), /relaxed chat/);
    assert.match(cohostInstructionsFor("J Rock", "Whiskey Neeks"), /relaxed chat/);
  });
});
