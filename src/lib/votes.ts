import { mkdir, readFile, rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot, listTracks } from "@/lib/library";
import { trackRole } from "@/lib/library-model";

export type Vote = 1 | -1;
export type VoteChoice = 1 | -1 | 0;

export type VoteStore = {
  votes: Record<string, Record<string, Vote>>;
};

export type SongVoteSummary = {
  id: string;
  title: string;
  likes: number;
  dislikes: number;
  net: number;
};

const MIN_INTERVAL_MS = 200;
const MAX_PER_WINDOW = 40;
const WINDOW_MS = 60_000;

const recentByVisitor = new Map<string, number[]>();

let chain: Promise<unknown> = Promise.resolve();

function lock<T>(fn: () => Promise<T>): Promise<T> {
  const run = chain.then(fn, fn);
  chain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

export function votesPath(root = libraryRoot()) {
  return path.join(root, "votes.json");
}

export function emptyStore(): VoteStore {
  return { votes: {} };
}

export function parseVoteChoice(value: unknown): VoteChoice | null {
  return value === 1 || value === -1 || value === 0 ? value : null;
}

export function currentVote(store: VoteStore, trackId: string, visitorId: string): VoteChoice {
  return store.votes[trackId]?.[visitorId] ?? 0;
}

export function applyVote(
  store: VoteStore,
  trackId: string,
  visitorId: string,
  vote: VoteChoice,
): { store: VoteStore; vote: VoteChoice } {
  const votes: VoteStore["votes"] = { ...store.votes };
  const row = { ...(votes[trackId] ?? {}) };
  if (vote === 0) delete row[visitorId];
  else row[visitorId] = vote;
  if (Object.keys(row).length === 0) delete votes[trackId];
  else votes[trackId] = row;
  return { store: { votes }, vote };
}

export function tallyTrack(store: VoteStore, trackId: string) {
  let likes = 0;
  let dislikes = 0;
  for (const vote of Object.values(store.votes[trackId] ?? {})) {
    if (vote === 1) likes += 1;
    else if (vote === -1) dislikes += 1;
  }
  return { likes, dislikes, net: likes - dislikes };
}

export function summarizeSongs(
  store: VoteStore,
  songs: { id: string; title: string }[],
): SongVoteSummary[] {
  return songs
    .map((song) => ({ id: song.id, title: song.title, ...tallyTrack(store, song.id) }))
    .sort((a, b) => b.net - a.net || b.likes - a.likes || a.title.localeCompare(b.title));
}

/** Library song ids on a music segment. Jingles and host talk are not votable. */
export function votableTrackId(input: {
  kind: string;
  topic: string;
  audioUrl: string | null;
  trackId?: string | null;
}): string | undefined {
  if (input.kind !== "music" || input.topic === "id") return undefined;
  if (input.trackId) return input.trackId;
  const url = input.audioUrl ?? "";
  const prefix = "/api/library/";
  if (!url.startsWith(prefix)) return undefined;
  const id = url.slice(prefix.length).split("?")[0];
  return id || undefined;
}

export function checkVoteRate(
  history: number[],
  now: number,
  opts: { minIntervalMs?: number; maxPerWindow?: number; windowMs?: number } = {},
): { ok: true; history: number[] } | { ok: false; retryAfterSec: number; error: string } {
  const minIntervalMs = opts.minIntervalMs ?? MIN_INTERVAL_MS;
  const maxPerWindow = opts.maxPerWindow ?? MAX_PER_WINDOW;
  const windowMs = opts.windowMs ?? WINDOW_MS;
  const recent = history.filter((stamp) => stamp > now - windowMs);
  if (recent.length >= maxPerWindow) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0]! + windowMs - now) / 1000));
    return { ok: false, retryAfterSec, error: "That's a lot of votes at once. Try again in a moment." };
  }
  const last = recent.at(-1);
  if (last != null && now - last < minIntervalMs) {
    return { ok: false, retryAfterSec: 1, error: "Give that a second, then try again." };
  }
  return { ok: true, history: [...recent, now] };
}

export function allowVote(visitorId: string, now = Date.now()) {
  const result = checkVoteRate(recentByVisitor.get(visitorId) ?? [], now);
  if (!result.ok) return result;
  recentByVisitor.set(visitorId, result.history);
  return result;
}

export function parseStore(raw: unknown): VoteStore {
  if (!raw || typeof raw !== "object") return emptyStore();
  const votes = (raw as { votes?: unknown }).votes;
  if (!votes || typeof votes !== "object") return emptyStore();
  const next: VoteStore["votes"] = {};
  for (const [trackId, row] of Object.entries(votes as Record<string, unknown>)) {
    if (!row || typeof row !== "object") continue;
    const cleaned: Record<string, Vote> = {};
    for (const [visitorId, vote] of Object.entries(row as Record<string, unknown>)) {
      if (vote === 1 || vote === -1) cleaned[visitorId] = vote;
    }
    if (Object.keys(cleaned).length) next[trackId] = cleaned;
  }
  return { votes: next };
}

async function loadStore(root = libraryRoot()): Promise<VoteStore> {
  try {
    const raw = await readFile(votesPath(root), "utf8");
    return parseStore(JSON.parse(raw));
  } catch {
    return emptyStore();
  }
}

async function saveStore(store: VoteStore, root = libraryRoot()) {
  const dir = root;
  await mkdir(dir, { recursive: true });
  const target = votesPath(root);
  const temp = `${target}.tmp`;
  await writeFile(temp, JSON.stringify(store, null, 2));
  await rename(temp, target);
}

export async function songById(trackId: string) {
  const track = (await listTracks()).find((item) => item.id === trackId);
  if (!track || trackRole(track) !== "song") return null;
  return track;
}

export async function recordVote(input: { trackId: string; visitorId: string; vote: VoteChoice }) {
  const track = await songById(input.trackId);
  if (!track) {
    return { ok: false as const, status: 400, error: "That isn't a song you can vote on." };
  }
  return lock(async () => {
    const applied = applyVote(await loadStore(), input.trackId, input.visitorId, input.vote);
    await saveStore(applied.store);
    return { ok: true as const, trackId: input.trackId, vote: applied.vote };
  });
}

export async function listenerVote(trackId: string, visitorId: string) {
  const track = await songById(trackId);
  if (!track) {
    return { ok: false as const, status: 400, error: "That isn't a song you can vote on." };
  }
  const vote = currentVote(await loadStore(), trackId, visitorId);
  return { ok: true as const, trackId, vote };
}

export async function listSongVotes(): Promise<SongVoteSummary[]> {
  const songs = (await listTracks())
    .filter((track) => trackRole(track) === "song")
    .map((track) => ({ id: track.id, title: track.title }));
  return summarizeSongs(await loadStore(), songs);
}
