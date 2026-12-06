import { createHmac, randomBytes, randomUUID } from "crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "fs";
import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";
import { loadConfig } from "@/lib/config";

export const MIN_SESSION_MS = 30_000;
export const MERGE_GAP_MS = 2 * 60_000;
export const HEARTBEAT_MS = 15_000;

export type DeviceType = "iPhone" | "Android" | "Mac" | "Windows" | "Chromecast" | "other";

export type ListenerSession = {
  id: string;
  device: string;
  start: number;
  end: number;
  durationMs: number;
  deviceType: DeviceType;
  jeff: boolean;
  test?: boolean;
};

export type OpenSession = {
  id: string;
  device: string;
  start: number;
  lastSeen: number;
  connections: number;
  deviceType: DeviceType;
  jeff: boolean;
  test?: boolean;
};

export type ListenerStore = {
  v: 1;
  salt: string;
  jeff: string[];
  open: OpenSession[];
  sessions: ListenerSession[];
};

export type SessionEvent = {
  deviceId: string;
  at: number;
  ua?: string;
  jeff?: boolean;
  test?: boolean;
};

export type PeriodReport = {
  label: string;
  start: number;
  end: number;
  listeners: number;
  hours: number;
  hoursLabel: string;
  longest: {
    id: string;
    deviceType: DeviceType;
    start: number;
    startLabel: string;
    durationMs: number;
    durationLabel: string;
  }[];
  returning: number;
  peak: number;
};

export type ListenersReport = {
  timezone: string;
  excludeJeff: boolean;
  testSessions: number;
  today: PeriodReport;
  last7Days: PeriodReport;
};

const DEVICES: DeviceType[] = ["iPhone", "Android", "Mac", "Windows", "Chromecast", "other"];

let cache: ListenerStore | null = null;
let rootOverride: string | null = null;
let chain: Promise<unknown> = Promise.resolve();
let timer: NodeJS.Timeout | null = null;

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function listenersRoot() {
  return rootOverride ?? path.dirname(libraryRoot());
}

export function listenersPath(root = listenersRoot()) {
  return path.join(root, "listeners.json");
}

export function setListenersRootForTests(root: string | null) {
  stopListenerTracking();
  rootOverride = root;
  cache = null;
  chain = Promise.resolve();
}

export function parseDeviceType(ua: string): DeviceType {
  const s = ua ?? "";
  if (/\bCrKey\b|\bChromecast\b/i.test(s)) return "Chromecast";
  if (/iPhone/i.test(s)) return "iPhone";
  if (/iPad/i.test(s)) return "other";
  if (/Android/i.test(s)) return "Android";
  if (/\bMacintosh\b|Mac OS X|\bMac OS\b/i.test(s)) return "Mac";
  if (/Windows/i.test(s)) return "Windows";
  return "other";
}

export function hashDevice(deviceId: string, salt: string) {
  return createHmac("sha256", salt).update(deviceId).digest("hex").slice(0, 32);
}

export function emptyStore(salt = randomBytes(32).toString("hex")): ListenerStore {
  return { v: 1, salt, jeff: [], open: [], sessions: [] };
}

function isDeviceType(value: unknown): value is DeviceType {
  return typeof value === "string" && DEVICES.includes(value as DeviceType);
}

function asSession(value: unknown): ListenerSession | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.device !== "string") return null;
  if (typeof row.start !== "number" || typeof row.end !== "number") return null;
  if (!isDeviceType(row.deviceType)) return null;
  const durationMs =
    typeof row.durationMs === "number" ? row.durationMs : Math.max(0, row.end - row.start);
  return {
    id: row.id,
    device: row.device,
    start: row.start,
    end: row.end,
    durationMs,
    deviceType: row.deviceType,
    jeff: row.jeff === true,
    test: row.test === true ? true : undefined,
  };
}

