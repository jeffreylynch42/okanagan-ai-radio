"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import type { PublicSegment, PublicState } from "@/lib/types";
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
    case "banter":
      return "From the booth";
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

export function StationApp() {
  const [gate, setGate] = useState<"checking" | "locked" | "open">("checking");
  const [state, setState] = useState<PublicState | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [skew, setSkew] = useState(0);
  const [requestText, setRequestText] = useState("");
  const [requestName, setRequestName] = useState("");
  const [requestNote, setRequestNote] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [passcode, setPasscode] = useState("");
  const [passError, setPassError] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const playingRef = useRef(false);
  const skewRef = useRef(0);
  const spokenRef = useRef<string | null>(null);

  const pull = useCallback(async (live: boolean) => {
    const response = await fetch(`/api/now?live=${live ? "1" : "0"}`, { cache: "no-store" });
    if (response.status === 401) {
      setGate("locked");
      return null;
    }
    if (!response.ok) throw new Error("station");
    const data = (await response.json()) as PublicState;
    const nextSkew = data.serverNow - Date.now();
    skewRef.current = nextSkew;
    setSkew(nextSkew);
    setState(data);
    setError(null);
    return data;
  }, []);

  useEffect(() => {
    fetch("/api/auth", { cache: "no-store" })
      .then((response) => response.json())
      .then((data: { required?: boolean; ok?: boolean }) => {
        setGate(data.required && !data.ok ? "locked" : "open");
      })
      .catch(() => setError("The station didn't answer."));
  }, []);

  useEffect(() => {
    if (gate !== "open") return;
    let timer = 0;
    let stop = false;
    const loop = async () => {
      try {
        await pull(playingRef.current);
      } catch {
        setError("The station didn't answer. Check the connection and try again.");
      }
      if (stop) return;
      timer = window.setTimeout(loop, playingRef.current ? 2000 : 5000);
    };
    void loop();
    return () => {
      stop = true;
      window.clearTimeout(timer);
    };
  }, [gate, pull]);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  const segment = state?.segment ?? null;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !playing || !segment) return;
    const liveOffset = () => Math.max(0, (Date.now() + skewRef.current - segment.startTime) / 1000);
    if (!segment.audioUrl) {
      audio.pause();
      if (spokenRef.current !== segment.id && segment.script && "speechSynthesis" in window && liveOffset() < 1.5) {
        spokenRef.current = segment.id;
        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(segment.script));
      }
      return;
    }
    if (audio.dataset.sid !== segment.id) {
      audio.dataset.sid = segment.id;
      audio.src = segment.audioUrl;
      const start = () => {
        const dur = Number.isFinite(audio.duration) ? audio.duration : segment.durationMs / 1000;
        audio.currentTime = Math.min(liveOffset(), Math.max(0, dur - 0.25));
        void audio.play().catch(() => undefined);
      };
      if (audio.readyState >= 1) start();
      else audio.addEventListener("loadedmetadata", start, { once: true });
      return;
    }
    if (Math.abs(audio.currentTime - liveOffset()) > 1.4) audio.currentTime = liveOffset();
    if (audio.paused) void audio.play().catch(() => undefined);
  }, [playing, segment]);

  async function onPlay() {
    playingRef.current = true;
    setPlaying(true);
    setError(null);
    try {
      const data = await pull(true);
      const next = data?.segment;
      const audio = audioRef.current;
      if (!next || !audio) return;
      if (!next.audioUrl) {
        if (next.script && "speechSynthesis" in window) {
          spokenRef.current = next.id;
          window.speechSynthesis.cancel();
          window.speechSynthesis.speak(new SpeechSynthesisUtterance(next.script));
        }
        return;
      }
      audio.dataset.sid = next.id;
      audio.src = next.audioUrl;
      const offset = Math.max(0, (Date.now() + skewRef.current - next.startTime) / 1000);
      const begin = () => {
        const dur = Number.isFinite(audio.duration) ? audio.duration : next.durationMs / 1000;
        audio.currentTime = Math.min(offset, Math.max(0, dur - 0.25));
        void audio.play();
      };
      if (audio.readyState >= 1) begin();
      else audio.addEventListener("loadedmetadata", begin, { once: true });
    } catch {
      setError("The station didn't answer. Check the connection and try again.");
    }
  }

  function onPause() {
    playingRef.current = false;
    setPlaying(false);
    audioRef.current?.pause();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    void pull(false);
  }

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
    const response = await fetch("/api/requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: requestText, name: requestName }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    setSending(false);
    if (!response.ok) {
      setRequestError(body.error || "The request box didn't take that.");
      return;
    }
    setRequestText("");
    setRequestNote("You're in the queue. The host reads requests in order, then goes back to the rotation.");
    void pull(playingRef.current);
  }

  const liveNow = now == null ? null : now + skew;
  const progress =
    segment && liveNow != null
      ? Math.min(1, Math.max(0, (liveNow - segment.startTime) / segment.durationMs))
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
    <div className="mx-auto grid w-full max-w-5xl gap-6 px-4 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] md:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] md:py-10">
      <section className="flex flex-col gap-5">
        <header className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.22em] text-primary">Kelowna · Okanagan</p>
            <h1 className="font-display text-4xl leading-none text-foreground sm:text-5xl">
              {state?.stationName ?? "Okanagan AI Radio"}
            </h1>
            <p className="mt-2 max-w-md text-sm text-muted-foreground">
              Friends-only internet radio. One shared station, not a private playlist.
            </p>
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
            error={error}
            segment={segment}
            progress={progress}
            state={state}
            onPlay={() => void onPlay()}
            onPause={onPause}
            onRetry={() => void pull(playingRef.current)}
          />
        )}

        {state ? (
          <p className="text-xs text-muted-foreground">
            {state.listeners} listening · {voiceNote(state.voice)}
            {playing ? " Pause only mutes you. The station keeps going." : ""}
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
              play first. He makes those in Suno and uploads the MP3s. This app never calls Suno.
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
            placeholder="What should Riley talk about?"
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
      <audio ref={audioRef} playsInline preload="auto" />
    </div>
  );
}

