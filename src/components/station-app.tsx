"use client";

import Image from "next/image";
import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { HOST_NAME } from "@/lib/config";
import type { PublicSegment, PublicState } from "@/lib/types";
import { CastButton, endCastSession } from "@/components/cast-button";
import { DownloadApp } from "@/components/download-app";
import { SongVote } from "@/components/song-vote";
import { CallIn } from "@/components/call-in";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

function topicLabel(topic: string) {
  switch (topic) {
    case "weather":
      return "Weather";
    case "news":
      return "Headlines";
    case "events":
      return "Around the valley";
    case "intro":
      return "Introducing a song";
    case "song":
      return "Song";
    case "request":
      return "Listener request";
    case "callin":
      return "Caller on the line";
    case "banter":
      return "From the booth";
    case "sponsor":
      return "Sponsor message";
    case "id":
      return "Station ID";
    default:
      return "On air";
  }
}

function clockMs(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function voiceNote(voice: PublicState["voice"]) {
  if (voice === "cloud") return "Everyone hears the same studio voice.";
  if (voice === "espeak") return "Shared local voice. Add a TTS key when you want a studio voice.";
  return "This device is speaking. Add a TTS key so every listener hears the same voice.";
}

function SpokenText({ text, progress }: { text: string; progress: number }) {
  const words = text.split(/\s+/).filter(Boolean);
  const cut = Math.min(words.length, Math.max(0, Math.floor(progress * words.length)));
  const spoken = words.slice(0, cut).join(" ");
  const upcoming = words.slice(cut).join(" ");
  return (
    <p className="text-lg leading-relaxed">
      {spoken ? <span className="text-primary">{spoken}</span> : null}
      {spoken && upcoming ? " " : null}
      {upcoming ? <span className="text-foreground/75">{upcoming}</span> : null}
    </p>
  );
}

// A short silent clip. Playing it inside the tap unlocks both audio elements, so
// the station can change tracks later without another tap (iOS especially).

function deviceId() {
  const key = "oar_device";
  try {
    let id = window.localStorage.getItem(key);
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      id = crypto.randomUUID();
      window.localStorage.setItem(key, id);
    }
    return id;
  } catch {
    return "";
  }
}

// Names the current /stream connection so /api/now can say which moment of the station its first byte was.
let streamSid = "";

