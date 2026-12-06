import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import path from "path";
import { afterEach, describe, it } from "node:test";
import {
  MERGE_GAP_MS,
  MIN_SESSION_MS,
  applyStart,
  applyStop,
  buildReport,
  deleteTestSessions,
  dropSessions,
  durationLabel,
  emptyStore,
  finalizeStale,
  hashDevice,
  hoursLabel,
  listenerReport,
  parkOpen,
  parseDeviceType,
  parseStore,
  peakSimultaneous,
  rememberJeffDevice,
  setListenersRootForTests,
  startListening,
  startOfZoneDay,
  stopListening,
  vancouverDate,
} from "./listeners";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const WINDOWS =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const CAST = "Mozilla/5.0 (CrKey armv7l) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/31.0.1650.0 Safari/537.36";

const TZ = "America/Vancouver";
// 1:00 p.m. on Sunday, Dec 6, 2026 in America/Vancouver (PST, UTC-8).
const NOONISH = Date.parse("2026-12-06T21:00:00.000Z");

function session(
  store: ReturnType<typeof emptyStore>,
  id: string,
  start: number,
  durationMs: number,
  extra: Partial<ReturnType<typeof emptyStore>["sessions"][number]> = {},
) {
  store.sessions.push({
    id,
    device: extra.device ?? `dev-${id}`,
    start,
    end: start + durationMs,
    durationMs,
    deviceType: extra.deviceType ?? "iPhone",
    jeff: extra.jeff ?? false,
    test: extra.test,
  });
}

describe("listener device type", () => {
  it("reads iPhone, Android, Mac, Windows, Chromecast, and other", () => {
    assert.equal(parseDeviceType(IPHONE), "iPhone");
    assert.equal(parseDeviceType(ANDROID), "Android");
    assert.equal(parseDeviceType(MAC), "Mac");
    assert.equal(parseDeviceType(WINDOWS), "Windows");
    assert.equal(parseDeviceType(CAST), "Chromecast");
    assert.equal(parseDeviceType("Mozilla/5.0 (X11; Linux x86_64)"), "other");
    assert.equal(parseDeviceType("Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X)"), "other");
  });

  it("does not treat a Chromebook as a Chromecast", () => {
    assert.equal(parseDeviceType("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0)"), "other");
  });
});

