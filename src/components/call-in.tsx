"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

const MAX_SECONDS = 30;
const MIN_MS = 1000;
const MAX_BYTES = 2 * 1024 * 1024;

type Phase = "idle" | "asking" | "recording" | "recorded" | "sending" | "sent" | "denied" | "error";

// Chrome and Firefox record webm or ogg with opus. iOS Safari only records mp4 with aac.
function pickMime() {
  if (typeof MediaRecorder === "undefined") return null;
  const wanted = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/ogg;codecs=opus"];
  return wanted.find((type) => MediaRecorder.isTypeSupported(type)) ?? "";
}

function extFor(type: string) {
  if (type.includes("mp4") || type.includes("aac")) return "m4a";
  if (type.includes("ogg")) return "ogg";
  return "webm";
}

/**
 * "Call the station": record up to 30 seconds, listen back, send. Clean calls go on the air at the next host break.
 * `onRecordingChange(true)` is the page's cue to silence its own radio so the
 * microphone does not pick it up; it is called with `false` the moment the mic closes.
 */
export function CallIn({
  disabled,
  onRecordingChange,
}: {
  disabled: boolean;
  onRecordingChange: (recording: boolean) => void;
}) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [onAir, setOnAir] = useState(true);
  const [left, setLeft] = useState(MAX_SECONDS);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const blob = useRef<Blob | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const startedAt = useRef(0);
  const duck = useRef(onRecordingChange);
  useEffect(() => {
    duck.current = onRecordingChange;
  }, [onRecordingChange]);

  const closeMic = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    duck.current(false);
  }, []);

  const clearTake = useCallback(() => {
    blob.current = null;
    setPreviewUrl((url) => {
      if (url) URL.revokeObjectURL(url);
      return null;
    });
  }, []);

  useEffect(
    () => () => {
      const active = recorder.current;
      recorder.current = null;
      if (active && active.state !== "inactive") active.stop();
      closeMic();
    },
    [closeMic],
  );

  const stop = useCallback(() => {
    const active = recorder.current;
    if (active && active.state !== "inactive") active.stop();
  }, []);

  // A hidden tab loses the mic on phones, so close the take cleanly instead of losing it.
  useEffect(() => {
    if (phase !== "recording") return;
    const onHide = () => {
      if (document.visibilityState === "hidden") stop();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [phase, stop]);

  async function start() {
    setMessage(null);
    clearTake();
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setPhase("error");
      setMessage("This browser can't record. Try Chrome or Safari on your phone.");
      return;
    }
    setPhase("asking");
    let media: MediaStream;
    try {
      media = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
    } catch (reason) {
      const denied = reason instanceof DOMException && (reason.name === "NotAllowedError" || reason.name === "SecurityError");
      setPhase(denied ? "denied" : "error");
      setMessage(
        denied
          ? "The microphone is blocked. Allow it in your browser's site settings, then tap Try again."
          : "We couldn't find a microphone.",
      );
      return;
    }
    const mime = pickMime();
    let rec: MediaRecorder;
    try {
      rec = mime ? new MediaRecorder(media, { mimeType: mime }) : new MediaRecorder(media);
    } catch {
      media.getTracks().forEach((track) => track.stop());
      setPhase("error");
      setMessage("This browser can't record. Try Chrome or Safari on your phone.");
      return;
    }
    stream.current = media;
    recorder.current = rec;
    chunks.current = [];
    rec.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.current.push(event.data);
    };
    rec.onerror = () => {
      closeMic();
      setPhase("error");
      setMessage("The recording stopped unexpectedly. Try again.");
    };
    rec.onstop = () => {
      if (recorder.current !== rec) return;
      recorder.current = null;
      closeMic();
      const type = rec.mimeType || mime || "audio/webm";
      const took = new Blob(chunks.current, { type });
      chunks.current = [];
      if (Date.now() - startedAt.current < MIN_MS || took.size < 800) {
        setPhase("error");
        setMessage("That was too short. Hold on a little longer, then tap Stop.");
        return;
      }
      blob.current = took;
      setPreviewUrl(URL.createObjectURL(took));
      setPhase("recorded");
    };
    duck.current(true);
    startedAt.current = Date.now();
    setLeft(MAX_SECONDS);
    setPhase("recording");
    rec.start(250);
    timer.current = setInterval(() => {
      const remaining = MAX_SECONDS - Math.floor((Date.now() - startedAt.current) / 1000);
      setLeft(Math.max(0, remaining));
      if (remaining <= 0) stop();
    }, 250);
  }

  async function send() {
    const take = blob.current;
    if (!take) return;
    if (take.size > MAX_BYTES) {
      setPhase("error");
      setMessage("That recording is too big. Record a shorter one.");
      return;
    }
    setPhase("sending");
    setMessage(null);
    const body = new FormData();
    body.set("audio", take, `callin.${extFor(take.type)}`);
    body.set("name", name.trim());
    try {
      const response = await fetch("/api/callin", { method: "POST", body });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; onAir?: boolean };
      if (!response.ok) {
        setPhase("recorded");
        setMessage(payload.error || "That didn't go through. Your recording is still here, so try Send again.");
        return;
      }
      clearTake();
      setOnAir(payload.onAir !== false);
      setPhase("sent");
    } catch {
      setPhase("recorded");
      setMessage("We couldn't reach the station. Your recording is still here, so try Send again.");
    }
  }

  function again() {
    clearTake();
    setMessage(null);
    void start();
  }

  const busy = phase === "asking" || phase === "sending";
  return (
    <section className="station-card space-y-3 p-5" aria-label="Call the station">
      <h2 className="font-display text-2xl">Call the station</h2>
      {phase === "idle" || phase === "denied" || phase === "error" ? (
        <>
          <p className="text-sm text-muted-foreground">
            Leave the host a message, up to 30 seconds. If it&apos;s a good one, it plays on the air.
          </p>
          <Button type="button" onClick={() => void start()} disabled={disabled}>
            {phase === "idle" ? "Call the station" : "Try again"}
          </Button>
        </>
      ) : null}
      {phase === "asking" ? <p className="text-sm text-muted-foreground">Allow the microphone to start.</p> : null}
      {phase === "recording" ? (
        <div className="space-y-3">
          <p className="text-sm text-primary" role="status">
            <span className="mr-2 inline-block size-2 animate-pulse rounded-full bg-destructive align-middle" />
            Recording. The radio is quiet while you talk.
          </p>
          <p className="font-display text-4xl tabular-nums">0:{String(left).padStart(2, "0")}</p>
          <Button type="button" onClick={stop}>
            Stop
          </Button>
        </div>
      ) : null}
      {phase === "recorded" || phase === "sending" ? (
        <div className="space-y-3">
          {previewUrl ? <audio controls src={previewUrl} playsInline className="w-full" /> : null}
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="First name, optional"
            aria-label="Your first name"
            maxLength={20}
            autoComplete="given-name"
            disabled={busy}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void send()} disabled={busy}>
              {phase === "sending" ? "Sending…" : "Send"}
            </Button>
            <Button type="button" variant="outline" onClick={again} disabled={busy}>
              Re-record
            </Button>
          </div>
        </div>
      ) : null}
      {phase === "sent" ? (
        <div className="space-y-3">
          <p className="text-sm text-primary" role="status">
            {onAir
              ? "Thanks for calling! You're in line. The hosts will play your message at the next break and have a word about it."
              : "Thanks for calling! We weren't able to put that one on the air."}
          </p>
          <Button type="button" variant="outline" onClick={() => setPhase("idle")}>
            Call again
          </Button>
        </div>
      ) : null}
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
