"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Vote = 1 | -1 | 0;

export function SongVote({ trackId }: { trackId: string }) {
  const [vote, setVote] = useState<Vote>(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/vote?trackId=${encodeURIComponent(trackId)}`, { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { vote?: Vote } | null) => {
        if (!cancelled && (body?.vote === 1 || body?.vote === -1 || body?.vote === 0)) {
          setVote(body.vote);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [trackId]);

  async function send(next: Vote) {
    if (busy) return;
    const previous = vote;
    const applied: Vote = next === previous ? 0 : next;
    setVote(applied);
    setBusy(true);
    try {
      const response = await fetch("/api/vote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ trackId, vote: applied }),
      });
      const body = (await response.json().catch(() => ({}))) as { vote?: Vote };
      if (!response.ok) {
        setVote(previous);
        return;
      }
      if (body.vote === 1 || body.vote === -1 || body.vote === 0) setVote(body.vote);
    } catch {
      setVote(previous);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 flex items-center gap-2">
      <Button
        type="button"
        size="icon"
        variant={vote === 1 ? "default" : "outline"}
        aria-label="Like this song"
        aria-pressed={vote === 1}
        disabled={busy}
        onClick={() => void send(1)}
        className="size-11"
      >
        <ThumbUp />
      </Button>
      <Button
        type="button"
        size="icon"
        variant={vote === -1 ? "default" : "outline"}
        aria-label="Dislike this song"
        aria-pressed={vote === -1}
        disabled={busy}
        onClick={() => void send(-1)}
        className="size-11"
      >
        <ThumbDown />
      </Button>
    </div>
  );
}

function ThumbUp() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <path d="M14.6 8.4 14 5.2A2.2 2.2 0 0 0 11.8 3h-.3l-4.2 5.4A3 3 0 0 0 7 10.2V19a2 2 0 0 0 2 2h7.4a3 3 0 0 0 3-2.4l1.4-6.4A2.5 2.5 0 0 0 18.3 9H14.6ZM5 10H3v11h2a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1Z" />
    </svg>
  );
}

function ThumbDown() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden>
      <path d="m9.4 15.6.6 3.2A2.2 2.2 0 0 0 12.2 21h.3l4.2-5.4A3 3 0 0 0 17 13.8V5a2 2 0 0 0-2-2H7.6a3 3 0 0 0-3 2.4L3.2 11.8A2.5 2.5 0 0 0 5.7 15H9.4ZM19 14h2V3h-2a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1Z" />
    </svg>
  );
}
