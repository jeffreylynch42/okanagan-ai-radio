import { stationSettingsModule } from "@/lib/station-settings-bridge";
import { creditSoloScript, duoLeadForTurn, leadDuoTurns, soloRoleForTurn } from "@/lib/host-balance";
import { randomUUID } from "crypto";
import { mkdirSync, readFileSync, existsSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { analyzeCallin } from "@/lib/callin-screen";
import { callinFile, markCallinAired, nextApprovedCallin } from "@/lib/callin";
import { callinIntro, callinThanks, type CallinEntry } from "@/lib/callin-model";
import { loadConfig } from "@/lib/config";
import { emptyBrief, fetchBrief } from "@/lib/content";
import { FALLBACK_TRACKS, fallbackCredits, type FallbackTrack } from "@/lib/fallback-music";
import { libraryRoot, listTracks, trackExists, trackFilePath, type LibraryTrack } from "@/lib/library";
import { maybeRewrite } from "@/lib/llm";
import { reviewSubmission } from "@/lib/review";
import { researchTopic } from "@/lib/research";
import { emptyBag, songFamily, takeFromBag, type TrackBag } from "@/lib/rotation";
import { resolveVariety, type TrackVariety } from "@/lib/variety";
import { listSongVotes } from "@/lib/votes";
import {
  cleanDescription,
  mentionsHost,
  nextBanterTheme,
  shouldMentionHost,
  writeFallbackIntro,
  writeLibraryIntro,
  writeRequestReadout,
  writeRequestScript,
  writeTalk,
  type BanterTheme,
  type ScriptContext,
} from "@/lib/script";
import { loadAired, markAired, saveAired, type AiredLog } from "@/lib/aired";
import { pickUpdate } from "@/lib/updates";
import { availableVoice, estimateSpeechMs, mediaPath, synthesize, synthesizeDialogue, type VoiceRole } from "@/lib/tts";
import { composeStoryText } from "@/lib/desk";
import { storyDetailSentences } from "@/lib/news-detail";
import { loadTaglineLastSaid, saveTaglineLastSaid, taglineDue } from "@/lib/tagline";
import { newsBreakParts, newsStructureProblems, writeNewsReactions, type NewsBreakParts } from "@/lib/news-break";
import { banterMentionsHost, cohostOpener, banterScript, fallbackCallinReaction, fallbackRequestReaction, withCohostOpener, withCohostOpenerText, writeCallinReaction, writeRequestReaction, type Speaker, type Turn } from "@/lib/banter";
import { spokenClock } from "@/lib/time";
import {
  loadVoteReminderState,
  pickVoteReminderLine,
  saveVoteReminderState,
  voteReminderDue,
  type VoteReminderState,
} from "@/lib/vote-reminder";
import { fetchQuirkyStories, storyUsed, topicParts, usedMark } from "@/lib/quirky";
import { writeTopicSegment } from "@/lib/callin-topic";
import { loadTopicState, saveTopicState, topicDue, TOPIC_RETRY_MS, type TopicState } from "@/lib/callin-topic-state";
import type { ContentBrief, Story, PublicSegment, PublicState, PublicTrack } from "@/lib/types";
import { votableTrackId } from "@/lib/votes";
import { startListening, stopListening, type SessionEvent } from "@/lib/listeners";
import {
  afterSponsorAired,
  loadSponsorState,
  pickSponsorRead,
  saveSponsorState,
  sponsorDue,
  sponsorScript,
  type SponsorState,
} from "@/lib/sponsors";

// Music first (Jeff, Dec 18 2026: "don't have them talk that much"): 3 or 4 songs play straight,
// then one short host break. Songs no longer get a spoken intro, so each run is uninterrupted.
export const ROTATION = ["song", "song", "song", "update", "song", "song", "song", "song", "update"] as const;
const VERSION = 8;
// Jeff, Dec 18 2026: "Their banter is bad, so only do banter when people call in or there's
// something very minor to do some banter about." Ordinary breaks are solo; a short two-host
// exchange is only for listener call-ins and listener requests.
export const DUO_ON_ORDINARY_BREAKS = false;
// Clip-mode players poll while audible. Stream listeners drop as soon as the socket closes.
const LISTENER_TTL_MS = 60_000;
// A host break that already went by unheard (after a restart) is not generated. This is the
// length the schedule books for it so the clock keeps running.
const SKIPPED_TALK_MS = 40_000;
// While nobody listens no speech is generated; a station ID plays after this many songs.
const IDLE_ID_EVERY = 5;
const MAX_CATCHUP_MS = 7 * 24 * 3600_000;
const MAX_CATCHUP_STEPS = 8000;
// How far past the wall clock the schedule is kept booked.
const BOOK_AHEAD_MS = 50_000;
// Booked audio past the wall clock that lets the broadcast read on without waiting for a fill.
const LIVE_COVER_MS = 25_000;

type TalkTopic = "id" | "weather" | "news" | "events" | "banter" | "request" | "update";

type Choice = {
  origin: "library" | "fallback";
  title: string;
  artist: string;
  credit: string;
  description: string;
  audioUrl: string;
  durationMs: number;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
};

type Segment = {
  id: string;
  kind: "talk" | "music";
  topic: string;
  title: string;
  script: string | null;
  audioUrl: string | null;
  startTime: number;
  durationMs: number;
  track: PublicTrack | null;
  stories: { title: string; url: string; source: string }[];
  request: { id: string; name: string; text: string } | null;
  // A break that aired while nobody was listening. Booked on the clock, never spoken.
  skipped?: boolean;
};

type Persisted = {
  v: 1;
  segments: Segment[];
  rotationIndex: number;
  bag: TrackBag;
  recentSongFamilies: string[];
  recentVarieties?: TrackVariety[];
  lastBanterTheme: BanterTheme | null;
  jingleIndex: number;
  fallbackIndex: number;
  lastSongTitle?: string | null;
};

function statePath() {
  return path.join(path.dirname(libraryRoot()), "schedule.json");
}

function requestsPath() {
  return path.join(path.dirname(libraryRoot()), "requests.json");
}

type ListenerRequest = {
  id: string;
  name: string;
  text: string;
  visitorId: string;
  createdAt: number;
  status: "queued" | "on-air" | "played";
};

// Longest the hosts get to write and record a call-in reaction before the written-in-code
// two-host reaction (which names the caller and what they said) airs instead.
const CALLIN_REACTION_BUDGET_MS = 24_000;
const REQUEST_REACTION_BUDGET_MS = 20_000;
// broadcast.ts reads up to MAX_AHEAD_MS (19 s) ahead of the wall clock. Only splice a new
// listener submission ahead of a future segment that is still comfortably past that read head.
export const SPLICE_GUARD_MS = 24_000;

export type PendingSubmission =
  | { kind: "request"; request: ListenerRequest }
  | { kind: "callin"; callin: CallinEntry };

/** Choose the earliest waiting listener submission (FIFO across typed requests and voice call-ins). */
export function pickNextSubmission(
  request: ListenerRequest | null | undefined,
  callin: CallinEntry | null | undefined,
): PendingSubmission | null {
  if (request && callin) {
    const callinAt = callin.approvedAt ?? callin.createdAt;
    return request.createdAt <= callinAt ? { kind: "request", request } : { kind: "callin", callin };
  }
  if (request) return { kind: "request", request };
  if (callin) return { kind: "callin", callin };
  return null;
}

function isSubmissionSegment(segment: { topic: string }) {
  return segment.topic === "request" || segment.topic === "callin";
}

/** First future non-submission segment still safely ahead of the broadcast encoder's read cursor. */
export function findSpliceIndex<T extends { startTime: number; topic: string }>(
  segments: readonly T[],
  now: number,
  guardMs = SPLICE_GUARD_MS,
): number {
  return segments.findIndex((seg) => seg.startTime > now + guardMs && !isSubmissionSegment(seg));
}

/**
 * Insert listener submission segment(s) ahead of the earliest safe future non-submission segment,
 * shifting subsequent segments forward so the timeline stays continuous with zero dead air or
 * overlap. If no future segment is safely past guardMs, appends cleanly at the end of the timeline.
 */
export function spliceSubmissions<T extends { startTime: number; durationMs: number; topic: string }>(
  segments: readonly T[],
  inserted: readonly T[],
  now: number,
  guardMs = SPLICE_GUARD_MS,
): { segments: T[]; spliced: boolean } {
  if (!inserted.length) return { segments: [...segments], spliced: false };
  const index = findSpliceIndex(segments, now, guardMs);
  const retime = (items: readonly T[], startAt: number): T[] => {
    let cursor = startAt;
    return items.map((item) => {
      const next = { ...item, startTime: cursor };
      cursor += item.durationMs;
      return next;
    });
  };
  if (index >= 0) {
    const insertAt = segments[index]!.startTime;
    const timed = retime(inserted, insertAt);
    const totalMs = timed.reduce((sum, item) => sum + item.durationMs, 0);
    const before = segments.slice(0, index);
    const after = segments.slice(index).map((item) => ({ ...item, startTime: item.startTime + totalMs }));
    return { segments: [...before, ...timed, ...after], spliced: true };
  }
  const last = segments.at(-1);
  const endAt = last ? last.startTime + last.durationMs : now;
  const timed = retime(inserted, Math.max(endAt, now));
  return { segments: [...segments, ...timed], spliced: false };
}

class Station {
  private segments: Segment[] = [];
  private rotationIndex = 0;
  private bag: TrackBag = emptyBag();
  private persistTimer: NodeJS.Timeout | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private recentSongFamilies: string[] = [];
  private recentVarieties: TrackVariety[] = [];
  private lastBanterTheme: BanterTheme | null = null;
  private lastHostMentioned = false;
  private hostPhraseIndex = 0;
  private jingleIndex = 0;
  private fallbackIndex = 0;
  private aired: AiredLog = loadAired();
  // When Jamie last said her tagline on air (persisted in jamie-tagline.json).
  private taglineLastSaid: number | null = loadTaglineLastSaid();
  private requests: ListenerRequest[] = [];
  private requestsChain: Promise<unknown> = Promise.resolve();
  private recent: ListenerRequest[] = [];
  private hits = new Map<string, number[]>();
  private listeners = new Map<string, number>();
  private brief: ContentBrief | null = null;
  private briefPromise: Promise<ContentBrief> | null = null;
  private gate: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private lastEngine: PublicState["voice"] | null = null;
  private streamListeners = new Map<string, number>();
  private idleCount = 0;
  private updateCount = 0;
  private duoCount = 0;
  // Counts solo host breaks so Host 1 and Host 2 take turns reading them.
  private soloTurn = 0;
  // The host chosen for the solo break being written, so the script is written in that host's name.
  private pendingSoloRole: VoiceRole | null = null;

  private peekSoloRole(): VoiceRole {
    if (!this.pendingSoloRole) this.pendingSoloRole = soloRoleForTurn(this.soloTurn, loadConfig().banterEnabled);
    return this.pendingSoloRole;
  }

  // Name of the host who will read the solo break being written.
  private soloSpeakerName() {
    const config = loadConfig();
    return this.peekSoloRole() === "cohost" ? config.cohostName : config.hostName;
  }

  // Two equal co-hosts: Host 1 and Host 2 take turns leading the two-host segments.
  private duoLeadTurn = 0;
  private leadDuo<T extends { speaker: VoiceRole; text: string }>(turns: T[]): T[] {
    const lead = duoLeadForTurn(this.duoLeadTurn++);
    const led = leadDuoTurns(turns, lead, cohostOpener());
    const config = loadConfig();
    console.log(`[radio] two-host segment led by ${lead === "cohost" ? config.cohostName : config.hostName}`);
    return led;
  }

  private async speakSolo(script: string, at: number): Promise<{ audioUrl: string | null; durationMs: number; script: string; role: VoiceRole }> {
    const config = loadConfig();
    const role = this.peekSoloRole();
    this.soloTurn += 1;
    this.pendingSoloRole = null;
    let text = creditSoloScript(script, role, config.hostName, config.cohostName);
    // A solo break read by the co-host carries his tagline only when it is due.
    const tagline = role === "cohost" && taglineDue(this.taglineLastSaid, at, config.timezone);
    if (role === "cohost") text = withCohostOpenerText(text, tagline);
    const spoken = await this.speak(text, role);
    if (tagline && spoken.audioUrl) this.recordTagline(at);
    console.log(`[radio] solo break read by ${role === "cohost" ? config.cohostName : config.hostName}`);
    return { ...spoken, script: text, role };
  }
  // Vote reminders: when one last aired and which line it was (persisted in vote-reminder.json).
  private voteReminder: VoteReminderState = loadVoteReminderState();
  // Call-in topic segments: last aired time and stories already used (persisted in callin-topic.json).
  private topicState: TopicState = loadTopicState();
  private topicLastTryAt = 0;
  private topicInviteIndex = 0;
  // Sponsor ad reads: songs since the last read, rotation bag (persisted in sponsors.json).
  private sponsors: SponsorState = loadSponsorState();


  start() {
    if (this.timer) return;
    this.load();
    void availableVoice().then((voice) => {
      if (!this.lastEngine) this.lastEngine = voice;
    });
    // The schedule is kept filled around the clock, with or without listeners.
    this.timer = setInterval(() => {
      void this.enqueue(() => this.fill());
    }, 1000);
    void this.enqueue(() => this.fill());
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private pruneListeners(now = Date.now()) {
    for (const [key, seen] of this.listeners) {
      if (now - seen > LISTENER_TTL_MS) this.listeners.delete(key);
    }
  }

  private hasAudience() {
    this.pruneListeners();
    this.pruneStreamListeners();
    return this.listeners.size > 0 || this.streamListeners.size > 0;
  }

  private audienceCount() {
    this.pruneListeners();
    this.pruneStreamListeners();
    const ids = new Set([...this.listeners.keys(), ...this.streamListeners.keys()]);
    return ids.size;
  }

  private pruneStreamListeners() {
    // Stream entries are removed when the socket closes. Do not TTL-prune an open stream.
  }

  addStreamListener(id: string, countable = false, meta?: Omit<SessionEvent, "deviceId" | "at">) {
    if (countable) this.streamListeners.set(id, Date.now());
    if (countable) {
      void startListening({ deviceId: id, at: Date.now(), ...meta }).catch((error) => {
        console.error("[radio] listener start failed", error);
      });
      void this.enqueue(() => this.fill());
    }
    return () => {
      this.streamListeners.delete(id);
      if (countable) {
        void stopListening({ deviceId: id, at: Date.now(), jeff: meta?.jeff, test: meta?.test }).catch((error) => {
          console.error("[radio] listener stop failed", error);
        });
      }
    };
  }

  async ensureLive() {
    const pending = this.enqueue(() => this.fill());
    // The broadcast only waits when the timeline does not yet reach past its read position, so
    // a slow break being written in the background never holds up audio that is already booked.
    if (this.scheduledUntil() - Date.now() > LIVE_COVER_MS) {
      pending.catch((error: unknown) => console.error("[radio] fill failed", error));
      return;
    }
    await pending;
  }

  // What belongs on the air at timeline moment `at`. The broadcast reads ahead of
  // the wall clock, so it asks about its own position, never about "now".
  async liveCue(at = Date.now()): Promise<LiveCue> {
    this.prune(Date.now());
    const current = this.current(at);
    if (!current) {
      const until = Math.max(at + 250, this.scheduledUntil() || at + 250);
      return {
        kind: "silence",
        id: null,
        topic: "silence",
        title: "",
        file: null,
        offsetMs: 0,
        remainingMs: until - at,
        endTime: until,
      };
    }
    const file = current.audioUrl ? await resolveAudioUrl(current.audioUrl) : null;
    const endTime = current.startTime + current.durationMs;
    return {
      kind: current.audioUrl && file ? current.kind : "silence",
      id: current.id,
      topic: current.topic,
      title: current.title,
      file,
      offsetMs: Math.max(0, at - current.startTime),
      remainingMs: Math.max(0, endTime - at),
      endTime,
    };
  }

  private load() {
    try {
      const file = statePath();
      if (!existsSync(file)) {
        this.restoreRequests([]);
        return;
      }
      const saved = JSON.parse(readFileSync(file, "utf8")) as Persisted;
      if (saved.v !== 1 || !Array.isArray(saved.segments)) {
        this.restoreRequests([]);
        return;
      }
      const now = Date.now();
      const kept: Segment[] = [];
      for (const segment of saved.segments) {
        const end = segment.startTime + segment.durationMs;
        const media = segment.audioUrl?.startsWith("/api/media/")
          ? mediaPath(segment.audioUrl.slice("/api/media/".length))
          : null;
        // Spoken clips live on the disk. If one is gone, drop it and everything after it.
        if (end > now && segment.audioUrl?.startsWith("/api/media/") && (!media || !existsSync(media))) break;
        kept.push(segment);
      }
      this.segments = kept;
      this.rotationIndex = saved.rotationIndex ?? 0;
      this.bag = saved.bag ?? emptyBag();
      this.recentSongFamilies = saved.recentSongFamilies ?? [];
      this.recentVarieties = saved.recentVarieties ?? [];
      this.lastBanterTheme = saved.lastBanterTheme ?? null;
      this.jingleIndex = saved.jingleIndex ?? 0;
      this.fallbackIndex = saved.fallbackIndex ?? 0;
      this.aired = loadAired();
      if (saved.lastSongTitle) this.aired.lastSongTitle = saved.lastSongTitle;
      this.restoreRequests(kept);
      console.log(`[radio] schedule restored: ${kept.length} segments, runs to ${new Date(this.scheduledUntil()).toISOString()}`);
    } catch (error) {
      console.error("[radio] could not restore schedule", error);
      this.restoreRequests([]);
    }
  }

  // Typed "Ask the host" messages live on the persistent disk, so a restart or deploy does not lose them.
  private restoreRequests(kept: Segment[]) {
    try {
      const file = requestsPath();
      if (!existsSync(file)) return;
      const saved = JSON.parse(readFileSync(file, "utf8")) as { requests?: ListenerRequest[] };
      if (!Array.isArray(saved.requests)) return;
      const scheduled = new Set(kept.filter((segment) => segment.request).map((segment) => segment.request!.id));
      this.requests = saved.requests
        .filter((item) => item && typeof item.id === "string" && typeof item.text === "string")
        .filter((item) => item.status === "queued" || item.status === "on-air")
        // A message booked into a break that did not survive the restart goes back in line.
        .map((item) => (item.status === "on-air" && !scheduled.has(item.id) ? { ...item, status: "queued" as const } : item))
        .filter((item) => item.status === "queued" || scheduled.has(item.id));
    } catch (error) {
      console.error("[radio] could not restore requests", error);
    }
  }

  private saveRequests() {
    const body = JSON.stringify({
      requests: this.requests.filter((item) => item.status === "queued" || item.status === "on-air"),
    });
    this.requestsChain = this.requestsChain.then(async () => {
      try {
        mkdirSync(path.dirname(requestsPath()), { recursive: true });
        await writeFile(`${requestsPath()}.tmp`, body);
        await rename(`${requestsPath()}.tmp`, requestsPath());
      } catch (error) {
        console.error("[radio] could not save requests", error);
      }
    });
  }

  private persistNow() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    const body: Persisted = {
      v: 1,
      segments: this.segments,
      rotationIndex: this.rotationIndex,
      bag: this.bag,
      recentSongFamilies: this.recentSongFamilies,
      recentVarieties: this.recentVarieties,
      lastBanterTheme: this.lastBanterTheme,
      jingleIndex: this.jingleIndex,
      fallbackIndex: this.fallbackIndex,
      lastSongTitle: this.aired.lastSongTitle,
    };
    const file = statePath();
    const text = JSON.stringify(body);
    this.persistChain = this.persistChain.then(async () => {
      try {
        mkdirSync(path.dirname(file), { recursive: true });
        await writeFile(`${file}.tmp`, text);
        await rename(`${file}.tmp`, file);
        await saveAired(this.aired);
      } catch (error) {
        console.error("[radio] could not save schedule", error);
      }
    });
  }

  private schedulePersist() {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persistNow();
    }, 400);
  }

  /** Wake the scheduler right away when a new typed request or voice call-in arrives. */
  notifySubmission() {
    void this.enqueue(() => this.fill());
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.gate.then(fn, fn);
    this.gate = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private touch(id: string, live: boolean) {
    const now = Date.now();
    if (live) this.listeners.set(id, now);
    else this.listeners.delete(id);
    for (const [key, seen] of this.listeners) {
      if (now - seen > LISTENER_TTL_MS) this.listeners.delete(key);
    }
  }

  async snapshot(visitorId: string, live: boolean, countable = false): Promise<PublicState> {
    if (countable) this.touch(visitorId, live);
    const needsCurrent = countable && live && !this.current(Date.now());
    if (needsCurrent) await this.enqueue(() => this.fill());
    return this.view();
  }

  async submit(input: {
    text: string;
    name: string;
    visitorId: string;
    ip: string;
  }) {
    return this.enqueue(async () => {
      const config = loadConfig();
      const key = `${input.ip}|${input.visitorId}`;
      const times = this.hits.get(key) ?? [];
      const pendingForVisitor = this.requests.filter(
        (item) => item.visitorId === input.visitorId && item.status !== "played",
      ).length;
      const verdict = reviewSubmission({
        text: input.text,
        name: input.name,
        now: Date.now(),
        recentTimes: times,
        pendingForVisitor,
        pendingGlobal: this.requests.filter((item) => item.status === "queued").length,
        limitPerHour: config.requestLimitPerHour,
        minIntervalMs: config.requestMinIntervalMs,
      });
      if (!verdict.ok) {
        return { status: verdict.status, body: { error: verdict.error, retryAfterSec: verdict.retryAfterSec } };
      }
      const normalized = verdict.text.toLowerCase();
      const duplicate = this.requests.some(
        (item) => item.visitorId === input.visitorId && item.status === "queued" && item.text.toLowerCase() === normalized,
      );
      if (duplicate) {
        return { status: 400, body: { error: "That's already in the queue." } };
      }
      const item: ListenerRequest = {
        id: randomUUID(),
        name: verdict.name,
        text: verdict.text,
        visitorId: input.visitorId,
        createdAt: Date.now(),
        status: "queued",
      };
      this.requests.push(item);
      this.saveRequests();
      this.hits.set(key, [...times, item.createdAt].slice(-20));
      queueMicrotask(() => this.notifySubmission());
      return {
        status: 201,
        body: { request: { id: item.id, name: item.name, text: item.text, status: item.status } },
      };
    });
  }

  private async fill() {
    const now = Date.now();
    this.prune(now);
    const current = this.current(now);
    if (!current) {
      if (this.scheduledUntil() <= now + 250) await this.catchUp(now);
      return;
    }
    // Keep the timeline booked well past the broadcast's read position. The broadcast reads up
    // to ~19 s ahead of the wall clock, and a break can take several seconds to write and voice.
    // Booking only one segment ahead of "now" let a short break end before the next one existed,
    // which aired as dead air and dropped the following song intro.
    for (let step = 0; step < 4 && this.scheduledUntil() - Date.now() < BOOK_AHEAD_MS; step += 1) {
      await this.appendNext(Date.now());
    }
    await this.expeditePendingSubmissions();
  }

  private async nextPendingSubmission(catching: boolean): Promise<PendingSubmission | null> {
    if (catching) return null;
    if (!(await this.callinWanted())) return null;
    const req = this.requests.find((item) => item.status === "queued") ?? null;
    const callin = await nextApprovedCallin();
    return pickNextSubmission(req, callin);
  }

  /**
   * When a submission arrives during the last ~50 s of a song, the next song is already booked
   * onto this.segments. Build the submission while the timeline stays intact (no dead air), then
   * splice it in right before that future song if it is still safely past the broadcast read head.
   */
  private async expeditePendingSubmissions() {
    for (let step = 0; step < 4; step += 1) {
      const now = Date.now();
      if (findSpliceIndex(this.segments, now, SPLICE_GUARD_MS) < 0) return;
      const pending = await this.nextPendingSubmission(false);
      if (!pending) return;
      const targetIdx = findSpliceIndex(this.segments, now, SPLICE_GUARD_MS);
      if (targetIdx < 0) return;
      const targetStart = this.segments[targetIdx]!.startTime;
      if (pending.kind === "callin") {
        const built = await this.buildCallinSegments(pending.callin, targetStart);
        if (!built) return;
        const placed = spliceSubmissions(this.segments, built.segments, Date.now(), SPLICE_GUARD_MS);
        this.segments = placed.segments;
        await markCallinAired(pending.callin.id, built.reactionScript);
        this.persistNow();
        console.log(
          `[radio] call-in ${pending.callin.id} (${Math.round(pending.callin.durationMs / 1000)}s, ${built.reactionScript ? "reaction" : "thanks"}, ${placed.spliced ? "spliced next" : "queued after current book-ahead"})`,
        );
      } else {
        try {
          const talk = await this.talkSegment("request", targetStart);
          const placed = spliceSubmissions(this.segments, [talk], Date.now(), SPLICE_GUARD_MS);
          this.segments = placed.segments;
          this.persistNow();
          console.log(
            `[radio] request ${Math.round(talk.durationMs / 1000)}s (${placed.spliced ? "spliced next" : "queued after current book-ahead"})`,
          );
        } catch (error) {
          console.error("[radio] expedited request failed", error);
          return;
        }
      }
    }
  }

  // The schedule is one continuous timeline that runs from server start. It only has a gap
  // after a restart or a long outage: every slot that already went by is then booked in order
  // (songs by their real length) and the slot still airing is joined mid-way.
  private async catchUp(now: number) {
    const last = this.scheduledUntil();
    if (last && now - last > MAX_CATCHUP_MS) this.segments = [];
    for (let step = 0; step < MAX_CATCHUP_STEPS; step += 1) {
      await this.appendNext(now);
      if (this.scheduledUntil() > now + 250) return;
    }
  }

  private async appendNext(now: number) {
    try {
      await this.appendNextInner(now);
    } finally {
      this.schedulePersist();
    }
  }

  // Nobody is listening: keep the clock and the music going, but do not pay for speech that
  // nobody would hear. Songs and station IDs air back to back; the host breaks resume with the
  // next slot of the normal rotation as soon as someone is listening. The rotation does not
  // advance while idle, so a listener who joins gets the host at the next break.
  private async appendIdle(base: number) {
    this.idleCount += 1;
    if (this.idleCount % IDLE_ID_EVERY === 0) {
      const jingle = await this.takeJingle();
      if (jingle) {
        const segment = this.songSegment(jingle, base);
        segment.topic = "id";
        this.segments.push(segment);
        return;
      }
    }
    this.segments.push(this.rememberSong(await this.takeTrack(), base));
  }

  private async appendNextInner(now: number) {
    const base = this.scheduledUntil() || now;
    const behind = now - base;
    const catching = behind > 60_000;
    const pending = await this.nextPendingSubmission(catching);
    if (!this.hasAudience() && !pending) {
      await this.appendIdle(base);
      return;
    }
    const underrun = this.segments.length > 0 && base <= now + 800 && behind < 5_000;
    // Air listener requests and call-ins at the earliest safe slot (right after the current song)
    // in FIFO order, without waiting 3-4 songs for an update slot or disturbing regular rotation.
    if (pending && !underrun && base + SKIPPED_TALK_MS > now) {
      const start = Math.max(base, now);
      if (pending.kind === "callin") {
        await this.airCallin(pending.callin, start);
        this.persistNow();
        return;
      }
      try {
        const talk = await this.talkSegment("request", start);
        this.segments.push(talk);
        this.persistNow();
        console.log(`[radio] ${talk.topic} ${Math.round(talk.durationMs / 1000)}s`);
        return;
      } catch (error) {
        console.error("[radio] request talk failed", error);
      }
    }
    const slot = await this.takeSlot(0, catching);
    if (slot.kind === "jingle") {
      const segment = this.songSegment(slot.choice, base);
      segment.topic = "id";
      this.segments.push(segment);
      console.log(`[radio] station id "${slot.choice.title}"`);
      return;
    }
    if (slot.kind === "music") {
      if (underrun) {
        this.segments.push(this.rememberSong(slot.choice, base));
        this.noteSongBooked();
        return;
      }
      // No spoken song intro (less talk, music first).
      this.segments.push(this.rememberSong(slot.choice, Math.max(base, now)));
      this.noteSongBooked();
      console.log(`[radio] song "${slot.choice.title}" (${Math.round(slot.choice.durationMs / 1000)}s)`);
      return;
    }
    if (slot.kind === "callin") {
      await this.airCallin(slot.callin, Math.max(base, now));
      return;
    }
    if (slot.kind !== "talk") return;
    if (base + SKIPPED_TALK_MS <= now) {
      this.segments.push(this.skippedSegment(slot.topic, slot.topic, base, SKIPPED_TALK_MS));
      return;
    }
    const start = Math.max(base, now);
    // Sponsor read on an ordinary host break (never on a listener call-in or typed request slot,
    // which takeSlot hands out before this point).
    if (slot.topic === "update" && sponsorDue(this.sponsors, start)) {
      const sponsor = await this.sponsorSegment(start).catch((error: unknown) => {
        console.error("[radio] sponsor read failed", error);
        return null;
      });
      if (sponsor) {
        this.segments.push(sponsor);
        return;
      }
    }
    if (slot.topic === "update" && this.topicSegmentDue(start)) {
      const topic = await this.topicSegment(start).catch((error: unknown) => {
        console.error("[radio] call-in topic failed", error);
        return null;
      });
      if (topic) {
        this.segments.push(topic);
        console.log("[radio] call-in topic " + Math.round(topic.durationMs / 1000) + "s");
        return;
      }
    }
    try {
      const talk = await this.talkSegment(slot.topic, start);
      this.segments.push(talk);
      console.log(`[radio] ${talk.topic} ${Math.round(talk.durationMs / 1000)}s`);
    } catch (error) {
      console.error("[radio] talk failed", error);
      const choice = this.fallbackChoice();
      this.segments.push(this.rememberSong(choice, start));
      this.noteSongBooked();
    }
  }

  private async callinWanted() {
    const now = Date.now();
    return (this.scheduledUntil() || now) + SKIPPED_TALK_MS > now;
  }

  // The hosts' answer to what the caller said: 3 or 4 lines of two-host dialogue in the two voices,
  // written from the transcript by the banter writer and checked by the same guard. Jeff, Dec 19 2026:
  // the hosts must comment on who called and what they talked about. So when the transcript is
  // missing it is transcribed again from the recording, and when the writer, the voices or the clock
  // fail, a written-in-code two-host reaction that names the caller and quotes what they said is
  // used. Null only when even that cannot be voiced; the plain thank-you airs then, as a last resort.
  async callinReaction(
    input: { transcript?: string; name: string; id?: string },
    options: { at?: number; commit?: boolean } = {},
  ) {
    const config = loadConfig();
    const synthOpts = options.commit === false ? { allowGenerate: true } : { activeListeners: this.audienceCount() };
    const voice = async (turns: Turn[]) => {
      const audio = await synthesizeDialogue(turns.map((t: Turn) => ({ role: t.speaker, text: t.text })), synthOpts);
      if (!audio) return null;
      this.duoCount += 1;
      this.lastEngine = audio.engine;
      return {
        script: banterScript(turns, config.hostName, config.cohostName),
        turns,
        audioUrl: audio.url as string | null,
        durationMs: audio.durationMs,
      };
    };
    const coded = async (transcript: string, why: string) => {
      console.log(`[radio] call-in reaction using written-in-code two-host reaction (${why})`);
      const turns = fallbackCallinReaction({ transcript, callerName: input.name, opener: "cohost", seed: input.id });
      return voice(this.leadDuo(turns)).catch((error: unknown) => {
        console.error("[radio] call-in fallback reaction failed", error);
        return null;
      });
    };
    let timedOut = false;
    let known = input.transcript?.trim() ?? "";
    const work = (async () => {
      let transcript = input.transcript?.trim() ?? "";
      if (!transcript && input.id) {
        // Transcription failed or timed out when the call came in: try once more before it airs.
        const file = callinFile(input.id);
        if (file && existsSync(file)) {
          transcript = (await analyzeCallin(file).catch(() => ({ transcript: "" }))).transcript.trim();
          known = transcript;
          console.log(`[radio] call-in ${input.id} re-transcribed: ${transcript ? "got transcript" : "still empty"}`);
        }
      }
      if (!transcript) return coded("", "no transcript");
      const written = await writeCallinReaction({
        transcript,
        callerName: input.name,
        clock: spokenClock(new Date(), config.timezone),
        opener: "cohost",
      });
      if (!written.ok) return coded(transcript, written.reason);
      if (timedOut) return null;
      // Jamie's tagline only when it is due (at most about once an hour); otherwise no opener.
      const at = options.at ?? Date.now();
      const tagline = taglineDue(this.taglineLastSaid, at, loadConfig().timezone);
      const turns = withCohostOpener(written.turns, tagline);
      const led = this.leadDuo(turns);
      const made = await voice(led);
      if (!made) return coded(transcript, "voice failed");
      if (tagline && led === turns && options.commit !== false) this.recordTagline(at);
      return made;
    })().catch((error: unknown) => {
      console.error("[radio] call-in reaction failed", error);
      return coded(input.transcript?.trim() ?? "", "error");
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), CALLIN_REACTION_BUDGET_MS);
    });
    const first = await Promise.race([work, timeout]);
    clearTimeout(timer);
    if (first !== "timeout") return first;
    timedOut = true;
    return coded(known, "timed out");
  }

  // Host intro, the caller's message, the hosts' reaction (or a plain thank-you): ordinary segments
  // on the shared timeline, so every listener hears them together and each one starts on its own clip.
  private async buildCallinSegments(
    callin: CallinEntry,
    start: number,
  ): Promise<{ segments: Segment[]; reactionScript?: string } | null> {
    const file = callinFile(callin.id);
    if (!file || !existsSync(file)) return null;
    const hostName = loadConfig().hostName;
    const label = callin.name ? `Caller: ${callin.name}` : "Caller on the line";
    // One host handles a call: the intro and the thank-you are read by the same voice, alternating per call.
    const config0 = loadConfig();
    const callRole = this.peekSoloRole();
    this.soloTurn += 1;
    this.pendingSoloRole = null;
    const talk = async (script: string, at: number): Promise<Segment> => {
      let text = creditSoloScript(script, callRole, config0.hostName, config0.cohostName);
      const tagline = callRole === "cohost" && taglineDue(this.taglineLastSaid, at, config0.timezone);
      if (callRole === "cohost") text = withCohostOpenerText(text, tagline);
      const base = await this.speak(text, callRole);
      if (tagline && base.audioUrl) this.recordTagline(at);
      const spoken = { ...base, script: text };
      return {
        id: randomUUID(),
        kind: "talk",
        topic: "callin",
        title: label,
        script: spoken.script,
        audioUrl: spoken.audioUrl,
        startTime: at,
        durationMs: spoken.durationMs,
        track: null,
        stories: [],
        request: null,
      };
    };
    try {
      // The intro and the reaction are prepared together; the reaction is timed after the recording.
      const [intro, reaction] = await Promise.all([
        talk(callinIntro(callin.name, callin.id), start),
        this.callinReaction(callin, { at: start }),
      ]);
      const message: Segment = {
        id: randomUUID(),
        kind: "talk",
        topic: "callin",
        title: label,
        script: callin.name ? `A message from ${callin.name}` : "A message from a listener",
        audioUrl: `/api/callin/audio/${callin.id}`,
        startTime: intro.startTime + intro.durationMs,
        durationMs: callin.durationMs + 250,
        track: null,
        stories: [],
        request: null,
      };
      const afterAt = message.startTime + message.durationMs;
      const after: Segment = reaction
        ? {
            id: randomUUID(),
            kind: "talk",
            topic: "callin",
            title: label,
            script: reaction.script,
            audioUrl: reaction.audioUrl,
            startTime: afterAt,
            durationMs: reaction.durationMs,
            track: null,
            stories: [],
            request: null,
          }
        : await talk(callinThanks(callin.name, callin.id, hostName), afterAt);
      return { segments: [intro, message, after], reactionScript: reaction?.script };
    } catch (error) {
      console.error("[radio] call-in failed", error);
      return null;
    }
  }

  private async airCallin(callin: CallinEntry, start: number) {
    const built = await this.buildCallinSegments(callin, start);
    if (!built) {
      this.segments.push(this.rememberSong(this.fallbackChoice(), start));
      return;
    }
    this.segments.push(...built.segments);
    await markCallinAired(callin.id, built.reactionScript);
    console.log(`[radio] call-in ${callin.id} (${Math.round(callin.durationMs / 1000)}s, ${built.reactionScript ? "reaction" : "thanks"})`);
  }

  // A sponsor ad read: solo by either host, or a quick two-host exchange. Null if no voice came
  // back, and then the normal host break airs instead (the read stays due).
  private async sponsorSegment(startTime: number): Promise<Segment | null> {
    const picked = pickSponsorRead(this.sponsors);
    if (!picked) return null;
    const config = loadConfig();
    const { sponsor, read } = picked;
    let audioUrl: string | null = null;
    let durationMs = 0;
    // Sponsor reads are short solo reads now (no two-host banter on ordinary breaks).
    if (DUO_ON_ORDINARY_BREAKS && read.style === "duo" && read.turns.length > 1) {
      const audio = await synthesizeDialogue(read.turns.map((t) => ({ role: t.speaker, text: t.text })), { activeListeners: this.audienceCount() });
      if (!audio) return null;
      audioUrl = audio.url;
      durationMs = audio.durationMs;
      this.lastEngine = audio.engine;
    } else {
      const text = read.turns.map((t) => t.text).join(" ");
      const first = read.turns[0]?.speaker;
      const spoken = await this.speak(text, read.style === "cohost" || (read.style === "duo" && first === "cohost") ? "cohost" : "host");
      if (!spoken.audioUrl) return null;
      audioUrl = spoken.audioUrl;
      durationMs = spoken.durationMs;
    }
    this.sponsors = afterSponsorAired(this.sponsors, read.id, picked.bag, startTime);
    void saveSponsorState(this.sponsors);
    console.log(`[radio] sponsor ${sponsor.id} read "${read.id}" (${read.style}, ${Math.round(durationMs / 1000)}s)`);
    return {
      id: randomUUID(),
      kind: "talk",
      topic: "sponsor",
      title: sponsor.title,
      script: sponsorScript(read, config.hostName, config.cohostName),
      audioUrl,
      startTime,
      durationMs,
      track: null,
      stories: [],
      request: null,
    };
  }

  private skippedSegment(topic: string, title: string, startTime: number, durationMs: number): Segment {
    return {
      id: randomUUID(),
      kind: "talk",
      topic,
      title,
      script: null,
      audioUrl: null,
      startTime,
      durationMs,
      track: null,
      stories: [],
      request: null,
      skipped: true,
    };
  }

  private async takeSlot(depth = 0, catching = false): Promise<
    { kind: "talk"; topic: TalkTopic } | { kind: "music" | "jingle"; choice: Choice } | { kind: "callin"; callin: CallinEntry }
  > {
    const slot: string = ROTATION[this.rotationIndex % ROTATION.length]!;
    const queued = this.requests.some((item) => item.status === "queued");
    this.rotationIndex += 1;
    // An approved call-in takes the next host break, unless the break would air unheard.
    if (slot !== "song" && slot !== "id" && !catching && (await this.callinWanted())) {
      const callin = await nextApprovedCallin();
      if (callin) return { kind: "callin", callin };
    }
    if (queued && slot !== "song" && slot !== "id") return { kind: "talk", topic: "request" };
    if (slot === "song") return { kind: "music", choice: await this.takeTrack() };
    if (slot === "id") {
      const jingle = await this.takeJingle();
      if (jingle) return { kind: "jingle", choice: jingle };
      return { kind: "talk", topic: "update" };
    }
    return { kind: "talk", topic: "update" };
  }

  private async takeTrack(): Promise<Choice> {
    const tracks = (await listTracks()).filter((track) => track.role !== "id");
    const byId = new Map(tracks.map((track) => [track.id, track]));
    let pool = tracks.map((track) => ({ ...track, variety: resolveVariety(track) }));
    for (let attempt = 0; attempt < tracks.length && pool.length; attempt += 1) {
      let nets: Map<string, number> | undefined;
      try {
        nets = new Map((await listSongVotes()).map((song) => [song.id, song.net]));
      } catch {
        nets = undefined; // Votes unavailable: fall back to the plain even rotation.
      }
      const picked = takeFromBag(pool, this.bag, this.recentSongFamilies, this.recentVarieties, nets);
      if (!picked) break;
      this.bag = picked.bag;
      const track = byId.get(picked.id)!;
      if (await trackExists(track)) {
        this.recentSongFamilies.push(songFamily(track.title));
        this.recentSongFamilies = this.recentSongFamilies.slice(-20);
        this.recentVarieties.push(resolveVariety(track));
        this.recentVarieties = this.recentVarieties.slice(-20);
        return this.libraryChoice(track);
      }
      pool = pool.filter((item) => item.id !== track.id);
    }
    return this.fallbackChoice();
  }

  private async takeJingle(): Promise<Choice | null> {
    const tracks = (await listTracks()).filter((track) => track.role === "id");
    for (let attempt = 0; attempt < tracks.length; attempt += 1) {
      const track = tracks[this.jingleIndex % tracks.length]!;
      this.jingleIndex += 1;
      if (await trackExists(track)) return this.libraryChoice(track);
    }
    return null;
  }

  private libraryChoice(track: LibraryTrack): Choice {
    return {
      origin: "library",
      title: track.title,
      artist: track.artist,
      credit: track.credit,
      description: track.description,
      audioUrl: `/api/library/${track.id}`,
      durationMs: track.durationMs,
      license: "Uploaded by the station",
      licenseUrl: "",
      sourceUrl: "",
    };
  }

  private fallbackChoice(): Choice {
    const track = FALLBACK_TRACKS[this.fallbackIndex % FALLBACK_TRACKS.length]!;
    this.fallbackIndex += 1;
    return this.fallbackToChoice(track);
  }

  private fallbackToChoice(track: FallbackTrack): Choice {
    return {
      origin: "fallback",
      title: track.title,
      artist: track.artist,
      credit: track.credit,
      description: "",
      audioUrl: `/music/${track.file}`,
      durationMs: track.durationMs,
      license: track.license,
      licenseUrl: track.licenseUrl,
      sourceUrl: track.sourceUrl,
    };
  }

  // Songs from the library are shown by title only. Royalty-free fallback tracks
  // keep their attribution because their licence requires it.
  private publicTrack(choice: Choice): PublicTrack {
    const library = choice.origin === "library";
    return {
      origin: choice.origin,
      title: choice.title,
      artist: library ? "" : choice.artist,
      credit: library ? "" : choice.credit,
      description: library ? cleanDescription(choice.description) : choice.description,
      license: choice.license,
      licenseUrl: choice.licenseUrl,
      sourceUrl: choice.sourceUrl,
    };
  }

  private composeIntroScript(choice: Choice) {
    const credit = {
      hostName: this.soloSpeakerName(),
      mentionHost: shouldMentionHost(this.lastHostMentioned),
      hostPhraseIndex: this.hostPhraseIndex,
    };
    return choice.origin === "library"
      ? writeLibraryIntro(choice, credit)
      : writeFallbackIntro(choice, credit);
  }

  private noteHostScript(script: string) {
    this.hostPhraseIndex += 1;
    this.lastHostMentioned = mentionsHost(script, this.soloSpeakerName()) || mentionsHost(script, loadConfig().hostName);
  }

  private async introSegment(choice: Choice, startTime: number, script: string): Promise<Segment> {
    // Song intros alternate between the two hosts, each introducing himself by his own name.
    const spoken = await this.speakSolo(script, startTime);
    const spokenText = spoken.script;
    return {
      id: randomUUID(),
      kind: "talk",
      topic: "intro",
      title: `Introducing ${choice.title}`,
      script: spokenText,
      audioUrl: spoken.audioUrl,
      startTime,
      durationMs: spoken.durationMs,
      track: this.publicTrack(choice),
      stories: [],
      request: null,
    };
  }

  private noteSongBooked() {
    this.sponsors = { ...this.sponsors, songsSinceLast: this.sponsors.songsSinceLast + 1 };
    void saveSponsorState(this.sponsors);
  }

  private rememberSong(choice: Choice, startTime: number): Segment {
    this.aired.lastSongTitle = choice.title;
    return this.songSegment(choice, startTime);
  }

  private songSegment(choice: Choice, startTime: number): Segment {
    return {
      id: randomUUID(),
      kind: "music",
      topic: "song",
      title: choice.title,
      script: null,
      audioUrl: choice.audioUrl,
      startTime,
      durationMs: Math.max(1000, choice.durationMs),
      track: this.publicTrack(choice),
      stories: [],
      request: null,
    };
  }

  private async talkSegment(topic: TalkTopic, startTime: number): Promise<Segment> {
    const config = loadConfig();
    const brief = await this.ensureBrief();
    let request: Segment["request"] = null;
    let stories: Segment["stories"] = [];
    const ctx: ScriptContext = {
      stationName: config.stationName,
      hostName: this.soloSpeakerName(),
      city: config.city,
      region: config.region,
      now: new Date(),
      timeZone: config.timezone,
      brief,
      lastBanterTheme: this.lastBanterTheme,
    };
    let active: TalkTopic = topic;
    // Local updates switched off in /admin: the update slot becomes a short host chat instead.
    if (active === "update" && !stationSettingsModule().getStationSettings().localUpdatesEnabled) active = "banter";
    if (topic === "request") {
      const queued = this.requests.find((item) => item.status === "queued");
      if (!queued) active = "banter";
      else {
        const notes = await researchTopic(queued.text, brief);
        ctx.request = { name: queued.name, text: queued.text, notes };
        request = { id: queued.id, name: queued.name, text: queued.text };
        stories = notes
          .filter((note) => note.url)
          .map((note) => ({ title: note.text, url: note.url!, source: note.source }));
      }
    }
    // No confirmed fact for this message: read the listener's words on air instead of dropping it.
    let readout = false;
    if (active === "request" && request && !writeRequestScript(ctx)) {
      readout = true;
      stories = [];
    }
    if (active === "update" && !stationSettingsModule().getStationSettings().localUpdatesEnabled) active = "banter";
    ctx.mentionHost = shouldMentionHost(this.lastHostMentioned);
    ctx.hostPhraseIndex = this.hostPhraseIndex;
    this.hostPhraseIndex += 1;
    let draft: string;
    let title = config.stationName;
    let updateCategory: string | null = null;
    let updateStories: Story[] = [];
    if (active === "update") {
      const pick = pickUpdate({
        brief,
        aired: this.aired.items,
        lastCategory: this.aired.lastCategory,
        lastSongTitle: this.aired.lastSongTitle,
        phraseIndex: this.aired.phraseIndex,
        now: ctx.now,
        timeZone: config.timezone,
        hostName: this.soloSpeakerName(),
        mentionHost: ctx.mentionHost,
      });
      draft = pick.script;
      title = pick.title;
      updateCategory = pick.category;
      updateStories = pick.stories;
      stories = pick.stories
        .filter((story: { title: string; url: string; source: string }) => story.url)
        .map((story: { title: string; url: string; source: string }) => ({
          title: story.title,
          url: story.url,
          source: story.source,
        }));
      if (pick.category !== "backsell") this.aired.lastCategory = pick.category;
      this.aired.phraseIndex += 1;
      for (const item of pick.aired) {
        this.aired.items = markAired(this.aired.items, item);
      }
    } else if (active === "banter") {
      ctx.banterTheme = nextBanterTheme(ctx.now, ctx.timeZone, brief, this.lastBanterTheme);
      this.lastBanterTheme = ctx.banterTheme;
      draft = writeTalk(active, ctx);
      title = "From the booth";
    } else {
      if (active === "news") {
        stories = brief.news.slice(0, 3).map((story) => ({
          title: story.title,
          url: story.url,
          source: story.source,
        }));
      }
      if (active === "events") {
        stories = brief.events.slice(0, 3).map((story) => ({
          title: story.title,
          url: story.url,
          source: story.source,
        }));
      }
      draft = readout && active === "request" ? (writeRequestReadout(ctx) ?? writeTalk(active, ctx)) : writeTalk(active, ctx);
      const titles: Record<Exclude<TalkTopic, "update">, string> = {
        id: config.stationName,
        weather: `${config.city} weather`,
        news: "Okanagan headlines",
        events: "Around the valley",
        banter: "From the booth",
        request: request ? `Request from ${request.name}` : "From the booth",
      };
      title = titles[active];
    }
    let duo: { script: string; audioUrl: string | null; durationMs: number } | null = null;
    // A listener sent a request or message: the two hosts react together, briefly (at most 2 lines).
    if (active === "request" && request && config.banterEnabled) {
      const made = await this.requestDuo(request, draft, !readout).catch((error: unknown) => {
        console.error("[radio] request duo failed", error);
        return null;
      });
      if (made) duo = made;
    }
    if (active === "update" && updateCategory && updateCategory !== "backsell" && config.banterEnabled) {
      // Ordinary breaks stay solo: no forced two-host news banter.
      const wantDuo = DUO_ON_ORDINARY_BREAKS;
      this.updateCount += 1;
      if (wantDuo) {
        const parts = newsBreakParts(draft, updateStories);
        const made = parts ? await this.duoBreak(parts, updateCategory, ctx.now, undefined, { at: startTime }) : null;
        if (made && !("reason" in made)) duo = made;
      }
    }
    if (duo) {
      if (request) {
        const queued = this.requests.find((item) => item.id === request.id);
        if (queued) {
        queued.status = "on-air";
        this.saveRequests();
      }
      }
      return {
        id: randomUUID(),
        kind: "talk",
        topic: active,
        title,
        script: duo.script,
        audioUrl: duo.audioUrl,
        startTime,
        durationMs: duo.durationMs,
        track: null,
        stories: stories.filter((story) => story.url),
        request,
      };
    }
    // Solo news breaks stay short (Jeff, Dec 18 2026: way less talking): no extra source detail added.
    // Listener messages are spoken as drafted, so the rewrite never drops what the listener wrote.
    const rewritten =
      active === "id" || active === "update" || active === "request" ? { text: draft } : await maybeRewrite(draft, this.soloSpeakerName());
    this.lastHostMentioned = mentionsHost(rewritten.text, this.soloSpeakerName()) || mentionsHost(rewritten.text, config.hostName);
    // Vote reminders used to ride on song intros; with no song intros they ride on a solo host break.
    let voteReminderIndex: number | null = null;
    if (
      active !== "request" &&
      stationSettingsModule().getStationSettings().voteRemindersEnabled &&
      voteReminderDue(this.voteReminder.lastSaidAt, startTime)
    ) {
      const line = pickVoteReminderLine(this.voteReminder.lastIndex);
      rewritten.text = (rewritten.text + " " + line.text).trim();
      voteReminderIndex = line.index;
    }
    const spoken = await this.speakSolo(rewritten.text, startTime);
    if (voteReminderIndex !== null && spoken.audioUrl) {
      this.voteReminder = { lastSaidAt: startTime, lastIndex: voteReminderIndex };
      void saveVoteReminderState(this.voteReminder);
      console.log("[radio] vote reminder in host break");
    }
    rewritten.text = spoken.script;
    if (request) {
      const queued = this.requests.find((item) => item.id === request.id);
      if (queued) {
        queued.status = "on-air";
        this.saveRequests();
      }
    }
    return {
      id: randomUUID(),
      kind: "talk",
      topic: active,
      title,
      script: rewritten.text,
      audioUrl: spoken.audioUrl,
      startTime,
      durationMs: spoken.durationMs,
      track: null,
      stories: stories.filter((story) => story.url),
      request,
    };
  }

  // A two-host news break: Jamie's opener, then the story read in full (from the desk line, with
  // its credit), then at most two short reactions that each add a fact from the same source.
  // Null when the source has nothing more to add, a reaction fails the guard, the story is not
  // first, or a voice fails; the caller then airs a clean single-host read.
  private async duoBreak(parts: NewsBreakParts, category: string, now: Date, trace?: { raw: string; problems: string[] }[], options: { at?: number; commitTagline?: boolean } = {}) {
    const config = loadConfig();
    const clock = spokenClock(now, config.timezone);
    const reactions = await writeNewsReactions(parts, { category, clock, lastSongTitle: this.aired.lastSongTitle }, trace);
    if (!reactions.ok) {
      console.log(`[radio] news break stays a clean read (${reactions.reason})`);
      return { reason: reactions.reason } as const;
    }
    // The tagline, if due, comes first; then Jamie reads the story.
    const at = options.at ?? Date.now();
    const tagline = taglineDue(this.taglineLastSaid, at, config.timezone);
    const turns = withCohostOpener<Turn>([{ speaker: "cohost", text: parts.read }, ...reactions.turns], tagline);
    const structure = newsStructureProblems(turns, parts);
    if (structure.length) {
      console.log(`[radio] news break stays a clean read (${structure.join(", ")})`);
      return { reason: structure.join(", ") } as const;
    }
    const led = this.leadDuo(turns);
    const synthOpts = options.commitTagline === false ? { allowGenerate: true } : { activeListeners: this.audienceCount() };
    const audio = await synthesizeDialogue(led.map((t: Turn) => ({ role: t.speaker, text: t.text })), synthOpts);
    if (!audio) return { reason: "voice failed" } as const;
    if (tagline && led === turns && options.commitTagline !== false) this.recordTagline(at);
    this.duoCount += 1;
    this.lastEngine = audio.engine;
    this.lastHostMentioned = banterMentionsHost(led, config.hostName);
    return {
      script: banterScript(led, config.hostName, config.cohostName),
      audioUrl: audio.url as string | null,
      durationMs: audio.durationMs,
      turns: led,
      via: "llm" as const,
    };
  }

  // Admin check: write and render one two-host news break without airing it. With
  // { withDetail: true } it takes the first current story that has extra substance, so the
  // reactions can be heard even when the next scheduled item is a plain read.
  async previewDuo(options: { withDetail?: boolean; index?: number } = {}) {
    const config = loadConfig();
    const brief = await this.ensureBrief();
    const now = new Date();
    let deskLine: string;
    let stories: Story[];
    let category: string;
    if (options.withDetail) {
      const candidates = [...brief.news, ...brief.wider, ...brief.events];
      const found = candidates
        .map((story) => {
          const text = composeStoryText(story);
          const desk = text ? `${text} That's according to ${story.source}.` : "";
          return { story, desk, extra: storyDetailSentences(story, desk) };
        })
        .map((c) => ({ ...c, parts: c.desk ? newsBreakParts(c.desk, [c.story]) : null }))
        .filter((c) => c.parts && c.parts.extra.length > 0)[options.index ?? 0];
      if (!found) return { ok: false as const, reason: "no current story has extra detail", source: "" };
      deskLine = found.desk;
      stories = [found.story];
      category = "local";
    } else {
      const pick = pickUpdate({
        brief,
        aired: this.aired.items,
        lastCategory: this.aired.lastCategory,
        lastSongTitle: this.aired.lastSongTitle,
        phraseIndex: this.aired.phraseIndex + this.duoCount,
        now,
        timeZone: config.timezone,
        hostName: config.hostName,
        mentionHost: false,
      });
      if (pick.category === "backsell") return { ok: false as const, reason: "nothing to talk about", source: pick.script };
      deskLine = pick.script;
      stories = pick.stories;
      category = pick.category;
    }
    const parts = newsBreakParts(deskLine, stories);
    if (!parts) return { ok: false as const, reason: "not a plain news item", source: deskLine };
    const trace: { raw: string; problems: string[] }[] = [];
    // Previews are not aired, so they never use up Jamie's tagline slot.
    const duo = await this.duoBreak(parts, category, now, trace, { commitTagline: false });
    if ("reason" in duo) {
      return { ok: false as const, reason: `clean read: ${duo.reason}`, source: deskLine, read: parts.read, extra: parts.extra, trace };
    }
    return { ok: true as const, category, source: deskLine, read: parts.read, extra: parts.extra, trace, script: duo.script, turns: duo.turns, via: duo.via, audioUrl: duo.audioUrl, durationMs: duo.durationMs };
  }

  // A listener request or message, answered by both hosts in at most two short lines: one host
  // reads the message (or the short answer), the other adds one quick, friendly reaction.
  private async requestDuo(request: NonNullable<Segment["request"]>, draft: string, hasFact = false) {
    const config = loadConfig();
    if (!request.text.trim()) return null;
    const lead = duoLeadForTurn(this.duoLeadTurn++);
    const other: VoiceRole = lead === "host" ? "cohost" : "host";
    // Keep the spoken host credit in Turn 1 aligned with whichever co-host reads it.
    let first = draft.replace(/\s+/g, " ").trim();
    if (lead === "cohost") {
      first = creditSoloScript(first, "cohost", config.hostName, config.cohostName);
    } else if (config.cohostName.trim() && config.hostName.trim()) {
      const escaped = config.cohostName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      first = first.replace(new RegExp(escaped, "gi"), config.hostName.trim());
    }
    const coded = (why: string) => {
      console.log(`[radio] request reaction using written-in-code fallback (${why})`);
      return fallbackRequestReaction({
        requestText: request.text,
        listenerName: request.name,
        hasFact,
        opener: other,
        seed: request.id,
      });
    };
    let timedOut = false;
    const work = (async (): Promise<Turn[]> => {
      const written = await writeRequestReaction({
        requestText: request.text,
        listenerName: request.name,
        draft: first,
        hasFact,
        clock: spokenClock(new Date(), config.timezone),
        opener: other,
        hostName: config.hostName,
        cohostName: config.cohostName,
      });
      if (timedOut) return [];
      if (!written.ok) return coded(written.reason);
      return written.turns;
    })().catch((error: unknown) => {
      console.error("[radio] request reaction writer failed", error);
      return coded("error");
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), REQUEST_REACTION_BUDGET_MS);
    });
    const firstDone = await Promise.race([work, timeout]);
    clearTimeout(timer);
    let reactionTurns: Turn[];
    if (firstDone === "timeout") {
      timedOut = true;
      reactionTurns = coded("timed out");
    } else {
      reactionTurns = firstDone;
    }
    const turns: Turn[] = [{ speaker: lead, text: first }, ...reactionTurns];
    const audio = await synthesizeDialogue(
      turns.map((t: Turn) => ({ role: t.speaker, text: t.text })),
      { activeListeners: this.audienceCount() },
    );
    if (!audio) return null;
    this.duoCount += 1;
    this.lastEngine = audio.engine;
    console.log(`[radio] listener request answered by both hosts (${lead} led, ${turns.length} turns)`);
    return {
      script: banterScript(turns, config.hostName, config.cohostName),
      audioUrl: audio.url as string | null,
      durationMs: audio.durationMs,
    };
  }

  private topicSegmentDue(at: number) {
    // Switched off (Jeff, Dec 15 9 PM: "that call in sucks") until he approves a reworked sample.
    // Set CALLIN_TOPIC_ENABLED=1 to turn it back on. The admin preview still works.
    if (!stationSettingsModule().getStationSettings().callinTopicsEnabled) return false;
    if (!loadConfig().banterEnabled) return false;
    if (this.topicLastTryAt && Date.now() - this.topicLastTryAt < TOPIC_RETRY_MS) return false;
    return topicDue(this.topicState.lastAiredAt, at);
  }

  // Picks a fresh, unused, funny real story and writes the segment. Null means skip: the normal
  // host break airs instead.
  private async buildTopic(options: { index?: number }) {
    const stories = (await fetchQuirkyStories()).filter((story) => !storyUsed(story, this.topicState.used));
    const reasons: string[] = [];
    const order = options.index != null ? stories.slice(options.index, options.index + 1) : stories.slice(0, 3);
    for (const story of order) {
      const parts = topicParts(story);
      if (!parts) {
        reasons.push(story.title + ": unreadable");
        continue;
      }
      const written = await writeTopicSegment(parts, { inviteIndex: this.topicInviteIndex });
      if (!written.ok) {
        reasons.push(story.title + ": " + written.reason);
        continue;
      }
      return { story, parts, turns: written.script.turns, question: written.script.question, candidates: stories.map((s) => s.title), reasons };
    }
    return { story: null, parts: null, turns: [], question: "", reasons, candidates: stories.map((s) => s.title) };
  }

  private async topicSegment(startTime: number): Promise<Segment | null> {
    this.topicLastTryAt = Date.now();
    const built = await this.buildTopic({});
    if (!built.story) {
      console.log("[radio] call-in topic skipped (" + (built.reasons.join("; ") || "no funny real story available") + ")");
      return null;
    }
    const config = loadConfig();
    // Jamie's tagline only when it is due, as in every other segment.
    const tagline = taglineDue(this.taglineLastSaid, startTime, config.timezone);
    const turns = withCohostOpener<Turn>(built.turns, tagline);
    const led = this.leadDuo(turns);
    const audio = await synthesizeDialogue(led.map((t: Turn) => ({ role: t.speaker, text: t.text })), { activeListeners: this.audienceCount() });
    if (!audio) {
      console.log("[radio] call-in topic skipped (voice failed)");
      return null;
    }
    if (tagline && led === turns) this.recordTagline(startTime);
    this.topicInviteIndex += 1;
    this.topicState = {
      lastAiredAt: startTime,
      used: [...this.topicState.used, usedMark(built.story, startTime)],
    };
    void saveTopicState(this.topicState);
    this.duoCount += 1;
    this.lastEngine = audio.engine;
    return {
      id: randomUUID(),
      kind: "talk",
      topic: "callin-topic",
      title: "Call-in topic: " + built.story.title,
      script: banterScript(led, config.hostName, config.cohostName),
      audioUrl: audio.url,
      startTime,
      durationMs: audio.durationMs,
      track: null,
      stories: built.story.url ? [{ title: built.story.title, url: built.story.url, source: built.story.source }] : [],
      request: null,
    };
  }

  // Admin check: write and render one call-in topic segment without airing it or marking the
  // story used. "index" picks the nth current candidate.
  async previewTopic(options: { index?: number } = {}) {
    const built = await this.buildTopic({ index: options.index });
    if (!built.story || !built.parts) return { ok: false as const, reason: built.reasons.join("; ") || "no funny real story available", candidates: built.candidates };
    const config = loadConfig();
    const turns = withCohostOpener<Turn>(built.turns, false);
    const led = this.leadDuo(turns);
    const audio = await synthesizeDialogue(led.map((t: Turn) => ({ role: t.speaker, text: t.text })), { allowGenerate: true });
    return {
      ok: Boolean(audio),
      story: { title: built.story.title, url: built.story.url, source: built.story.source, region: built.story.region },
      candidates: built.candidates,
      reasons: built.reasons,
      read: built.parts.read,
      extra: built.parts.extra,
      question: built.question,
      turns: led,
      script: banterScript(led, config.hostName, config.cohostName),
      audioUrl: audio?.url ?? null,
      durationMs: audio?.durationMs ?? null,
    };
  }

  // Decides whether Jamie's tagline is due for a segment at `at` and, if so, records it now so it
  // is not said again for about an hour (also across restarts).
  private recordTagline(at: number) {
    this.taglineLastSaid = at;
    void saveTaglineLastSaid(at);
    console.log(`[radio] Jamie tagline scheduled for ${new Date(at).toISOString()}`);
  }

  private async speak(script: string, role: VoiceRole = "host") {
    const audio = await synthesize(script, role, { activeListeners: this.audienceCount() });
    if (audio) {
      this.lastEngine = audio.engine;
      return { audioUrl: audio.url, durationMs: audio.durationMs };
    }
    this.lastEngine = "browser";
    return { audioUrl: null as string | null, durationMs: estimateSpeechMs(script) };
  }

  private async ensureBrief() {
    const config = loadConfig();
    if (this.brief && Date.now() - this.brief.fetchedAt < config.contentRefreshMs) return this.brief;
    if (!this.briefPromise) {
      this.briefPromise = fetchBrief(config)
        .then((brief) => {
          this.brief = brief;
          return brief;
        })
        .catch((error: unknown) => {
          console.error("[radio] brief failed", error);
          return this.brief ?? emptyBrief("The wires did not load.");
        })
        .finally(() => {
          this.briefPromise = null;
        });
    }
    return this.briefPromise;
  }

  private current(now: number) {
    return (
      this.segments.find(
        (segment) => !segment.skipped && segment.startTime <= now && now < segment.startTime + segment.durationMs,
      ) ??
      null
    );
  }

  private scheduledUntil() {
    const last = this.segments.at(-1);
    if (!last) return 0;
    return last.startTime + last.durationMs;
  }

  private prune(now: number) {
    for (const segment of this.segments) {
      if (!segment.request) continue;
      if (segment.startTime + segment.durationMs <= now) {
        this.completeRequest(segment.request.id);
        segment.request = { ...segment.request };
      }
    }
    this.segments = this.segments.filter((segment) => segment.startTime + segment.durationMs > now - 30_000);
  }

  private completeRequest(id: string) {
    const index = this.requests.findIndex((item) => item.id === id && item.status === "on-air");
    if (index < 0) return;
    const [item] = this.requests.splice(index, 1);
    if (!item) return;
    this.saveRequests();
    item.status = "played";
    this.recent.unshift(item);
    this.recent = this.recent.slice(0, 6);
  }

  private async view(): Promise<PublicState> {
    const config = loadConfig();
    const now = Date.now();
    this.prune(now);
    const tracks = await listTracks();
    const current = this.current(now);
    const future = this.segments.filter(
      (segment) => !segment.skipped && segment.startTime > (current ? current.startTime : now),
    );
    const upNext = future.slice(0, 4).map((segment) => ({
      title: segment.title,
      topic: segment.topic,
      kind: segment.kind,
    }));
    return {
      stationName: config.stationName,
      hostName: config.hostName,
      city: config.city,
      region: config.region,
      serverNow: now,
      listeners: this.audienceCount(),
      voice: this.lastEngine ?? (config.ttsApiKey ? "cloud" : "browser"),
      libraryCount: tracks.length,
      segment: current ? this.publish(current) : null,
      offsetMs: current ? Math.max(0, now - current.startTime) : 0,
      next: future.slice(0, 3).map((segment) => this.publish(segment)),
      upNext,
      requests: this.requests.flatMap((item) =>
        item.status === "played"
          ? []
          : [{ id: item.id, name: item.name, text: item.text, status: item.status }],
      ),
      credits: fallbackCredits(),
    };
  }

  private publish(segment: Segment): PublicSegment {
    const trackId = votableTrackId({
      kind: segment.kind,
      topic: segment.topic,
      audioUrl: segment.audioUrl,
      trackId: segment.track?.trackId,
    });
    return {
      id: segment.id,
      kind: segment.kind,
      topic: segment.topic,
      title: segment.title,
      script: segment.script,
      audioUrl: segment.audioUrl,
      startTime: segment.startTime,
      durationMs: segment.durationMs,
      track: segment.track ? { ...segment.track, trackId } : null,
      stories: segment.stories,
      request: segment.request ? { name: segment.request.name, text: segment.request.text } : null,
    };
  }
}

