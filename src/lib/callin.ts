import { execFile } from "child_process";
import { createHash, randomUUID } from "crypto";
import { access, mkdir, readFile, rename, rm, stat, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { parseFile } from "music-metadata";
import {
  CALLIN_LEAD_MS,
  MAX_CALLIN_BYTES,
  MIN_CALLIN_MS,
  TRIM_CALLIN_SECONDS,
  applyAction,
  checkRate,
  cleanCallerName,
  isCallinId,
  markAired,
  pickNextApproved,
  sniffAudio,
  splitExpired,
  type CallinAction,
  type CallinEntry,
} from "@/lib/callin-model";
import { analyzeCallin, type Analyzer } from "@/lib/callin-screen";
import { ffmpegBin } from "@/lib/ffmpeg";
import { libraryRoot } from "@/lib/library";

const exec = promisify(execFile);

// Same serial lock the song library uses: one index writer at a time.
let chain: Promise<unknown> = Promise.resolve();
function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** {libraryRoot}/callins. Sits on the same persistent disk as manifest.json. */
export function callinDir() {
  return path.join(libraryRoot(), "callins");
}

function indexPath() {
  return path.join(callinDir(), "index.json");
}

export function callinFile(id: string) {
  if (!isCallinId(id)) return null;
  return path.join(callinDir(), `${id}.mp3`);
}

async function readIndex(): Promise<CallinEntry[]> {
  try {
    const parsed = JSON.parse(await readFile(indexPath(), "utf8")) as { callins?: CallinEntry[] };
    return Array.isArray(parsed.callins) ? parsed.callins.filter((entry) => isCallinId(entry.id)) : [];
  } catch {
    return [];
  }
}

async function writeIndex(callins: CallinEntry[]) {
  await mkdir(callinDir(), { recursive: true });
  const temp = `${indexPath()}.tmp`;
  await writeFile(temp, JSON.stringify({ callins }, null, 2));
  await rename(temp, indexPath());
}

async function fileExists(file: string) {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

export async function listCallins() {
  const all = await readIndex();
  return [...all].sort((a, b) => b.createdAt - a.createdAt);
}

type Loudness = { input_i?: string; input_tp?: string; input_lra?: string; input_thresh?: string; target_offset?: string };

// Callers are leveled to the same -14 LUFS as the songs, so a phone mic never jumps out
// at the listener. Two passes: measure, then apply a linear gain from the measurement.
async function convertToMp3(input: string, demuxer: string, output: string) {
  const base = [
    "-hide_banner",
    "-nostdin",
    "-protocol_whitelist",
    "file",
    "-f",
    demuxer,
    "-i",
    input,
    "-vn",
    "-t",
    String(TRIM_CALLIN_SECONDS),
  ];
  const lead = "highpass=f=90,";
  const target = "I=-14:TP=-1.5:LRA=11";
  const measured = await exec(
    ffmpegBin(),
    [...base, "-af", `${lead}loudnorm=${target}:print_format=json`, "-f", "null", "-"],
    { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
  );
  const json = /\{[^{}]*"input_i"[^{}]*\}/.exec(measured.stderr)?.[0];
  const stats = json ? (JSON.parse(json) as Loudness) : null;
  const heard = Number(stats?.input_i);
  if (!stats || !Number.isFinite(heard) || heard < -60) throw new CallinError("We couldn't hear anything in that recording.");
  const second =
    `loudnorm=${target}:measured_I=${stats.input_i}:measured_TP=${stats.input_tp}` +
    `:measured_LRA=${stats.input_lra}:measured_thresh=${stats.input_thresh}:offset=${stats.target_offset}:linear=true`;
  // Quiet up front so a late start or encoder delay never clips the first word.
  await exec(
    ffmpegBin(),
    [
      "-y",
      ...base,
      "-af",
      `${lead}${second},alimiter=limit=0.89,adelay=${CALLIN_LEAD_MS}:all=true`,
      "-ac",
      "1",
      "-ar",
      "44100",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "96k",
      output,
    ],
    { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
  );
}

export class CallinError extends Error {}

// Transcription. Swapped out in tests so they never touch the network.
let analyzer: Analyzer = analyzeCallin;
export function setCallinAnalyzer(next: Analyzer | null) {
  analyzer = next ?? analyzeCallin;
}

/** Convert, level and transcribe an upload without storing it. For the admin preview. */
export async function inspectUpload(bytes: Buffer) {
  const kind = sniffAudio(bytes);
  if (!kind) throw new CallinError("That recording's format isn't supported.");
  const dir = callinDir();
  await mkdir(dir, { recursive: true });
  const id = randomUUID();
  const raw = path.join(dir, `${id}.preview-src.${kind.ext}`);
  const temp = path.join(dir, `${id}.preview.mp3`);
  try {
    await writeFile(raw, bytes);
    await convertToMp3(raw, kind.demuxer, temp);
    return await analyzer(temp);
  } finally {
    await rm(raw, { force: true });
    await rm(temp, { force: true });
  }
}

export type SubmitResult =
  | { ok: true; entry: CallinEntry }
  | { ok: false; status: number; error: string; retryAfterSec?: number };

export async function submitCallin(input: {
  bytes: Buffer;
  name: unknown;
  visitorId: string;
  ip: string;
}): Promise<SubmitResult> {
  if (input.bytes.byteLength < 800) return { ok: false, status: 400, error: "That recording was empty. Try again." };
  if (input.bytes.byteLength > MAX_CALLIN_BYTES) {
    return { ok: false, status: 413, error: "That recording is too big. Keep it to 30 seconds." };
  }
  const kind = sniffAudio(input.bytes);
  if (!kind) return { ok: false, status: 415, error: "That recording's format isn't supported." };
  const visitor = hash(input.visitorId);
  const ip = hash(input.ip);
  const now = Date.now();
  // Cheap checks first, so a flood never reaches ffmpeg. Converting happens outside
  // the lock; the limits are checked again, under the lock, when the entry is written.
  const early = checkRate({ entries: await readIndex(), visitor, ip, now });
  if (!early.ok) return early;

  const id = randomUUID();
  const dir = callinDir();
  await mkdir(dir, { recursive: true });
  const raw = path.join(dir, `${id}.upload.${kind.ext}`);
  const target = callinFile(id)!;
  const temp = path.join(dir, `${id}.tmp.mp3`);
  try {
    await writeFile(raw, input.bytes);
    await convertToMp3(raw, kind.demuxer, temp);
    const meta = await parseFile(temp);
    const durationMs = Math.round((meta.format.duration ?? 0) * 1000);
    if (durationMs < MIN_CALLIN_MS + CALLIN_LEAD_MS) {
      throw new CallinError("That was too short. Say a little more.");
    }
    // Every valid recording goes straight to air at the next host break. Transcription only gives the
    // hosts something to react to; if it fails, the call still airs.
    let analysis: Awaited<ReturnType<Analyzer>>;
    try {
      analysis = await analyzer(temp);
    } catch (error) {
      console.error("[radio] call-in transcription failed; airing anyway", error);
      analysis = { transcript: "", verdict: { ok: true } };
    }
    await rename(temp, target);
    const bytes = (await stat(target)).size;
    return await lock(async () => {
      const at = Date.now();
      const { keep, drop } = splitExpired(await readIndex(), at);
      for (const entry of drop) await removeFiles(entry.id);
      const verdict = checkRate({ entries: keep, visitor, ip, now: at });
      if (!verdict.ok) {
        await removeFiles(id);
        return verdict;
      }
      const entry: CallinEntry = {
        id,
        name: cleanCallerName(input.name),
        status: "approved",
        createdAt: at,
        durationMs,
        bytes,
        visitor,
        ip,
        transcript: analysis.transcript,
        approvedAt: at,
      };
      await writeIndex([...keep, entry]);
      return { ok: true as const, entry };
    });
  } catch (error) {
    await removeFiles(id);
    if (error instanceof CallinError) return { ok: false, status: 422, error: error.message };
    console.error("[radio] call-in conversion failed", error);
    return { ok: false, status: 422, error: "We couldn't process that recording. Try again." };
  } finally {
    await rm(raw, { force: true });
    await rm(temp, { force: true });
  }
}

async function removeFiles(id: string) {
  const file = callinFile(id);
  if (file) await rm(file, { force: true });
}

export async function getCallin(id: string) {
  return (await readIndex()).find((entry) => entry.id === id) ?? null;
}

export async function reviewCallin(id: string, action: CallinAction) {
  return lock(async () => {
    const all = await readIndex();
    const index = all.findIndex((entry) => entry.id === id);
    if (index < 0) return { ok: false as const, status: 404, error: "That call-in is gone." };
    const next = applyAction(all[index]!, action, Date.now());
    if (!next) return { ok: false as const, status: 409, error: `Can't ${action} a ${all[index]!.status} call-in.` };
    if (action === "approve" && !(await fileExists(callinFile(id)!))) {
      return { ok: false as const, status: 410, error: "The recording file is missing." };
    }
    all[index] = next;
    await writeIndex(all);
    return { ok: true as const, entry: next };
  });
}

export async function deleteCallin(id: string) {
  return lock(async () => {
    const all = await readIndex();
    if (!all.some((entry) => entry.id === id)) return false;
    await writeIndex(all.filter((entry) => entry.id !== id));
    await removeFiles(id);
    return true;
  });
}

/** The next approved call-in whose recording is still on the disk, or null. */
export async function nextApprovedCallin() {
  const all = await readIndex();
  const usable: CallinEntry[] = [];
  for (const entry of all) {
    if (entry.status === "approved" && (await fileExists(callinFile(entry.id)!))) usable.push(entry);
  }
  return pickNextApproved(usable);
}

export async function markCallinAired(id: string, reaction?: string) {
  return lock(async () => {
    const all = await readIndex();
    const index = all.findIndex((entry) => entry.id === id);
    if (index < 0) return false;
    const next = markAired(all[index]!, Date.now(), reaction);
    if (!next) return false;
    all[index] = next;
    await writeIndex(all);
    return true;
  });
}