describe("listener sessions", () => {
  it("hashes a device id with a salt and never stores the raw id", () => {
    const store = emptyStore("salt-one");
    const next = applyStart(store, { deviceId: "aaaaaaa-1111-4111-8111-bbbbbbbbbbbb", at: NOONISH, ua: IPHONE });
    assert.equal(next.open.length, 1);
    assert.equal(next.open[0]!.device, hashDevice("aaaaaaa-1111-4111-8111-bbbbbbbbbbbb", "salt-one"));
    assert.ok(!JSON.stringify(next).includes("aaaaaaa-1111-4111-8111-bbbbbbbbbbbb"));
    assert.notEqual(hashDevice("aaaaaaa-1111-4111-8111-bbbbbbbbbbbb", "salt-one"), hashDevice("aaaaaaa-1111-4111-8111-bbbbbbbbbbbb", "salt-two"));
  });

  it("merges a reconnect from the same device within two minutes", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: IPHONE });
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 40_000 });
    store = finalizeStale(store, NOONISH + 40_000 + 30_000);
    assert.equal(store.open.length, 1);
    assert.equal(store.sessions.length, 0);
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 40_000 + 90_000, ua: IPHONE });
    assert.equal(store.open.length, 1);
    assert.equal(store.open[0]!.start, NOONISH);
    assert.equal(store.open[0]!.connections, 1);
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 10 * 60_000 });
    store = finalizeStale(store, NOONISH + 10 * 60_000 + MERGE_GAP_MS);
    assert.equal(store.open.length, 0);
    assert.equal(store.sessions.length, 1);
    assert.equal(store.sessions[0]!.durationMs, 10 * 60_000);
  });

  it("starts a new session after a gap longer than two minutes", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: MAC });
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 5 * 60_000 });
    store = finalizeStale(store, NOONISH + 5 * 60_000 + MERGE_GAP_MS);
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 5 * 60_000 + MERGE_GAP_MS + 1, ua: MAC });
    assert.equal(store.sessions.length, 1);
    assert.equal(store.open.length, 1);
    assert.notEqual(store.open[0]!.id, store.sessions[0]!.id);
    assert.equal(store.open[0]!.start, NOONISH + 5 * 60_000 + MERGE_GAP_MS + 1);
  });

  it("drops a session shorter than 30 seconds", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: WINDOWS });
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 20_000 });
    store = finalizeStale(store, NOONISH + 20_000 + MERGE_GAP_MS);
    assert.equal(store.sessions.length, 0);
    assert.equal(store.open.length, 0);
  });

  it("keeps a short visit that is later extended past 30 seconds", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: ANDROID });
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 20_000 });
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 50_000, ua: ANDROID });
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 80_000 });
    store = finalizeStale(store, NOONISH + 80_000 + MERGE_GAP_MS);
    assert.equal(store.sessions.length, 1);
    assert.equal(store.sessions[0]!.durationMs, 80_000);
  });

  it("counts overlapping connections from the same device as one session", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: IPHONE });
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 5_000, ua: IPHONE });
    assert.equal(store.open.length, 1);
    assert.equal(store.open[0]!.connections, 2);
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 8_000 });
    assert.equal(store.open[0]!.connections, 1);
    store = finalizeStale(store, NOONISH + 8_000 + MERGE_GAP_MS);
    assert.equal(store.open.length, 1);
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 2 * 60_000 });
    store = finalizeStale(store, NOONISH + 2 * 60_000 + MERGE_GAP_MS);
    assert.equal(store.sessions.length, 1);
    assert.equal(store.sessions[0]!.durationMs, 2 * 60_000);
  });

  it("marks a device as Jeff and keeps the flag on later sessions", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: IPHONE, jeff: true });
    assert.equal(store.open[0]!.jeff, true);
    assert.ok(store.jeff.includes(hashDevice("d1", "s")));
    store = applyStop(store, { deviceId: "d1", at: NOONISH + 60_000 });
    store = finalizeStale(store, NOONISH + 60_000 + MERGE_GAP_MS);
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 10 * 60_000, ua: IPHONE });
    assert.equal(store.open[0]!.jeff, true);
  });

  it("parks open sessions on shutdown and resumes a reconnect inside two minutes", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: IPHONE });
    store = parkOpen(store, NOONISH + 3 * 60_000);
    assert.equal(store.open[0]!.connections, 0);
    assert.equal(store.open[0]!.lastSeen, NOONISH + 3 * 60_000);
    store = applyStart(store, { deviceId: "d1", at: NOONISH + 3 * 60_000 + 30_000, ua: IPHONE });
    assert.equal(store.open.length, 1);
    assert.equal(store.open[0]!.start, NOONISH);
    assert.equal(store.open[0]!.connections, 1);
  });

  it("closes a parked session at last-seen when nobody reconnects", () => {
    let store = emptyStore("s");
    store = applyStart(store, { deviceId: "d1", at: NOONISH, ua: IPHONE });
    store = parkOpen(store, NOONISH + 4 * 60_000);
    store = finalizeStale(store, NOONISH + 4 * 60_000 + MERGE_GAP_MS);
    assert.equal(store.open.length, 0);
    assert.equal(store.sessions.length, 1);
    assert.equal(store.sessions[0]!.end, NOONISH + 4 * 60_000);
    assert.equal(store.sessions[0]!.durationMs, 4 * 60_000);
  });

  it("ignores junk in a saved file", () => {
    const store = parseStore({
      v: 1,
      salt: "good-salt-value-here",
      jeff: ["abc", 12],
      open: [{ id: "x" }, { id: "ok", device: "d", start: 1, lastSeen: 2, connections: 1, deviceType: "Mac", jeff: false }],
      sessions: [{ hello: 1 }, { id: "s1", device: "d", start: 1, end: 50_000, durationMs: 49_999, deviceType: "iPhone", jeff: false }],
    });
    assert.equal(store.salt, "good-salt-value-here");
    assert.deepEqual(store.jeff, ["abc"]);
    assert.equal(store.open.length, 1);
    assert.equal(store.sessions.length, 1);
  });
});