function newStreamSid() {
  streamSid = `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return streamSid;
}

function nowUrl(live: boolean) {
  const params = new URLSearchParams({ live: live ? "1" : "0", player: "1" });
  if (streamSid) params.set("sid", streamSid);
  const id = deviceId();
  if (id) params.set("device", id);
  return `/api/now?${params}`;
}

function streamUrl(fresh: boolean) {
  const params = new URLSearchParams({ player: "1" });
  const id = deviceId();
  if (id) params.set("device", id);
  if (fresh) params.set("t", String(Date.now()));
  params.set("sid", newStreamSid());
  return `/stream?${params}`;
}

const SILENT_WAV =
  "data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQAAAAA=";

const ARTWORK = [
  { src: "/icon-512.png?v=2", sizes: "512x512", type: "image/png" },
  { src: "/icon-192.png?v=2", sizes: "192x192", type: "image/png" },
];

export function StationApp() {
  const [gate, setGate] = useState<"checking" | "locked" | "open">("checking");
  const [state, setState] = useState<PublicState | null>(null);
  // `joined` is "this device is tuned in". `needTap` means the browser blocked autoplay.
  const [joined, setJoined] = useState(false);
  const [needTap, setNeedTap] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [skew, setSkew] = useState(0);
  // How far the audible stream trails (negative) or leads the station clock, in ms.
  const [heardShift, setHeardShift] = useState(0);
  const [known, setKnown] = useState<PublicSegment[]>([]);
  const [streamMode, setStreamMode] = useState(true);
  const [requestText, setRequestText] = useState("");
  const [requestName, setRequestName] = useState("");
  const [requestNote, setRequestNote] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [passError, setPassError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const streamAudio = useRef<HTMLAudioElement>(null);
  const audioA = useRef<HTMLAudioElement>(null);
  const audioB = useRef<HTMLAudioElement>(null);
  const activeRef = useRef<"a" | "b">("a");
  const modeRef = useRef<"stream" | "clips">("stream");
  const streamTries = useRef(0);
  const joinedRef = useRef(false);
  const skewRef = useRef(0);
  const streamAheadRef = useRef<number | null>(null);
  const bufferedMsRef = useRef<number | null>(null);
  const streamStartRef = useRef<{ sid: string; ms: number } | null>(null);
  const overBufferTicks = useRef(0);
  const knownRef = useRef<PublicSegment[]>([]);
  const airingRef = useRef<string | null>(null);
  const spokenRef = useRef<string | null>(null);
  const autoTried = useRef(false);
  const stationNameRef = useRef("Okanagan Radio");
  const castingRef = useRef(false);
  const resumeAfterCastRef = useRef(false);
  const [casting, setCasting] = useState(false);

  const els = useCallback(() => {
    const a = audioA.current;
    const b = audioB.current;
    return activeRef.current === "a" ? { active: a, idle: b } : { active: b, idle: a };
  }, []);

  const pull = useCallback(async (live: boolean) => {
    const requestedSid = streamSid;
    const response = await fetch(nowUrl(live), { cache: "no-store" });
    if (response.status === 401) {
      setGate("locked");
      return null;
    }
    if (!response.ok) throw new Error("station");
    const data = (await response.json()) as PublicState;
    const nextSkew = data.serverNow - Date.now();
    skewRef.current = nextSkew;
    streamAheadRef.current = typeof data.streamAheadMs === "number" ? data.streamAheadMs : null;
    if (typeof data.streamStartMs === "number" && requestedSid) {
      // Tag it with the connection it was asked about, not whichever one is current when it lands.
      streamStartRef.current = { sid: requestedSid, ms: data.streamStartMs };
    }
    setSkew(nextSkew);
    stationNameRef.current = data.stationName;
    const merged = new Map<string, PublicSegment>();
    for (const segment of knownRef.current) merged.set(segment.id, segment);
    for (const segment of [data.segment, ...data.next]) if (segment) merged.set(segment.id, segment);
    const t = Date.now() + nextSkew;
    knownRef.current = [...merged.values()]
      .filter((segment) => segment.startTime + segment.durationMs > t - 60_000)
      .sort((x, y) => x.startTime - y.startTime);
    setKnown(knownRef.current);
    setState(data);
    setError(null);
    return data;
  }, []);

  const liveNowMs = () => Date.now() + skewRef.current;
  const segmentAt = (t: number) =>
    knownRef.current.find((segment) => segment.startTime <= t && t < segment.startTime + segment.durationMs) ?? null;

  // The call-in recorder asks for quiet while the mic is open. Muting (not pausing) keeps
  // the live timeline running; anything the phone paused for the mic is resumed after.
  const ducked = useRef<HTMLAudioElement[]>([]);
  const duckRadio = useCallback((on: boolean) => {
    const all = [streamAudio.current, audioA.current, audioB.current].filter((el): el is HTMLAudioElement => Boolean(el));
    if (on) {
      ducked.current = all.filter((el) => !el.paused);
      all.forEach((el) => (el.muted = true));
      return;
    }
    all.forEach((el) => (el.muted = false));
    ducked.current.forEach((el) => {
      if (el.paused) void el.play().catch(() => undefined);
    });
    ducked.current = [];
  }, []);

  const blocked = useCallback(() => {
    joinedRef.current = false;
    airingRef.current = null;
    setJoined(false);
    setNeedTap(true);
  }, []);

  const playAt = useCallback(
    (audio: HTMLAudioElement, segment: PublicSegment) => {
      audio.volume = 1;
      const begin = () => {
        const raw = Math.max(0, (liveNowMs() - segment.startTime) / 1000);
        // A tiny seek into a host clip cuts off the first words (MP3 encoder delay + buffer start).
        const offset = segment.kind === "talk" && raw < 2.5 ? 0 : raw;
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : segment.durationMs / 1000;
        if (offset > 0.4) audio.currentTime = Math.min(offset, Math.max(0, dur - 0.25));
        audio.play().catch((reason: unknown) => {
          if (reason instanceof DOMException && reason.name === "NotAllowedError") blocked();
        });
      };
      if (audio.readyState >= 3 && audio.dataset.sid === segment.id) begin();
      else audio.addEventListener("canplaythrough", begin, { once: true });
    },
    [blocked],
  );

  const stopSpeech = () => {
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  };

  const updateMediaSession = useCallback((segment: PublicSegment) => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: segment.title,
      artist: stationNameRef.current,
      album: "Live from Kelowna",
      artwork: ARTWORK,
    });
    navigator.mediaSession.playbackState = "playing";
  }, []);

  // Line the speakers up with the station clock: the segment airing right now,
  // at its live offset, with the next one loaded and waiting on the other element.
  const tick = useCallback(
    (force = false) => {
      if (castingRef.current || !joinedRef.current || modeRef.current !== "clips") return;
      const t = liveNowMs();
      const segment = segmentAt(t);
      const { active, idle } = els();
      if (!active || !idle) return;
      if (segment) {
        if (airingRef.current !== segment.id || force) {
          airingRef.current = segment.id;
          updateMediaSession(segment);
          stopSpeech();
          if (!segment.audioUrl) {
            active.pause();
            idle.pause();
            if (segment.script && "speechSynthesis" in window && (t - segment.startTime) / 1000 < 4) {
              spokenRef.current = segment.id;
              window.speechSynthesis.speak(new SpeechSynthesisUtterance(segment.script));
            }
          } else if (idle.dataset.sid === segment.id && idle.readyState >= 3 && !force) {
            // Preloaded through canplaythrough: swap with no gap.
            activeRef.current = activeRef.current === "a" ? "b" : "a";
            active.pause();
            playAt(idle, segment);
          } else {
            if (active.dataset.sid !== segment.id || force) {
              active.dataset.sid = segment.id;
              active.src = segment.audioUrl;
              active.load();
            }
            idle.pause();
            playAt(active, segment);
          }
        } else if (segment.audioUrl) {
          const el = els().active;
          if (el && el.dataset.sid === segment.id) {
            const want = (t - segment.startTime) / 1000;
            if (
              !el.paused &&
              Math.abs(el.currentTime - want) > 2.5 &&
              want < el.duration - 0.5 &&
              !(segment.kind === "talk" && want < 2.5)
            ) {
              el.currentTime = want;
            }
            if (el.paused && !el.ended && el.readyState >= 2) playAt(el, segment);
          }
        }
        const after = knownRef.current.find((item) => item.startTime >= segment.startTime + segment.durationMs - 50);
        const spare = els().idle;
        if (after?.audioUrl && spare && spare.dataset.sid !== after.id) {
          spare.dataset.sid = after.id;
          spare.src = after.audioUrl;
          spare.load();
        }
      }
    },
    [els, playAt, updateMediaSession],
  );

  const fallBackToClips = useCallback(() => {
    modeRef.current = "clips";
    setStreamMode(false);
    const stream = streamAudio.current;
    if (stream) {
      stream.pause();
      stream.removeAttribute("src");
      stream.load();
    }
  }, []);

  const playStream = useCallback(
    async (fresh: boolean) => {
      if (castingRef.current) return;
      const audio = streamAudio.current;
      if (!audio) throw new Error("stream");
      audio.volume = 1;
      const url = streamUrl(fresh);
      if (!audio.getAttribute("src")?.startsWith("/stream") || fresh) {
        audio.src = url;
        audio.load();
      }
      await audio.play();
    },
    [],
  );

  const join = useCallback(
    async (fromTap: boolean) => {
      if (fromTap && modeRef.current === "clips") {
        // Unlock the clip elements inside the tap (iOS).
        for (const el of [audioA.current, audioB.current]) {
          if (!el) continue;
          el.src = SILENT_WAV;
          el.dataset.sid = "";
          void el.play().catch(() => undefined);
        }
      }
      joinedRef.current = true;
      airingRef.current = null;
      setJoined(true);
      setNeedTap(false);
      setError(null);
      try {
        await pull(true);
        if (modeRef.current === "stream") {
          try {
            await playStream(fromTap || !streamAudio.current?.src);
          } catch (reason: unknown) {
            if (reason instanceof DOMException && reason.name === "NotAllowedError") {
              blocked();
              return;
            }
            console.warn("[radio] stream failed, using clip playback", reason);
            fallBackToClips();
            tick(true);
          }
        } else {
          tick(true);
        }
      } catch {
        setError("The station didn't answer. Check the connection and try again.");
      }
    },
    [blocked, playStream, pull, tick, fallBackToClips],
  );

  const leave = useCallback(() => {
    joinedRef.current = false;
    airingRef.current = null;
    setJoined(false);
    streamAudio.current?.pause();
    audioA.current?.pause();
    audioB.current?.pause();
    stopSpeech();
    if ("mediaSession" in navigator) navigator.mediaSession.playbackState = "paused";
    void pull(false);
  }, [pull]);

  const stopLocalAudio = useCallback(() => {
    const stream = streamAudio.current;
    if (stream) {
      stream.pause();
      stream.removeAttribute("src");
      stream.load();
    }
    audioA.current?.pause();
    audioB.current?.pause();
    stopSpeech();
  }, []);

  const onCastStart = useCallback(() => {
    resumeAfterCastRef.current = joinedRef.current;
    castingRef.current = true;
    setCasting(true);
    stopLocalAudio();
  }, [stopLocalAudio]);

  const onCastEnd = useCallback(() => {
    const shouldResume = resumeAfterCastRef.current;
    resumeAfterCastRef.current = false;
    castingRef.current = false;
    setCasting(false);
    if (shouldResume) void join(true);
  }, [join]);

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { required?: boolean; ok?: boolean }) => {
        setGate(data.required && !data.ok ? "locked" : "open");
      })
      .catch(() => setError("The station didn't answer."));
  }, []);

  // On open, try to tune straight in. If the browser refuses sound without a tap, ask for one.
  useEffect(() => {
    if (gate !== "open" || autoTried.current) return;
    autoTried.current = true;
    void join(false);
  }, [gate, join]);

  useEffect(() => {
    if (gate !== "open") return;
    let timer = 0;
    let stop = false;
    const loop = async () => {
      try {
        await pull(joinedRef.current);
        if (joinedRef.current) tick();
      } catch {
        setError("The station didn't answer. Check the connection and try again.");
      }
      if (stop) return;
      timer = window.setTimeout(loop, joinedRef.current ? 2000 : 5000);
    };
    timer = window.setTimeout(loop, 2000);
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [gate, pull, tick]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(Date.now());
      tick();
      // The /stream pipe runs ahead of the station clock and the browser buffers on top of that.
      // The server says which station moment the first byte of this connection was, and the audio
      // element's playback position says how far into it the speakers are, so the screen follows
      // the speakers exactly, whatever the buffering.
      const audio = streamAudio.current;
      if (joinedRef.current && modeRef.current === "stream" && audio && !audio.paused && audio.buffered.length) {
        const bufferedMs = Math.max(0, (audio.buffered.end(audio.buffered.length - 1) - audio.currentTime) * 1000);
        const smooth = bufferedMsRef.current == null ? bufferedMs : bufferedMsRef.current * 0.7 + bufferedMs * 0.3;
        bufferedMsRef.current = smooth;
        const start = streamStartRef.current;
        let shift: number;
        if (start && start.sid === streamSid && start.ms > 1e12) {
          const heardMs = start.ms + audio.currentTime * 1000;
          shift = heardMs - (Date.now() + skewRef.current);
        } else {
          // Mapping not known yet (first second): estimate from the buffer. Typical measured delay.
          shift = (streamAheadRef.current ?? 1400) - smooth - 2600;
        }
        setHeardShift(Math.round(Math.max(-30_000, Math.min(2_000, shift)) / 50) * 50);
        // Only a very long backlog (minutes of stall) is worth a reload, which is audible. A phone
        // that is merely a few seconds behind live keeps playing without a break.
        const behindMs = -shift;
        if (behindMs > 90_000) {
          overBufferTicks.current += 1;
          if (overBufferTicks.current > 40 && document.visibilityState === "visible") {
            overBufferTicks.current = 0;
            bufferedMsRef.current = null;
            void playStream(true).catch(() => undefined);
          }
        } else {
          overBufferTicks.current = 0;
        }
      } else if (modeRef.current !== "stream" || !joinedRef.current) {
        bufferedMsRef.current = null;
        setHeardShift(0);
      }
    }, 250);
    return () => window.clearInterval(id);
  }, [tick, playStream]);

  // Back from a sleeping tab, a dropped connection, or a lock screen: jump to live.
  useEffect(() => {
    const resync = () => {
      if (!joinedRef.current || castingRef.current) return;
      void pull(true)
        .then(() => {
          if (modeRef.current === "clips") tick(true);
          else if (streamAudio.current && streamAudio.current.paused) void playStream(true).catch(() => undefined);
        })
        .catch(() => undefined);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") resync();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", resync);
    window.addEventListener("pageshow", resync);
    window.addEventListener("focus", resync);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", resync);
      window.removeEventListener("pageshow", resync);
      window.removeEventListener("focus", resync);
    };
  }, [playStream, pull, tick]);

  useEffect(() => {
    const elsList = [audioA.current, audioB.current];
    const onEnded = () => {
      if (!joinedRef.current) return;
      tick();
      void pull(true).then(() => tick()).catch(() => undefined);
    };
    const onTrouble = (event: Event) => {
      const el = event.target as HTMLAudioElement;
      if (!joinedRef.current || el.dataset.sid === "" || el.src.startsWith("data:")) return;
      void pull(true)
        .then(() => tick(true))
        .catch(() => undefined);
    };
    for (const el of elsList) {
      el?.addEventListener("ended", onEnded);
      el?.addEventListener("error", onTrouble);
    }
    return () => {
      for (const el of elsList) {
        el?.removeEventListener("ended", onEnded);
        el?.removeEventListener("error", onTrouble);
      }
    };
  }, [pull, tick]);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;
    navigator.mediaSession.setActionHandler("play", () => void join(true));
    navigator.mediaSession.setActionHandler("pause", () => leave());
    navigator.mediaSession.setActionHandler("stop", () => leave());
    return () => {
      navigator.mediaSession.setActionHandler("play", null);
      navigator.mediaSession.setActionHandler("pause", null);
      navigator.mediaSession.setActionHandler("stop", null);
    };
  }, [join, leave]);

  useEffect(() => {
    const audio = streamAudio.current;
    if (!audio) return;
    const onError = () => {
      if (castingRef.current || !joinedRef.current || modeRef.current !== "stream") return;
      if (document.visibilityState !== "visible") return;
      streamTries.current += 1;
      if (streamTries.current <= 2) {
        void playStream(true).catch(() => undefined);
        return;
      }
      console.warn("[radio] stream gave up, using clip playback");
      fallBackToClips();
      tick(true);
    };
    const onPlaying = () => {
      streamTries.current = 0;
    };
    // A live stream never ends. If the server or network closed it, reconnect right away.
    const onEnded = () => {
      if (castingRef.current || !joinedRef.current || modeRef.current !== "stream") return;
      void playStream(true).catch(() => undefined);
    };
    audio.addEventListener("error", onError);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("ended", onEnded);
    // Playback that should be running but has not advanced for 10s (dead connection, not just a
    // slow one) gets a fresh connection. Short stalls are left alone so the buffer can refill.
    let lastTime = -1;
    let frozenTicks = 0;
    const watchdog = window.setInterval(() => {
      if (castingRef.current || !joinedRef.current || modeRef.current !== "stream" || audio.paused || audio.ended) {
        frozenTicks = 0;
        lastTime = -1;
        return;
      }
      if (audio.currentTime === lastTime) frozenTicks += 1;
      else frozenTicks = 0;
      lastTime = audio.currentTime;
      if (frozenTicks >= 10) {
        frozenTicks = 0;
        void playStream(true).catch(() => undefined);
      }
    }, 1000);
    return () => {
      window.clearInterval(watchdog);
      audio.removeEventListener("error", onError);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("ended", onEnded);
    };
  }, [playStream, tick, fallBackToClips]);

  const liveNow = now == null ? null : now + skew;
  // In stream mode the screen shows what is audible: the station clock moved back by the
  // measured stream and buffer delay.
  const heardNow = liveNow == null ? null : joined && streamMode ? liveNow + heardShift : liveNow;
  const heardSegment =
    joined && streamMode && heardNow != null
      ? known.find((item) => item.startTime <= heardNow && heardNow < item.startTime + item.durationMs) ?? null
      : null;
  const segment = heardSegment ?? state?.segment ?? null;
  const playing = joined;

  useEffect(() => {
    if (joined && streamMode && heardSegment) updateMediaSession(heardSegment);
  }, [joined, streamMode, heardSegment, updateMediaSession]);
  const onPlay = () => {
    if (castingRef.current) return;
    void join(true);
  };
  const onPause = () => {
    if (castingRef.current) {
      resumeAfterCastRef.current = false;
      endCastSession();
    }
    leave();
  };

  async function onUnlock(event: FormEvent) {
    event.preventDefault();
    setUnlocking(true);
    setPassError(null);
    const response = await fetch("/api/auth", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setUnlocking(false);
    if (!response.ok) {
      setPassError(body.error || "That passcode didn't match.");
      return;
    }
    setPasscode("");
    setGate("open");
  }

  async function onRequest(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    setRequestError(null);
    setRequestNote(null);
    let response: Response;
    try {
      response = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: requestText, name: requestName }),
      });
    } catch {
      setSending(false);
      setRequestError("We couldn't reach the station. Your message is still here, so try Send again.");
      return;
    }
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setSending(false);
    if (!response.ok) {
      setRequestError(body.error || "The request box didn't take that.");
      return;
    }
    setRequestText("");
    setRequestNote("You're in the queue. The host reads requests in order, then goes back to the rotation.");
    void pull(joinedRef.current);
  }

  const progress =
    segment && heardNow != null
      ? Math.min(1, Math.max(0, (heardNow - segment.startTime) / segment.durationMs))
      : 0;
  const clock =
    liveNow == null
      ? "Kelowna"
      : new Intl.DateTimeFormat("en-CA", {
          timeZone: "America/Vancouver",
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(liveNow));

  return (
    <div className="mx-auto grid w-full max-w-5xl gap-6 pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pb-[max(1.5rem,env(safe-area-inset-bottom))] md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] md:pt-[calc(2.5rem+env(safe-area-inset-top,0px))] md:pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      {gate === "open" && needTap && !joined ? (
        <div className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-[#07141c]/95 pl-[calc(1.5rem+env(safe-area-inset-left,0px))] pr-[calc(1.5rem+env(safe-area-inset-right,0px))] pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] text-center backdrop-blur">
          <Image
            src="/logo.jpg"
            alt="Okanagan Radio"
            width={220}
            height={220}
            unoptimized
            className="size-44 rounded-3xl shadow-2xl shadow-black/60 sm:size-56"
          />
          <p className="font-display text-3xl text-foreground">The station is on the air</p>
          <p className="max-w-xs text-sm text-muted-foreground">
            Your browser needs one tap before it will play sound. You&apos;ll join exactly what&apos;s playing right now.
          </p>
          <Button type="button" onClick={onPlay} className="h-16 rounded-full px-12 text-xl">
            Tune in
          </Button>
        </div>
      ) : null}
      <section className="flex flex-col gap-5">
        <header className="flex items-start justify-between gap-4">
          <Image
            src="/logo.jpg"
            alt="Okanagan Radio: sunset over the lake and vineyards"
            width={96}
            height={96}
            unoptimized
            priority
            className="size-20 shrink-0 rounded-2xl shadow-lg shadow-black/40 sm:size-24"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">Kelowna · Okanagan</p>
            <h1 className="font-display text-4xl leading-none text-foreground sm:text-5xl">
              {state?.stationName ?? "Okanagan AI Radio"}
            </h1>
            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              Internet radio from the Okanagan. Always on the air, and everyone hears the same thing at the same time.
            </p>
            <DownloadApp />
          </div>
          <div className="shrink-0 whitespace-nowrap rounded-full border border-border px-3 py-1 text-xs text-muted-foreground">
            {clock}
          </div>
        </header>

        {gate === "locked" ? (
          <form onSubmit={onUnlock} className="station-card space-y-4 p-5">
            <h2 className="font-display text-2xl">The door has a passcode</h2>
            <p className="text-sm text-muted-foreground">Jeff can share it with friends. The link stays unlisted.</p>
            <Input
              type="password"
              autoComplete="current-password"
              value={passcode}
              onChange={(event) => setPasscode(event.target.value)}
              placeholder="Passcode"
              aria-label="Station passcode"
            />
            {passError ? <p className="text-sm text-destructive">{passError}</p> : null}
            <Button type="submit" disabled={unlocking || !passcode}>
              {unlocking ? "Checking…" : "Come in"}
            </Button>
          </form>
        ) : (
          <PlayerCard
            gate={gate}
            playing={playing}
            casting={casting}
            error={error}
            segment={segment}
            progress={progress}
            state={state}
            onPlay={() => void onPlay()}
            onPause={onPause}
            onRetry={() => void join(false)}
            onCastStart={onCastStart}
            onCastEnd={onCastEnd}
          />
        )}

        {state ? (
          <p className="text-xs text-muted-foreground">
            {state.listeners} listening · {voiceNote(state.voice)}
            {playing ? " Stopping only stops it on this device. The station keeps going." : ""}
          </p>
        ) : null}

        <details className="station-card p-4 text-sm text-muted-foreground">
          <summary className="cursor-pointer text-foreground">Music credits</summary>
          <div className="mt-3 space-y-3">
            <p>
              Songs Jeff uploads in the{" "}
              <Link className="text-primary underline" href="/admin">
                song library
              </Link>{" "}
              play first.
            </p>
            <p>
              When the library is empty, these royalty-free excerpts play instead. They are by Kevin MacLeod
              (incompetech.com), licensed CC BY 4.0, and trimmed for a short bed.
            </p>
            <ul className="space-y-2">
              {(state?.credits ?? []).map((credit) => (
                <li key={credit.title}>
                  <a className="text-foreground underline" href={credit.licenseUrl}>
                    {credit.title}
                  </a>
                  {" · "}
                  {credit.credit}
                </li>
              ))}
            </ul>
            <p>
              Weather from{" "}
              <a className="underline" href="https://open-meteo.com/">
                Open-Meteo
              </a>
              . Headlines are titles and links back to the publisher. This is not an FM broadcast.
            </p>
          </div>
        </details>
      </section>

      <aside className="flex flex-col gap-4">
        <form onSubmit={onRequest} className="station-card space-y-3 p-5">
          <h2 className="font-display text-2xl">Ask the host</h2>
          <p className="text-sm text-muted-foreground">
            Try “the Rockets game” or “what’s happening with the Westside Road closure.” Requests play in order.
          </p>
          <Input
            value={requestName}
            onChange={(event) => setRequestName(event.target.value)}
            placeholder="Your name, optional"
            aria-label="Your name"
            maxLength={24}
            disabled={gate !== "open"}
          />
          <Input
            value={requestText}
            onChange={(event) => setRequestText(event.target.value)}
            placeholder={`What should ${state?.hostName || HOST_NAME} talk about?`}
            aria-label="Request"
            maxLength={180}
            disabled={gate !== "open"}
          />
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{requestText.length}/180</span>
            <Button type="submit" disabled={gate !== "open" || sending || requestText.trim().length < 3}>
              {sending ? "Sending…" : "Send to the host"}
            </Button>
          </div>
          {requestError ? <p className="text-sm text-destructive">{requestError}</p> : null}
          {requestNote ? <p className="text-sm text-primary">{requestNote}</p> : null}
        </form>

        <CallIn disabled={gate !== "open"} onRecordingChange={duckRadio} />

        <div className="station-card p-5">
          <h2 className="font-display text-2xl">Request line</h2>
          {state?.requests.length ? (
            <ol className="mt-3 space-y-3">
              {state.requests.map((item, index) => (
                <li key={item.id} className="rounded-2xl bg-black/20 px-3 py-2">
                  <p className="text-xs uppercase tracking-wide text-primary">
                    {item.status === "on-air" ? "On air" : `Waiting · ${index + 1}`}
                  </p>
                  <p className="text-sm text-foreground">
                    {item.name}: {item.text}
                  </p>
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              No requests waiting. The host stays on weather, headlines, and songs.
            </p>
          )}
        </div>
      </aside>
      <audio ref={streamAudio} playsInline preload="none" />
      <audio ref={audioA} playsInline preload="auto" />
      <audio ref={audioB} playsInline preload="auto" />
    </div>
  );
}

function PlayerCard({
  gate,
  playing,
  casting,
  error,
  segment,
  progress,
  state,
  onPlay,
  onPause,
  onRetry,
  onCastStart,
  onCastEnd,
}: {
  gate: "checking" | "locked" | "open";
  playing: boolean;
  casting: boolean;
  error: string | null;
  segment: PublicSegment | null;
  progress: number;
  state: PublicState | null;
  onPlay: () => void;
  onPause: () => void;
  onRetry: () => void;
  onCastStart: () => void;
  onCastEnd: () => void;
}) {
  const elapsed = segment ? segment.durationMs * progress : 0;
  return (
    <div className="station-card relative overflow-hidden p-5 sm:p-7">
      <div className="mb-6 flex items-center gap-3">
        <span className={`h-2.5 w-2.5 rounded-full ${playing || casting ? "bg-primary" : "bg-white/30"}`} />
        <span className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
          {gate === "checking"
            ? "Tuning in"
            : casting
              ? "On your speaker"
              : playing
                ? "Live"
                : segment
                  ? "On the air"
                  : "Ready"}
        </span>
        <span className="ml-auto flex items-center gap-3">
          {playing && !casting ? (
            <span className="flex h-4 items-end gap-1" aria-hidden>
              <span className="eq-bar h-full w-1 rounded-full bg-primary" />
              <span className="eq-bar h-full w-1 rounded-full bg-primary" />
              <span className="eq-bar h-full w-1 rounded-full bg-primary" />
              <span className="eq-bar h-full w-1 rounded-full bg-primary" />
            </span>
          ) : null}
          {gate === "open" ? (
            <CastButton onSessionStart={onCastStart} onSessionEnd={onCastEnd} />
          ) : null}
        </span>
      </div>

      <div className="flex items-center gap-5">
        <Button
          type="button"
          size="icon"
          aria-label={playing ? "Stop listening on this device" : "Tune in to the station"}
          disabled={gate !== "open"}
          onClick={playing ? onPause : onPlay}
          className="size-24 shrink-0 rounded-full text-lg"
        >
          {playing ? "Stop" : "Tune in"}
        </Button>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-[0.16em] text-primary">
            {segment ? topicLabel(segment.topic) : "Okanagan AI Radio"}
          </p>
          <h2 className="font-display text-3xl leading-tight" aria-live="polite">
            {segment?.title ?? (gate === "checking" ? "Tuning in from Kelowna…" : "Tune in")}
          </h2>
          {state?.hostName ? (
            <p className="mt-1 text-sm text-muted-foreground">Hosted by {state.hostName}</p>
          ) : null}
        </div>
      </div>

      <div className="mt-6 h-1 overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-primary" style={{ width: `${progress * 100}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        <span>{segment ? clockMs(elapsed) : "0:00"}</span>
        <span>{segment ? clockMs(segment.durationMs) : "0:00"}</span>
      </div>

      <div className="mt-5 min-h-24">
        {error ? (
          <div className="space-y-3">
            <p className="text-sm text-destructive">{error}</p>
            <Button type="button" variant="outline" onClick={onRetry}>
              Try again
            </Button>
          </div>
        ) : segment?.kind === "talk" && segment.script ? (
          <SpokenText text={segment.script} progress={progress} />
        ) : segment?.track ? (
          <SongCard segment={segment} libraryCount={state?.libraryCount ?? 0} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {gate === "checking"
              ? "Finding the signal."
              : "Tune in and you'll hear exactly what everyone else is hearing right now."}
          </p>
        )}
      </div>

      {segment?.stories.length ? (
        <ul className="mt-4 space-y-1 text-sm">
          {segment.stories.map((story) => (
            <li key={story.url}>
              <a className="text-primary underline" href={story.url} target="_blank" rel="noreferrer">
                {story.title}
              </a>
              <span className="text-muted-foreground"> · {story.source}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {state?.upNext.length ? (
        <div className="mt-5">
          <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Up next</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {state.upNext.map((item, index) => (
              <li key={`${item.title}-${index}`} className="rounded-full bg-black/25 px-3 py-1 text-xs text-foreground">
                {item.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SongCard({ segment, libraryCount }: { segment: PublicSegment; libraryCount: number }) {
  const track = segment.track;
  if (!track) return null;
  return (
    <div className="space-y-2">
      <p className="text-lg text-foreground">{track.title}</p>
      {track.artist ? <p className="text-sm text-muted-foreground">{track.artist}</p> : null}
      {track.description ? <p className="text-sm leading-relaxed text-foreground/90">{track.description}</p> : null}
      {track.credit ? <p className="text-sm text-primary">{track.credit}</p> : null}
      {segment.topic === "id" ? (
        <p className="text-sm text-muted-foreground">Station theme, between the songs.</p>
      ) : track.origin === "fallback" ? (
        <p className="text-sm text-muted-foreground">
          Royalty-free fallback{libraryCount === 0 ? " because the song library is empty" : ""}.{" "}
          <a className="underline" href={track.licenseUrl}>
            {track.license}
          </a>
          .
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">From the station library.</p>
      )}
      {track.trackId ? <SongVote key={track.trackId} trackId={track.trackId} /> : null}
    </div>
  );
}
