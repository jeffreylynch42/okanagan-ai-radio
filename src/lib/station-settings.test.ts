import assert from "node:assert/strict";
import { existsSync } from "fs";
import { mkdtemp, readdir, writeFile } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { after, before, describe, it } from "node:test";
import { loadConfig, loadEnvConfig } from "./config";
import { hostSpeed } from "./tts";
import { cohostOpener, withCohostOpener } from "./banter";
import {
  defaultStationSettings,
  getStationSettings,
  resetStationSettings,
  saveSettingsOverrides,
  settingsPath,
  validateSettingsPatch,
  writerDirections,
} from "./station-settings";

let dir = "";
const savedEnv = { lib: process.env.LIBRARY_DIR, topic: process.env.CALLIN_TOPIC_ENABLED, speed: process.env.TTS_SPEED };

before(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "oar-settings-"));
  process.env.LIBRARY_DIR = path.join(dir, "library");
  delete process.env.CALLIN_TOPIC_ENABLED;
  delete process.env.TTS_SPEED;
});

after(async () => {
  await resetStationSettings();
  if (savedEnv.lib === undefined) delete process.env.LIBRARY_DIR;
  else process.env.LIBRARY_DIR = savedEnv.lib;
  if (savedEnv.topic !== undefined) process.env.CALLIN_TOPIC_ENABLED = savedEnv.topic;
  if (savedEnv.speed !== undefined) process.env.TTS_SPEED = savedEnv.speed;
});

describe("station settings", () => {
  it("matches today's defaults when nothing is saved", async () => {
    await resetStationSettings();
    const env = loadEnvConfig();
    const settings = getStationSettings();
    assert.equal(settings.host.name, env.hostName);
    assert.equal(settings.cohost.name, env.cohostName);
    assert.equal(settings.host.voice, env.ttsVoice);
    assert.equal(settings.cohost.voice, env.cohostVoice);
    assert.equal(settings.host.voiceStyle, env.ttsInstructions);
    assert.equal(settings.cohost.voiceStyle, env.cohostInstructions);
    assert.equal(settings.hostSpeed, 1.03);
    assert.equal(settings.extraDirections, "");
    assert.equal(settings.callinTopicsEnabled, false);
    assert.equal(settings.voteRemindersEnabled, true);
    assert.equal(settings.localUpdatesEnabled, true);
    assert.deepEqual(loadConfig(), env);
    assert.equal(hostSpeed(), 1.03);
    assert.equal(writerDirections(), "");
    assert.equal(cohostOpener(), "What's up, Kelowna? It's your girl Jamie.");
  });

  it("follows the CALLIN_TOPIC_ENABLED env default when unset in admin", () => {
    process.env.CALLIN_TOPIC_ENABLED = "1";
    assert.equal(defaultStationSettings().callinTopicsEnabled, true);
    delete process.env.CALLIN_TOPIC_ENABLED;
  });

  it("rejects bad values", () => {
    const bad: unknown[] = [
      null,
      [],
      { host: { name: "" } },
      { host: { name: "x".repeat(41) } },
      { host: { name: 5 } },
      { cohost: { voice: "not-a-voice" } },
      { host: { persona: "x".repeat(401) } },
      { host: { voiceStyle: "x".repeat(401) } },
      { extraDirections: "x".repeat(601) },
      { hostSpeed: 0.5 },
      { hostSpeed: 1.5 },
      { hostSpeed: "fast" },
      { voteRemindersEnabled: "yes" },
      { unknown: true },
      { host: { nickname: "x" } },
    ];
    for (const patch of bad) {
      assert.equal(validateSettingsPatch(patch, {}).ok, false, JSON.stringify(patch));
    }
  });

  it("saves atomically, applies to config, TTS speed and prompts, and resets", async () => {
    await resetStationSettings();
    const result = validateSettingsPatch(
      {
        host: { name: "Jeff", voice: "cedar", persona: "Calm and dry." },
        cohost: { name: "Niko", voice: "marin" },
        hostSpeed: 1.1,
        extraDirections: "Keep it light.",
        callinTopicsEnabled: true,
        voteRemindersEnabled: false,
        localUpdatesEnabled: false,
      },
      {},
    );
    assert.ok(result.ok);
    await saveSettingsOverrides(result.overrides);
    assert.ok(existsSync(settingsPath()));
    const leftovers = (await readdir(path.dirname(settingsPath()))).filter((f) => f.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);

    const settings = getStationSettings();
    assert.equal(settings.host.name, "Jeff");
    assert.equal(settings.cohost.voice, "marin");
    assert.equal(settings.voteRemindersEnabled, false);
    assert.equal(settings.localUpdatesEnabled, false);
    assert.equal(settings.callinTopicsEnabled, true);

    const config = loadConfig();
    assert.equal(config.hostName, "Jeff");
    assert.equal(config.cohostName, "Niko");
    assert.equal(config.ttsVoice, "cedar");
    assert.equal(config.cohostVoice, "marin");
    assert.equal(hostSpeed(), 1.1);

    const directions = writerDirections();
    assert.match(directions, /Jeff \(Jeff\): Calm and dry\./);
    assert.match(directions, /Keep it light\./);
    assert.match(directions, /Every rule above still applies/);

    assert.equal(cohostOpener(), "What's up, Kelowna? It's Niko.");
    const turns = withCohostOpener([{ speaker: "cohost" as const, text: "Next up." }], true);
    assert.equal(turns[0]!.text, "What's up, Kelowna? It's Niko.");

    await resetStationSettings();
    assert.equal(existsSync(settingsPath()), false);
    assert.deepEqual(getStationSettings(), defaultStationSettings());
    assert.equal(cohostOpener(), "What's up, Kelowna? It's your girl Jamie.");
  });

  it("treats values equal to the defaults as no override", () => {
    const defaults = defaultStationSettings();
    const result = validateSettingsPatch(
      { host: { name: defaults.host.name, voice: defaults.host.voice }, hostSpeed: defaults.hostSpeed, voteRemindersEnabled: true },
      {},
    );
    assert.ok(result.ok);
    assert.deepEqual(result.overrides, {});
  });

  it("merges a partial patch onto saved overrides", () => {
    const result = validateSettingsPatch({ hostSpeed: 1.3 }, { host: { name: "Jeff" } });
    assert.ok(result.ok);
    assert.deepEqual(result.overrides, { host: { name: "Jeff" }, hostSpeed: 1.3 });
  });

  it("ignores a damaged settings file", async () => {
    await writeFile(settingsPath(), "{not json");
    assert.deepEqual(getStationSettings(), defaultStationSettings());
    await writeFile(settingsPath(), JSON.stringify({ overrides: { host: { voice: "bogus", name: "Jeff" }, hostSpeed: 9 } }));
    const settings = getStationSettings();
    assert.equal(settings.host.name, "Jeff");
    assert.equal(settings.host.voice, defaultStationSettings().host.voice);
    assert.equal(settings.hostSpeed, 1.03);
    await resetStationSettings();
  });
});