export type LiveCue = {
  kind: "talk" | "music" | "silence";
  id: string | null;
  topic: string;
  title: string;
  file: string | null;
  offsetMs: number;
  remainingMs: number;
  // When this segment ends on the station clock.
  endTime: number;
};

export async function resolveAudioUrl(audioUrl: string): Promise<string | null> {
  const clean = audioUrl.split("?")[0] ?? audioUrl;
  if (clean.startsWith("/api/library/")) {
    const id = clean.slice("/api/library/".length);
    const track = (await listTracks()).find((item) => item.id === id);
    const file = track ? trackFilePath(track) : null;
    return file && existsSync(file) ? file : null;
  }
  if (clean.startsWith("/api/callin/audio/")) {
    const file = callinFile(clean.slice("/api/callin/audio/".length));
    return file && existsSync(file) ? file : null;
  }
  if (clean.startsWith("/api/media/")) {
    const file = mediaPath(clean.slice("/api/media/".length));
    return file && existsSync(file) ? file : null;
  }
  if (clean.startsWith("/music/")) {
    const name = path.basename(clean);
    if (!/^[\w.-]+$/.test(name)) return null;
    const file = path.join(process.cwd(), "public", "music", name);
    const root = path.resolve(path.join(process.cwd(), "public", "music"));
    const full = path.resolve(file);
    if (!full.startsWith(root + path.sep)) return null;
    return existsSync(full) ? full : null;
  }
  return null;
}

type Slot = { version: number; station: Station };

export function getStation() {
  const globalStore = globalThis as typeof globalThis & { __okanaganRadio?: Slot };
  if (!globalStore.__okanaganRadio || globalStore.__okanaganRadio.version !== VERSION) {
    globalStore.__okanaganRadio?.station.stop();
    const station = new Station();
    station.start();
    globalStore.__okanaganRadio = { version: VERSION, station };
  }
  return globalStore.__okanaganRadio.station;
}