function PlayerCard({
  gate,
  playing,
  error,
  segment,
  progress,
  state,
  onPlay,
  onPause,
  onRetry,
}: {
  gate: "checking" | "locked" | "open";
  playing: boolean;
  error: string | null;
  segment: PublicSegment | null;
  progress: number;
  state: PublicState | null;
  onPlay: () => void;
  onPause: () => void;
  onRetry: () => void;
}) {
  const elapsed = segment ? segment.durationMs * progress : 0;
  return (
    <div className="station-card relative overflow-hidden p-5 sm:p-7">
      <div className="mb-6 flex items-center gap-3">
        <span className={`h-2.5 w-2.5 rounded-full ${playing ? "bg-primary" : "bg-white/30"}`} />
        <span className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
          {gate === "checking" ? "Tuning in" : playing ? "Live" : segment ? "Live on the station" : "Ready"}
        </span>
        {playing ? (
          <span className="ml-auto flex h-4 items-end gap-1" aria-hidden>
            <span className="eq-bar h-full w-1 rounded-full bg-primary" />
            <span className="eq-bar h-full w-1 rounded-full bg-primary" />
            <span className="eq-bar h-full w-1 rounded-full bg-primary" />
            <span className="eq-bar h-full w-1 rounded-full bg-primary" />
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-5">
        <Button
          type="button"
          size="icon"
          aria-label={playing ? "Pause your player" : "Play the station"}
          disabled={gate !== "open"}
          onClick={playing ? onPause : onPlay}
          className="size-24 shrink-0 rounded-full text-lg"
        >
          {playing ? "Pause" : "Play"}
        </Button>
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-[0.16em] text-primary">
            {segment ? topicLabel(segment.topic) : "Okanagan AI Radio"}
          </p>
          <h2 className="font-display text-3xl leading-tight" aria-live="polite">
            {segment?.title ?? (gate === "checking" ? "Tuning in from Kelowna…" : "Hit play")}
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
              : "You'll join the same queue as everyone else with this link. Pause when you're done so the station can rest."}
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
    </div>
  );
}