describe("station settings path", () => {
  it("does not recurse through loadConfig and sits beside the library", async () => {
    const { libraryRoot } = await import("./library");
    assert.equal(path.dirname(settingsPath()), path.dirname(libraryRoot()));
    const started = Date.now();
    for (let i = 0; i < 2000; i += 1) loadConfig();
    assert.ok(Date.now() - started < 2000, `loadConfig too slow: ${Date.now() - started}ms`);
  });
});

describe("two-guy host names", () => {
  it("uses full nicknames and a gender-neutral co-host tagline", async () => {
    const { shortName } = await import("./config");
    const { cohostOpener, withCohostOpenerText } = await import("./banter");
    assert.equal(shortName("Lakeshore Luke"), "Luke");
    assert.equal(shortName("Whiskey Neeks"), "Whiskey Neeks");
    assert.equal(shortName("J Rock"), "J Rock");
    await resetStationSettings();
    assert.equal(cohostOpener(), "What's up, Kelowna? It's your girl Jamie.");
    const result = validateSettingsPatch({ host: { name: "Whiskey Neeks" }, cohost: { name: "J Rock" } }, {});
    assert.ok(result.ok);
    await saveSettingsOverrides(result.overrides);
    assert.equal(cohostOpener(), "What's up, Kelowna? It's J Rock.");
    assert.equal(withCohostOpenerText("Next up, Vineyard Road."), "What's up, Kelowna? It's J Rock. Next up, Vineyard Road.");
    assert.doesNotMatch(cohostOpener(), /girl|\bshe\b|\bher\b/i);
    await resetStationSettings();
  });
});
