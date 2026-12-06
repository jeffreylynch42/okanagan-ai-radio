import { randomUUID } from "crypto";
import { access, mkdir, readFile, rename, unlink, writeFile } from "fs/promises";
import path from "path";
import { parseBuffer } from "music-metadata";
import { loadConfig } from "@/lib/config";
import {
  cleanVariety,
  looksLikeMp3,
  MAX_TRACK_BYTES,
  MAX_TRACKS,
  moveTrackOrder,
  safeTrackFilename,
  validateTrackFields,
  type LibraryTrack,
  type TrackVariety,
} from "@/lib/library-model";
import { classifyLanguage } from "@/lib/review";
import { resolveVariety } from "@/lib/variety";

export type { LibraryTrack };

export function toAdminTrack(track: LibraryTrack) {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    credit: track.credit,
    description: track.description,
    durationMs: track.durationMs,
    bytes: track.bytes,
    createdAt: track.createdAt,
    role: track.role === "id" ? "id" : "song",
    variety: resolveVariety(track),
  };
}

let chain: Promise<unknown> = Promise.resolve();

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function libraryRoot() {
  const configured = loadConfig().libraryDir;
  return path.resolve(configured || path.join(process.cwd(), "data", "library"));
}

function filesDir() {
  return path.join(libraryRoot(), "files");
}

function manifestPath() {
  return path.join(libraryRoot(), "manifest.json");
}

export function trackFilePath(track: LibraryTrack) {
  const name = safeTrackFilename(track.id);
  if (!name || name !== track.filename) return null;
  const root = path.resolve(filesDir());
  const full = path.resolve(root, name);
  if (!full.startsWith(root + path.sep)) return null;
  return full;
}

async function readManifest(): Promise<LibraryTrack[]> {
  try {
    const raw = await readFile(manifestPath(), "utf8");
    const parsed = JSON.parse(raw) as { tracks?: LibraryTrack[] };
    return Array.isArray(parsed.tracks) ? parsed.tracks : [];
  } catch {
    return [];
  }
}

async function writeManifest(tracks: LibraryTrack[]) {
  const dir = libraryRoot();
  await mkdir(dir, { recursive: true });
  const target = manifestPath();
  const temp = `${target}.tmp`;
  await writeFile(temp, JSON.stringify({ tracks }, null, 2));
  await rename(temp, target);
}

export async function listTracks() {
  return readManifest();
}

export async function libraryBytes() {
  const tracks = await listTracks();
  return tracks.reduce((sum, track) => sum + (track.bytes || 0), 0);
}

export async function addTrack(input: {
  title: string;
  artist: string;
  credit: string;
  description: string;
  bytes: Buffer;
  role?: "song" | "id";
  sourceName?: string;
  variety?: TrackVariety;
}) {
  return lock(async () => {
    const fields = validateTrackFields(input);
    if (!fields.ok) return { ok: false as const, status: 400, error: fields.error };
    const language = classifyLanguage(
      `${fields.value.title} ${fields.value.artist} ${fields.value.credit} ${fields.value.description}`,
    );
    if (language !== "ok") {
      return { ok: false as const, status: 400, error: "That text won't go on air. Rephrase the title or description." };
    }
    if (input.bytes.byteLength > MAX_TRACK_BYTES) {
      return { ok: false as const, status: 413, error: "That MP3 is over 20 MB." };
    }
    if (!looksLikeMp3(input.bytes)) {
      return { ok: false as const, status: 400, error: "That file doesn't look like an MP3." };
    }
    let durationSec = 0;
    try {
      const meta = await parseBuffer(new Uint8Array(input.bytes), {
        mimeType: "audio/mpeg",
        size: input.bytes.byteLength,
      });
      const codec = `${meta.format.codec ?? ""} ${meta.format.container ?? ""}`.toLowerCase();
      if (!codec.includes("mpeg") && !codec.includes("mp3") && !looksLikeMp3(input.bytes)) {
        return { ok: false as const, status: 400, error: "Please upload an MP3." };
      }
      durationSec = meta.format.duration ?? 0;
      if (!durationSec && meta.format.bitrate) {
        durationSec = (input.bytes.byteLength * 8) / meta.format.bitrate;
      }
    } catch {
      return { ok: false as const, status: 400, error: "That file doesn't look like an MP3." };
    }
    if (durationSec < 8 || durationSec > 15 * 60) {
      return { ok: false as const, status: 400, error: "Songs need to be between 8 seconds and 15 minutes." };
    }

    const tracks = await readManifest();
    if (input.sourceName) {
      const existing = tracks.find((track) => track.sourceName === input.sourceName);
      if (existing) return { ok: true as const, track: existing, skipped: true as const };
    }
    if (tracks.length >= MAX_TRACKS) {
      return { ok: false as const, status: 400, error: `The library is full (${MAX_TRACKS} songs). Delete one first.` };
    }
    const id = randomUUID();
    const filename = `${id}.mp3`;
    await mkdir(filesDir(), { recursive: true });
    const full = path.join(filesDir(), filename);
    await writeFile(full, input.bytes);
    const variety = cleanVariety(input.variety);
    const track: LibraryTrack = {
      id,
      filename,
      ...fields.value,
      durationMs: Math.round(durationSec * 1000),
      bytes: input.bytes.byteLength,
      createdAt: Date.now(),
      role: input.role === "id" ? "id" : "song",
      sourceName: input.sourceName,
      ...(variety ? { variety } : {}),
    };
    if (track.role === "id") tracks.push(track);
    else {
      const firstId = tracks.findIndex((item) => item.role === "id");
      if (firstId === -1) tracks.push(track);
      else tracks.splice(firstId, 0, track);
    }
    await writeManifest(tracks);
    return { ok: true as const, track };
  });
}

export async function deleteTrack(id: string) {
  return lock(async () => {
    const tracks = await readManifest();
    const track = tracks.find((item) => item.id === id);
    if (!track) return false;
    const file = trackFilePath(track);
    await writeManifest(tracks.filter((item) => item.id !== id));
    if (file) {
      await unlink(file).catch(() => undefined);
    }
    return true;
  });
}

export async function moveTrack(id: string, direction: "up" | "down") {
  return lock(async () => {
    const tracks = await readManifest();
    const next = moveTrackOrder(tracks, id, direction);
    if (!next) return null;
    await writeManifest(next);
    return next;
  });
}

export async function updateTrack(
  id: string,
  patch: { variety?: TrackVariety | null },
) {
  return lock(async () => {
    const tracks = await readManifest();
    const index = tracks.findIndex((item) => item.id === id);
    if (index < 0) return null;
    const current = tracks[index]!;
    const next: LibraryTrack = { ...current };
    if (patch.variety === null) delete next.variety;
    else if (patch.variety) {
      const variety = cleanVariety(patch.variety);
      if (variety) next.variety = variety;
      else delete next.variety;
    }
    tracks[index] = next;
    await writeManifest(tracks);
    return next;
  });
}

export async function trackExists(track: LibraryTrack) {
  const file = trackFilePath(track);
  if (!file) return false;
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