describe("listener reports", () => {
  it("counts distinct listeners, hours, longest sessions, returning listeners, and peak", () => {
    const store = emptyStore("s");
    const todayStart = startOfZoneDay(vancouverDate(NOONISH, TZ), TZ);
    const yesterday = todayStart - 3 * 3600_000;
    session(store, "a", yesterday, 2 * 3600_000, { device: "one", deviceType: "iPhone" });
    session(store, "b", NOONISH - 90 * 60_000, 90 * 60_000, { device: "one", deviceType: "iPhone" });
    session(store, "c", NOONISH - 60 * 60_000, 30 * 60_000, { device: "two", deviceType: "Android" });
    session(store, "d", NOONISH - 45 * 60_000, 60 * 60_000, { device: "three", deviceType: "Mac", jeff: true });

    const report = buildReport(store, NOONISH, { excludeJeff: true, timeZone: TZ });
    assert.equal(report.today.listeners, 2);
    assert.equal(report.today.hours, 2);
    assert.equal(report.today.returning, 1);
    assert.equal(report.today.peak, 2);
    assert.equal(report.today.longest[0]!.deviceType, "iPhone");
    assert.equal(report.today.longest[0]!.durationLabel, "1 h 30 min");
    assert.ok(report.today.longest.every((row) => !("device" in row)));

    const withJeff = buildReport(store, NOONISH, { excludeJeff: false, timeZone: TZ });
    assert.equal(withJeff.today.listeners, 3);
    assert.equal(withJeff.today.peak, 3);
    assert.equal(withJeff.last7Days.listeners, 3);
  });

  it("leaves test sessions out of the report", () => {
    const store = emptyStore("s");
    session(store, "t", NOONISH - 40_000, 40_000, { device: "test", test: true, deviceType: "other" });
    session(store, "r", NOONISH - 40 * 60_000, 40 * 60_000, { device: "real", deviceType: "Windows" });
    const report = buildReport(store, NOONISH, { excludeJeff: true, timeZone: TZ });
    assert.equal(report.today.listeners, 1);
    assert.equal(report.today.longest[0]!.deviceType, "Windows");
  });

  it("computes peak overlap across a window", () => {
    const sessions = [
      { id: "a", device: "1", start: 100, end: 400, durationMs: 300, deviceType: "Mac" as const, jeff: false },
      { id: "b", device: "2", start: 200, end: 500, durationMs: 300, deviceType: "Mac" as const, jeff: false },
      { id: "c", device: "3", start: 350, end: 600, durationMs: 250, deviceType: "Mac" as const, jeff: false },
    ];
    assert.equal(peakSimultaneous(sessions, 0, 1000), 3);
    assert.equal(peakSimultaneous(sessions, 0, 180), 1);
  });

  it("formats durations", () => {
    assert.equal(durationLabel(20_000), "20s");
    assert.equal(durationLabel(5 * 60_000), "5 min");
    assert.equal(durationLabel(60 * 60_000), "1 hour");
    assert.equal(durationLabel(90 * 60_000), "1 h 30 min");
    assert.equal(hoursLabel(2.4 * 3600_000), "2.4 hours");
  });

  it("uses Vancouver midnight, including around a DST change", () => {
    // 2026-03-08 is a spring-forward Sunday in America/Vancouver.
    const mid = startOfZoneDay("2026-03-08", TZ);
    assert.equal(vancouverDate(mid, TZ), "2026-03-08");
    assert.equal(vancouverDate(mid - 1, TZ), "2026-03-07");
    assert.equal(vancouverDate(Date.parse("2026-03-08T08:00:00.000Z"), TZ), "2026-03-08");
    assert.equal(vancouverDate(Date.parse("2026-03-08T07:59:59.000Z"), TZ), "2026-03-07");
  });
});