function asOpen(value: unknown): OpenSession | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || typeof row.device !== "string") return null;
  if (typeof row.start !== "number" || typeof row.lastSeen !== "number") return null;
  if (!isDeviceType(row.deviceType)) return null;
  const connections = typeof row.connections === "number" ? Math.max(0, row.connections) : 0;
  return {
    id: row.id,
    device: row.device,
    start: row.start,
    lastSeen: row.lastSeen,
    connections,
    deviceType: row.deviceType,
    jeff: row.jeff === true,
    test: row.test === true ? true : undefined,
  };
}

export function parseStore(value: unknown): ListenerStore {
  const store = emptyStore();
  if (!value || typeof value !== "object") return store;
  const raw = value as Record<string, unknown>;
  if (typeof raw.salt === "string" && raw.salt.length >= 16) store.salt = raw.salt;
  if (Array.isArray(raw.jeff)) {
    store.jeff = raw.jeff.filter((item): item is string => typeof item === "string" && item.length > 0);
  }
  if (Array.isArray(raw.open)) store.open = raw.open.map(asOpen).filter((row): row is OpenSession => Boolean(row));
  if (Array.isArray(raw.sessions)) {
    store.sessions = raw.sessions.map(asSession).filter((row): row is ListenerSession => Boolean(row));
  }
  return store;
}

export function vancouverDate(ms: number, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(ms));
}

