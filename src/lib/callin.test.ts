import assert from "node:assert/strict";
import { execFile } from "child_process";
import { existsSync } from "fs";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { after, before, describe, it } from "node:test";
import { promisify } from "util";
import { ffmpegBin } from "./ffmpeg";

const exec = promisify(execFile);
let dir = "";
let work = "";

async function tone(name: string, args: string[]) {
  const file = path.join(work, name);
  await exec(ffmpegBin(), ["-y", "-loglevel", "error", ...args, file]);
  return readFile(file);
}

async function lufs(file: string) {
  const { stderr } = await exec(ffmpegBin(), ["-hide_banner", "-i", file, "-af", "ebur128", "-f", "null", "-"], {
    maxBuffer: 8 * 1024 * 1024,
  });
  const last = [...stderr.matchAll(/I:\s+(-?[\d.]+) LUFS/g)].at(-1);
  return Number(last?.[1]);
}

// Real ffmpeg, real files on a throwaway library root. This is the same path the server takes.
describe("call-in storage", () => {
  before(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "callin-lib-"));
    work = await mkdtemp(path.join(tmpdir(), "callin-src-"));
    process.env.LIBRARY_DIR = path.join(dir, "library");
    // No network in tests: a fixed transcript, and a rude one for the visitor named "rude".
    const callin = await import("./callin");
    callin.setCallinAnalyzer(async () => ({
      transcript: "I was driving over the Kelowna bridge and the lake looked great this morning.",
      verdict: { ok: true },
    }));
  });
  after(async () => {
    await rm(dir, { recursive: true, force: true });
    await rm(work, { recursive: true, force: true });
  });

  it("converts Chrome webm/opus and iOS mp4/aac to a leveled mp3 and queues them for the next break without anyone approving", async () => {
    const callin = await import("./callin");
    const quiet = await tone("quiet.webm", ["-f", "lavfi", "-i", "sine=f=300:d=6", "-af", "volume=0.05", "-c:a", "libopus"]);
    const loud = await tone("loud.m4a", ["-f", "lavfi", "-i", "sine=f=300:d=6", "-af", "volume=0.9", "-c:a", "aac"]);
    const a = await callin.submitCallin({ bytes: quiet, name: "Sarah", visitorId: "v-a", ip: "1.1.1.1" });
    const b = await callin.submitCallin({ bytes: loud, name: "  ", visitorId: "v-b", ip: "2.2.2.2" });
    assert.ok(a.ok && b.ok);
    if (!a.ok || !b.ok) return;
    assert.equal(a.entry.status, "approved");
    assert.ok(a.entry.approvedAt);
    assert.match(a.entry.transcript ?? "", /Kelowna bridge/);
    assert.equal(a.entry.name, "Sarah");
    assert.equal(b.entry.name, "");
    assert.ok(a.entry.durationMs > 6000 && a.entry.durationMs < 7200, `duration ${a.entry.durationMs}`);
    const fileA = callin.callinFile(a.entry.id)!;
    const fileB = callin.callinFile(b.entry.id)!;
    assert.ok(fileA.startsWith(path.join(dir, "library", "callins")));
    for (const file of [fileA, fileB]) {
      const level = await lufs(file);
      assert.ok(Math.abs(level - -14) < 2, `${path.basename(file)} measured ${level} LUFS`);
    }
    // No raw upload or temp file is left behind.
    const { readdir } = await import("fs/promises");
    const names = await readdir(path.join(dir, "library", "callins"));
    assert.deepEqual(names.sort(), [`${a.entry.id}.mp3`, `${b.entry.id}.mp3`, "index.json"].sort());
    const list = await callin.listCallins();
    assert.equal(list.length, 2);
  });

  it("refuses silence, junk, and oversize without leaving files", async () => {
    const callin = await import("./callin");
    const silent = await tone("silent.webm", ["-f", "lavfi", "-i", "anullsrc=d=4", "-c:a", "libopus"]);
    const mute = await callin.submitCallin({ bytes: silent, name: "", visitorId: "v-c", ip: "3.3.3.3" });
    assert.equal(mute.ok, false);
    const junk = await callin.submitCallin({
      bytes: Buffer.from("#EXTM3U\nhttp://example.com/a.ts\n".repeat(60)),
      name: "",
      visitorId: "v-c",
      ip: "3.3.3.3",
    });
    assert.ok(!junk.ok && junk.status === 415);
    const big = await callin.submitCallin({ bytes: Buffer.alloc(2 * 1024 * 1024 + 1, 1), name: "", visitorId: "v-c", ip: "3.3.3.3" });
    assert.ok(!big.ok && big.status === 413);
    assert.equal((await callin.listCallins()).length, 2);
  });

  it("approves every valid call straight to air, whatever was said or transcribed", async () => {
    const callin = await import("./callin");
    const clip = await tone("unscreened.webm", ["-f", "lavfi", "-i", "sine=f=330:d=3", "-c:a", "libopus"]);
    const cases: [string, () => Promise<{ transcript: string; verdict: { ok: true } }>][] = [
      ["profanity", async () => ({ transcript: "This is some bullshit, play something else", verdict: { ok: true } })],
      ["empty transcript", async () => ({ transcript: "", verdict: { ok: true } })],
      ["short transcript", async () => ({ transcript: "Hi", verdict: { ok: true } })],
      [
        "transcription failure",
        async () => {
          throw new Error("transcription down");
        },
      ],
    ];
    let n = 0;
    for (const [label, analyzer] of cases) {
      n += 1;
      callin.setCallinAnalyzer(analyzer);
      const result = await callin.submitCallin({ bytes: clip, name: label, visitorId: `v-open-${n}`, ip: `8.8.8.${n}` });
      assert.ok(result.ok, label);
      if (!result.ok) continue;
      assert.equal(result.entry.status, "approved", label);
      assert.equal(result.entry.skipReason, undefined, label);
      assert.ok(existsSync(callin.callinFile(result.entry.id)!), label);
    }
    // The admin can still pull and delete a queued call.
    const queued = (await callin.listCallins()).find((item) => item.name === "profanity")!;
    assert.equal((await callin.reviewCallin(queued.id, "reject")).ok, true);
    callin.setCallinAnalyzer(async () => ({ transcript: "Great show.", verdict: { ok: true } }));
  });

  it("limits a listener to three an hour", async () => {
    const callin = await import("./callin");
    const clip = await tone("short.webm", ["-f", "lavfi", "-i", "sine=f=440:d=3", "-c:a", "libopus"]);
    const results = [];
    for (let i = 0; i < 4; i += 1) {
      results.push(await callin.submitCallin({ bytes: clip, name: "", visitorId: "v-rate", ip: `9.9.9.${i}` }));
    }
    assert.deepEqual(results.map((r) => r.ok), [true, true, true, false]);
    // Rate-limit rejections must not consume the analyzer.
    const last = results[3]!;
    assert.ok(!last.ok && last.status === 429);
  });

  it("walks approve, air once, replay, and delete through the real index", async () => {
    const callin = await import("./callin");
    const list = await callin.listCallins();
    const target = list.find((item) => item.name === "Sarah")!;
    // Already queued by the automatic screen, no approval step.
    assert.equal((await callin.nextApprovedCallin())!.id, target.id);
    assert.equal(await callin.markCallinAired(target.id, "Luke: Nice bridge."), true);
    assert.equal((await callin.getCallin(target.id))!.reaction, "Luke: Nice bridge.");
    assert.equal(await callin.markCallinAired(target.id), false);
    assert.equal((await callin.getCallin(target.id))!.status, "aired");
    assert.equal((await callin.reviewCallin(target.id, "hold")).ok, false);
    assert.equal((await callin.reviewCallin(target.id, "approve")).ok, true);
    assert.equal((await callin.getCallin(target.id))!.status, "approved");
    const file = callin.callinFile(target.id)!;
    assert.ok(existsSync(file));
    assert.equal(await callin.deleteCallin(target.id), true);
    assert.ok(!existsSync(file));
    assert.equal(await callin.deleteCallin(target.id), false);
  });

  it("previews an mp3 upload when the source and output would otherwise share a path", async () => {
    const callin = await import("./callin");
    const mp3 = await tone("preview.mp3", ["-f", "lavfi", "-i", "sine=f=440:d=3", "-c:a", "libmp3lame"]);
    const analysis = await callin.inspectUpload(mp3);
    assert.match(analysis.transcript, /Great show|Kelowna bridge/);
    const { readdir } = await import("fs/promises");
    const names = await readdir(path.join(dir, "library", "callins"));
    assert.ok(!names.some((name) => name.includes("preview")));
  });
});