describe("listener store file", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    setListenersRootForTests(null);
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("persists, recovers, reports, and deletes test sessions", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oar-listeners-"));
    dirs.push(dir);
    setListenersRootForTests(dir);
    const at = NOONISH;
    await startListening({ deviceId: "real-one", at: at - 10 * 60_000, ua: IPHONE });
    await stopListening({ deviceId: "real-one", at: at - 5 * 60_000 });
    await startListening({ deviceId: "test-one", at: at - 2 * 60_000, ua: WINDOWS, test: true });
    await stopListening({ deviceId: "test-one", at: at - 60_000 });
    const parked = finalizeStale(
      parseStore(JSON.parse(await readFile(path.join(dir, "listeners.json"), "utf8"))),
      at,
      0,
    );
    assert.equal(parked.sessions.length, 2);
    // Write the finalized form so the report can see closed sessions.
    setListenersRootForTests(dir);
    await startListening({ deviceId: "noop-hold", at, ua: MAC });
    await stopListening({ deviceId: "noop-hold", at: at + 1_000 });
    // Force-finalize by writing through delete/report path after a gap: use drop + remember no-op.
    // Re-open the file from a fresh cache and finalize via report after moving lastSeen far enough.
    setListenersRootForTests(dir);
    const raw = JSON.parse(await readFile(path.join(dir, "listeners.json"), "utf8")) as { open: { lastSeen: number; connections: number }[] };
    for (const row of raw.open) {
      row.connections = 0;
      row.lastSeen = at - MERGE_GAP_MS - 1;
    }
    const { writeFile } = await import("fs/promises");
    await writeFile(path.join(dir, "listeners.json"), JSON.stringify(raw));
    setListenersRootForTests(dir);
    const report = await listenerReport(at, { excludeJeff: true });
    assert.equal(report.timezone, "America/Vancouver");
    assert.equal(report.excludeJeff, true);
    assert.equal(report.today.listeners, 1);
    assert.ok(report.today.hours >= 0);
    const afterDelete = await deleteTestSessions();
    assert.equal(afterDelete.sessions.some((row) => row.test), false);
    assert.equal(afterDelete.open.some((row) => row.test), false);
    assert.equal(MIN_SESSION_MS, 30_000);
  });

  it("remembers Jeff from an admin login and can exclude that device", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oar-jeff-"));
    dirs.push(dir);
    setListenersRootForTests(dir);
    await startListening({ deviceId: "jeff-phone", at: NOONISH - 20 * 60_000, ua: IPHONE });
    await rememberJeffDevice("jeff-phone");
    await stopListening({ deviceId: "jeff-phone", at: NOONISH - 5 * 60_000 });
    await startListening({ deviceId: "guest", at: NOONISH - 12 * 60_000, ua: ANDROID });
    await stopListening({ deviceId: "guest", at: NOONISH - 2 * 60_000 });
    const raw = JSON.parse(await readFile(path.join(dir, "listeners.json"), "utf8")) as { open: { lastSeen: number; connections: number }[]; jeff: string[] };
    assert.ok(raw.jeff.length === 1);
    for (const row of raw.open) {
      row.connections = 0;
      row.lastSeen = NOONISH - MERGE_GAP_MS - 1;
    }
    const { writeFile } = await import("fs/promises");
    await writeFile(path.join(dir, "listeners.json"), JSON.stringify(raw));
    setListenersRootForTests(dir);
    const hidden = await listenerReport(NOONISH, { excludeJeff: true });
    const shown = await listenerReport(NOONISH, { excludeJeff: false });
    assert.equal(hidden.today.listeners, 1);
    assert.equal(shown.today.listeners, 2);
  });

  it("reloads from disk when another writer updates the file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "oar-stale-"));
    dirs.push(dir);
    setListenersRootForTests(dir);
    await startListening({ deviceId: "first", at: NOONISH - 20 * 60_000, ua: MAC });
    await stopListening({ deviceId: "first", at: NOONISH - 10 * 60_000 });
    const file = path.join(dir, "listeners.json");
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      salt: string;
      open: unknown[];
      sessions: Record<string, unknown>[];
      jeff: string[];
      v: number;
    };
    raw.sessions.push({
      id: "outside",
      device: "second-hash",
      start: NOONISH - 8 * 60_000,
      end: NOONISH - 2 * 60_000,
      durationMs: 6 * 60_000,
      deviceType: "iPhone",
      jeff: false,
    });
    const { writeFile } = await import("fs/promises");
    await writeFile(file, JSON.stringify(raw));
    const report = await listenerReport(NOONISH, { excludeJeff: true });
    assert.equal(report.today.listeners, 2);
    assert.equal(report.today.longest[0]!.deviceType, "Mac");
    assert.ok(report.today.longest.some((row) => row.deviceType === "iPhone"));
  });

});

describe("drop helper", () => {
  it("removes matching sessions", () => {
    const store = emptyStore("s");
    session(store, "t", NOONISH, 40_000, { device: "x", test: true });
    session(store, "r", NOONISH, 40_000, { device: "y" });
    const next = dropSessions(store, (row) => "test" in row && row.test === true);
    assert.equal(next.sessions.length, 1);
    assert.equal(next.sessions[0]!.id, "r");
  });
});
