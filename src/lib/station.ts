import { randomUUID } from "crypto";
import { loadConfig } from "@/lib/config";
import { emptyBrief, fetchBrief } from "@/lib/content";
import { FALLBACK_TRACKS, fallbackCredits, type FallbackTrack } from "@/lib/fallback-music";
import { listTracks, trackExists, type LibraryTrack } from "@/lib/library";
import { maybeRewrite } from "@/lib/llm";
import { reviewSubmission } from "@/lib/review";
import { researchTopic } from "@/lib/research";
import { chooseTrackIndex, songFamily } from "@/lib/rotation";
import {
  nextBanterTheme,
  writeFallbackIntro,
  writeLibraryIntro,
  writeTalk,
  type BanterTheme,
  type ScriptContext,
} from "@/lib/script";
import { availableVoice, estimateSpeechMs, synthesize } from "@/lib/tts";
import type { ContentBrief, PublicSegment, PublicState, PublicTrack } from "@/lib/types";

const ROTATION = ["id", "weather", "song", "news", "song", "events", "song", "banter", "song"] as const;
const VERSION = 3;
const LISTENER_TTL_MS = 90_000;

type TalkTopic = "id" | "weather" | "news" | "events" | "banter" | "request";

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
};

type ListenerRequest = {
  id: string;
  name: string;
  text: string;
  visitorId: string;
  createdAt: number;
  status: "queued" | "on-air" | "played";
};

class Station {
  private segments: Segment[] = [];
  private rotationIndex = 0;
  private libraryIndex = 0;
  private recentSongFamilies: string[] = [];
  private lastBanterTheme: BanterTheme | null = null;
  private jingleIndex = 0;
  private fallbackIndex = 0;
  private requests: ListenerRequest[] = [];
  private recent: ListenerRequest[] = [];
  private hits = new Map<string, number[]>();
  private listeners = new Map<string, number>();
  private brief: ContentBrief | null = null;
  private briefPromise: Promise<ContentBrief> | null = null;
  private gate: Promise<void> = Promise.resolve();
  private timer: NodeJS.Timeout | null = null;
  private lastEngine: PublicState["voice"] | null = null;