export function addDateKey(dateKey: string, days: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const utc = Date.UTC(year!, month! - 1, day! + days);
  const stamp = new Date(utc);
  const y = stamp.getUTCFullYear();
  const m = String(stamp.getUTCMonth() + 1).padStart(2, "0");
  const d = String(stamp.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function startOfZoneDay(dateKey: string, timeZone: string) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = (ms: number) => {
    const bag: Record<string, string> = {};
    for (const part of fmt.formatToParts(new Date(ms))) {
      if (part.type !== "literal") bag[part.type] = part.value;
    }
    return bag;
  };
  let utc = Date.UTC(year!, month! - 1, day!, 0, 0, 0);
  for (let i = 0; i < 4; i += 1) {
    const bag = parts(utc);
    const asUtc = Date.UTC(+bag.year!, +bag.month! - 1, +bag.day!, +bag.hour!, +bag.minute!, +bag.second!);
    utc += Date.UTC(year!, month! - 1, day!, 0, 0, 0) - asUtc;
  }
  return utc;
}

export function durationLabel(ms: number) {
  const totalMin = Math.max(0, Math.round(ms / 60_000));
  if (totalMin < 1) return `${Math.max(0, Math.round(ms / 1000))}s`;
  const hours = Math.floor(totalMin / 60);
  const minutes = totalMin % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return hours === 1 ? "1 hour" : `${hours} hours`;
  return `${hours} h ${minutes} min`;
}

export function hoursLabel(ms: number) {
  const hours = ms / 3_600_000;
  if (hours < 0.05) return durationLabel(ms);
  if (hours < 10) return `${hours.toFixed(1)} hours`;
  return `${Math.round(hours)} hours`;
}

export function startLabel(ms: number, timeZone: string) {
  return new Date(ms).toLocaleString("en-CA", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

function rangeLabel(start: number, end: number, timeZone: string) {
  const a = new Date(start).toLocaleString("en-CA", { timeZone, month: "short", day: "numeric" });
  const b = new Date(end - 1).toLocaleString("en-CA", { timeZone, month: "short", day: "numeric" });
  return a === b ? a : `${a}–${b}`;
}

function overlapMs(start: number, end: number, winStart: number, winEnd: number) {
  return Math.max(0, Math.min(end, winEnd) - Math.max(start, winStart));
}

function closeOpen(row: OpenSession, at: number): ListenerSession {
  const end = row.connections > 0 ? Math.max(at, row.lastSeen, row.start) : Math.max(row.start, row.lastSeen);
  return {
    id: row.id,
    device: row.device,
    start: row.start,
    end,
    durationMs: Math.max(0, end - row.start),
    deviceType: row.deviceType,
    jeff: row.jeff,
    test: row.test,
  };
}

function keepSession(session: ListenerSession, minMs = MIN_SESSION_MS) {
  return session.durationMs >= minMs;
}

export function applyStart(store: ListenerStore, event: SessionEvent): ListenerStore {
  const device = hashDevice(event.deviceId, store.salt);
  const deviceType = parseDeviceType(event.ua ?? "");
  const jeff = event.jeff === true || store.jeff.includes(device);
  const test = event.test === true;
  const jeffList = jeff && !test && !store.jeff.includes(device) ? [...store.jeff, device] : store.jeff;

  const open = store.open.find((row) => row.device === device);
  if (open) {
    open.connections += 1;
    open.lastSeen = event.at;
    if (jeff) open.jeff = true;
    if (test) open.test = true;
    return { ...store, jeff: jeffList, open: [...store.open] };
  }

  const recent = store.sessions
    .filter((row) => row.device === device && event.at - row.end <= MERGE_GAP_MS && event.at >= row.end)
    .sort((a, b) => b.end - a.end)[0];
  if (recent) {
    const resumed: OpenSession = {
      id: recent.id,
      device,
      start: recent.start,
      lastSeen: event.at,
      connections: 1,
      deviceType: recent.deviceType === "other" ? deviceType : recent.deviceType,
      jeff: recent.jeff || jeff,
      test: recent.test || test ? true : undefined,
    };
    return {
      ...store,
      jeff: jeffList,
      open: [...store.open, resumed],
      sessions: store.sessions.filter((row) => row.id !== recent.id),
    };
  }

  return {
    ...store,
    jeff: jeffList,
    open: [
      ...store.open,
      {
        id: randomUUID(),
        device,
        start: event.at,
        lastSeen: event.at,
        connections: 1,
        deviceType,
        jeff,
        test: test ? true : undefined,
      },
    ],
  };
}

export function applyStop(store: ListenerStore, event: SessionEvent): ListenerStore {
  const device = hashDevice(event.deviceId, store.salt);
  const open = store.open.find((row) => row.device === device);
  if (!open) return store;
  open.connections = Math.max(0, open.connections - 1);
  open.lastSeen = event.at;
  if (event.jeff) open.jeff = true;
  return { ...store, open: [...store.open] };
}

export function heartbeatOpen(store: ListenerStore, at: number): ListenerStore {
  let changed = false;
  const open = store.open.map((row) => {
    if (row.connections <= 0) return row;
    changed = true;
    return { ...row, lastSeen: at };
  });
  return changed ? { ...store, open } : store;
}

export function finalizeStale(
  store: ListenerStore,
  at: number,
  gapMs = MERGE_GAP_MS,
  minMs = MIN_SESSION_MS,
): ListenerStore {
  const keptOpen: OpenSession[] = [];
  const extra: ListenerSession[] = [];
  for (const row of store.open) {
    if (row.connections > 0 || at - row.lastSeen < gapMs) {
      keptOpen.push(row);
      continue;
    }
    const closed = closeOpen(row, row.lastSeen);
    if (keepSession(closed, minMs)) extra.push(closed);
  }
  if (extra.length === 0 && keptOpen.length === store.open.length) return store;
  return { ...store, open: keptOpen, sessions: [...store.sessions, ...extra] };
}

export function parkOpen(store: ListenerStore, at: number): ListenerStore {
  const open = store.open.map((row) => ({
    ...row,
    connections: 0,
    lastSeen: row.connections > 0 ? at : row.lastSeen,
  }));
  return { ...store, open };
}

export function markJeffHash(store: ListenerStore, deviceId: string): ListenerStore {
  const device = hashDevice(deviceId, store.salt);
  const jeff = store.jeff.includes(device) ? store.jeff : [...store.jeff, device];
  const open = store.open.map((row) => (row.device === device ? { ...row, jeff: true } : row));
  const sessions = store.sessions.map((row) => (row.device === device ? { ...row, jeff: true } : row));
  return { ...store, jeff, open, sessions };
}

export function dropSessions(
  store: ListenerStore,
  pred: (row: ListenerSession | OpenSession) => boolean,
): ListenerStore {
  return {
    ...store,
    open: store.open.filter((row) => !pred(row)),
    sessions: store.sessions.filter((row) => !pred(row)),
  };
}

function visible(row: { jeff: boolean; test?: boolean }, opts: { excludeJeff: boolean; includeTest?: boolean }) {
  if (row.test && !opts.includeTest) return false;
  if (opts.excludeJeff && row.jeff) return false;
  return true;
}

function effectiveSessions(
  store: ListenerStore,
  at: number,
  opts: { excludeJeff: boolean; includeTest?: boolean },
  minMs = MIN_SESSION_MS,
): ListenerSession[] {
  const closed = store.sessions.filter((row) => visible(row, opts));
  const open = store.open
    .map((row) => closeOpen(row, Math.max(at, row.lastSeen)))
    .filter((row) => visible(row, opts) && keepSession(row, minMs));
  return [...closed, ...open];
}

export function peakSimultaneous(sessions: ListenerSession[], winStart: number, winEnd: number) {
  const points: { at: number; delta: number }[] = [];
  for (const row of sessions) {
    const start = Math.max(row.start, winStart);
    const end = Math.min(row.end, winEnd);
    if (end <= start) continue;
    points.push({ at: start, delta: 1 });
    points.push({ at: end, delta: -1 });
  }
  points.sort((a, b) => a.at - b.at || a.delta - b.delta);
  let current = 0;
  let peak = 0;
  for (const point of points) {
    current += point.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

export function summarizePeriod(
  sessions: ListenerSession[],
  allForReturning: ListenerSession[],
  winStart: number,
  winEnd: number,
  timeZone: string,
  label: string,
): PeriodReport {
  const inWindow = sessions.filter((row) => overlapMs(row.start, row.end, winStart, winEnd) > 0);
  const devices = new Set(inWindow.map((row) => row.device));
  let listened = 0;
  for (const row of inWindow) listened += overlapMs(row.start, row.end, winStart, winEnd);

  const daysByDevice = new Map<string, Set<string>>();
  for (const row of allForReturning) {
    let cursor = vancouverDate(row.start, timeZone);
    const last = vancouverDate(row.end, timeZone);
    // A session can span midnight; count each calendar day it covers.
    for (let i = 0; i < 14; i += 1) {
      const set = daysByDevice.get(row.device) ?? new Set<string>();
      set.add(cursor);
      daysByDevice.set(row.device, set);
      if (cursor === last) break;
      cursor = addDateKey(cursor, 1);
    }
  }
  let returning = 0;
  for (const device of devices) {
    if ((daysByDevice.get(device)?.size ?? 0) >= 2) returning += 1;
  }

  const longest = [...inWindow]
    .sort((a, b) => b.durationMs - a.durationMs || a.start - b.start)
    .slice(0, 5)
    .map((row) => ({
      id: row.id,
      deviceType: row.deviceType,
      start: row.start,
      startLabel: startLabel(row.start, timeZone),
      durationMs: row.durationMs,
      durationLabel: durationLabel(row.durationMs),
    }));

  return {
    label,
    start: winStart,
    end: winEnd,
    listeners: devices.size,
    hours: Math.round((listened / 3_600_000) * 10) / 10,
    hoursLabel: hoursLabel(listened),
    longest,
    returning,
    peak: peakSimultaneous(inWindow, winStart, winEnd),
  };
}

export function buildReport(
  store: ListenerStore,
  at: number,
  opts: { excludeJeff: boolean; includeTest?: boolean; timeZone?: string },
): ListenersReport {
  const timeZone = opts.timeZone || "America/Vancouver";
  const sessions = effectiveSessions(store, at, opts);
  const returningPool = effectiveSessions(store, at, opts, 0).filter((row) =>
    visible(row, { excludeJeff: opts.excludeJeff, includeTest: opts.includeTest }),
  );
  const todayKey = vancouverDate(at, timeZone);
  const todayStart = startOfZoneDay(todayKey, timeZone);
  const weekStart = startOfZoneDay(addDateKey(todayKey, -6), timeZone);
  const testSessions = [...store.sessions, ...store.open].filter((row) => row.test === true).length;
  return {
    timezone: timeZone,
    excludeJeff: opts.excludeJeff,
    testSessions,
    today: summarizePeriod(sessions, returningPool, todayStart, at, timeZone, "Today"),
    last7Days: summarizePeriod(sessions, returningPool, weekStart, at, timeZone, `Last 7 days (${rangeLabel(weekStart, at, timeZone)})`),
  };
}

async function readStore(): Promise<ListenerStore> {
  if (cache) return cache;
  try {
    const raw = await readFile(listenersPath(), "utf8");
    cache = parseStore(JSON.parse(raw) as unknown);
  } catch {
    cache = emptyStore();
  }
  return cache;
}

function readStoreSync(): ListenerStore {
  if (cache) return cache;
  try {
    cache = parseStore(JSON.parse(readFileSync(listenersPath(), "utf8")) as unknown);
  } catch {
    cache = emptyStore();
  }
  return cache;
}

async function writeStore(store: ListenerStore) {
  cache = store;
  const file = listenersPath();
  const temp = `${file}.tmp`;
  mkdirSync(path.dirname(file), { recursive: true });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(temp, JSON.stringify(store));
  await rename(temp, file);
}

function writeStoreSync(store: ListenerStore) {
  cache = store;
  const file = listenersPath();
  const temp = `${file}.tmp`;
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(temp, JSON.stringify(store));
  renameSync(temp, file);
}

async function mutate(fn: (store: ListenerStore) => ListenerStore) {
  const next = fn(await readStore());
  await writeStore(next);
  return next;
}

export function startListening(event: SessionEvent) {
  return lock(() => mutate((store) => applyStart(store, event)));
}

export function stopListening(event: SessionEvent) {
  return lock(() => mutate((store) => applyStop(store, event)));
}

export function rememberJeffDevice(deviceId: string) {
  return lock(() => mutate((store) => markJeffHash(store, deviceId)));
}

export function listenerReport(at = Date.now(), opts: { excludeJeff?: boolean; includeTest?: boolean } = {}) {
  const timeZone = loadConfig().timezone || "America/Vancouver";
  return lock(async () => {
    const store = finalizeStale(heartbeatOpen(await readStore(), at), at);
    await writeStore(store);
    return buildReport(store, at, {
      excludeJeff: opts.excludeJeff !== false,
      includeTest: opts.includeTest === true,
      timeZone,
    });
  });
}

export function deleteTestSessions() {
  return lock(() => mutate((store) => dropSessions(store, (row) => row.test === true)));
}

export async function recoverListenerSessions(at = Date.now()) {
  await lock(() => mutate((store) => finalizeStale(parkOpen(store, at), at)));
  startListenerTracking();
}

export function parkListenerSessionsSync(at = Date.now()) {
  stopListenerTracking();
  if (!existsSync(listenersPath()) && !cache) return;
  const store = parkOpen(readStoreSync(), at);
  writeStoreSync(store);
}

export function startListenerTracking() {
  if (timer) return;
  timer = setInterval(() => {
    const at = Date.now();
    void lock(() => mutate((store) => finalizeStale(heartbeatOpen(store, at), at)));
  }, HEARTBEAT_MS);
  timer.unref?.();
}

export function stopListenerTracking() {
  if (timer) clearInterval(timer);
  timer = null;
}