  start() {
    if (this.timer) return;
    void availableVoice().then((voice) => {
      if (!this.lastEngine) this.lastEngine = voice;
    });
    this.timer = setInterval(() => {
      if (this.listeners.size === 0) return;
      void this.enqueue(() => this.fill());
    }, 1000);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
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

  async snapshot(visitorId: string, live: boolean): Promise<PublicState> {
    this.touch(visitorId, live);
    const needsCurrent = live && !this.current(Date.now());
    if (needsCurrent) await this.enqueue(() => this.fill());
    else if (this.listeners.size > 0) void this.enqueue(() => this.fill());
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
      this.hits.set(key, [...times, item.createdAt].slice(-20));
      return {
        status: 201,
        body: { request: { id: item.id, name: item.name, text: item.text, status: item.status } },
      };
    });
  }

  private async fill() {
    const now = Date.now();
    this.prune(now);
    if (this.listeners.size === 0) return;
    const current = this.current(now);
    if (!current) {
      if (this.scheduledUntil() <= now + 250) await this.appendNext(now);
      return;
    }
    const end = current.startTime + current.durationMs;
    const hasFollow = this.segments.some((segment) => segment.startTime >= end - 40);
    if (!hasFollow && end - now < 22_000) await this.appendNext(now);
  }

  private async appendNext(now: number) {
    const start = Math.max(now, this.scheduledUntil());
    const underrun = this.segments.length > 0 && start <= now + 800;
    const slot = await this.takeSlot();
    if (slot.kind === "jingle") {
      const segment = this.songSegment(slot.choice, start);
      segment.topic = "id";
      this.segments.push(segment);
      console.log(`[radio] station id "${slot.choice.title}"`);
      return;
    }
    if (slot.kind === "music") {
      if (underrun) {
        this.segments.push(this.songSegment(slot.choice, start));
        return;
      }
      const intro = await this.introSegment(slot.choice, start);
      this.segments.push(intro);
      this.segments.push(this.songSegment(slot.choice, intro.startTime + intro.durationMs));
      console.log(`[radio] intro+song "${slot.choice.title}"`);
      return;
    }
    if (slot.kind !== "talk") return;
    try {
      const talk = await this.talkSegment(slot.topic, start);
      this.segments.push(talk);
      console.log(`[radio] ${talk.topic} ${Math.round(talk.durationMs / 1000)}s`);
    } catch (error) {
      console.error("[radio] talk failed", error);
      const choice = this.fallbackChoice();
      this.segments.push(this.songSegment(choice, start));
    }
  }

  private async takeSlot(depth = 0): Promise<
    { kind: "talk"; topic: TalkTopic } | { kind: "music" | "jingle"; choice: Choice }
  > {
    const slot = ROTATION[this.rotationIndex % ROTATION.length]!;
    const queued = this.requests.some((item) => item.status === "queued");
    this.rotationIndex += 1;
    if (queued && slot !== "song" && slot !== "id") return { kind: "talk", topic: "request" };
    if (slot === "song") return { kind: "music", choice: await this.takeTrack() };
    if (slot === "id") {
      const jingle = await this.takeJingle();
      if (jingle) return { kind: "jingle", choice: jingle };
    }
    if ((slot === "news" || slot === "events") && depth < ROTATION.length) {
      const brief = await this.ensureBrief();
      const items = slot === "news" ? brief.news : brief.events;
      if (!items.length) return this.takeSlot(depth + 1);
    }
    return { kind: "talk", topic: slot };
  }

  private async takeTrack(): Promise<Choice> {
    const tracks = (await listTracks()).filter((track) => track.role !== "id");
    if (tracks.length) {
      let cursor = this.libraryIndex;
      for (let attempt = 0; attempt < tracks.length; attempt += 1) {
        const index = chooseTrackIndex(tracks, cursor, this.recentSongFamilies);
        const track = tracks[index]!;
        cursor = index + 1;
        if (await trackExists(track)) {
          this.libraryIndex = cursor;
          this.recentSongFamilies.push(songFamily(track.title));
          this.recentSongFamilies = this.recentSongFamilies.slice(-20);
          return this.libraryChoice(track);
        }
      }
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

  private publicTrack(choice: Choice): PublicTrack {
    return {
      origin: choice.origin,
      title: choice.title,
      artist: choice.artist,
      credit: choice.credit,
      description: choice.description,
      license: choice.license,
      licenseUrl: choice.licenseUrl,
      sourceUrl: choice.sourceUrl,
    };
  }

  private async introSegment(choice: Choice, startTime: number): Promise<Segment> {
    const script =
      choice.origin === "library"
        ? writeLibraryIntro(choice)
        : writeFallbackIntro(choice);
    const spoken = await this.speak(script);
    return {
      id: randomUUID(),
      kind: "talk",
      topic: "intro",
      title: `Introducing ${choice.title}`,
      script,
      audioUrl: spoken.audioUrl,
      startTime,
      durationMs: spoken.durationMs,
      track: this.publicTrack(choice),
      stories: [],
      request: null,
    };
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
      hostName: config.hostName,
      city: config.city,
      region: config.region,
      now: new Date(),
      timeZone: config.timezone,
      brief,
      lastBanterTheme: this.lastBanterTheme,
    };
    let active: TalkTopic = topic;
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
    if (active === "banter") {
      ctx.banterTheme = nextBanterTheme(ctx.now, ctx.timeZone, brief, this.lastBanterTheme);
      this.lastBanterTheme = ctx.banterTheme;
    }
    const draft = writeTalk(active, ctx);
    const rewritten = active === "id" ? { text: draft } : await maybeRewrite(draft);
    const spoken = await this.speak(rewritten.text);
    if (request) {
      const queued = this.requests.find((item) => item.id === request.id);
      if (queued) queued.status = "on-air";
    }
    const titles: Record<TalkTopic, string> = {
      id: config.stationName,
      weather: `${config.city} weather`,
      news: "Okanagan headlines",
      events: "Around the valley",
      banter: "From the booth",
      request: request ? `Request from ${request.name}` : "From the booth",
    };
    return {
      id: randomUUID(),
      kind: "talk",
      topic: active,
      title: titles[active],
      script: rewritten.text,
      audioUrl: spoken.audioUrl,
      startTime,
      durationMs: spoken.durationMs,
      track: null,
      stories: stories.filter((story) => story.url),
      request,
    };
  }

  private async speak(script: string) {
    const audio = await synthesize(script);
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
      this.segments.find((segment) => segment.startTime <= now && now < segment.startTime + segment.durationMs) ??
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
    const future = this.segments.filter((segment) => !current || segment.startTime > current.startTime);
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
      listeners: this.listeners.size,
      voice: this.lastEngine ?? (config.ttsApiKey ? "cloud" : "browser"),
      libraryCount: tracks.length,
      segment: current ? this.publish(current) : null,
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
    return {
      id: segment.id,
      kind: segment.kind,
      topic: segment.topic,
      title: segment.title,
      script: segment.script,
      audioUrl: segment.audioUrl,
      startTime: segment.startTime,
      durationMs: segment.durationMs,
      track: segment.track,
      stories: segment.stories,
      request: segment.request ? { name: segment.request.name, text: segment.request.text } : null,
    };
  }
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
