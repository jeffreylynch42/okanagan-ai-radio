"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Callin = {
  id: string;
  name: string;
  status: "pending" | "approved" | "aired" | "rejected" | "skipped";
  createdAt: number;
  durationMs: number;
  bytes: number;
  transcript: string | null;
  skipReason: string | null;
  reaction: string | null;
};

const LABEL: Record<Callin["status"], string> = {
  pending: "On hold",
  approved: "Queued, plays at the next host break",
  skipped: "Auto-skipped",
  aired: "Aired",
  rejected: "Rejected",
};

function when(ms: number) {
  return new Date(ms).toLocaleString("en-CA", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Vancouver",
  });
}

export function AdminCallins() {
  const [callins, setCallins] = useState<Callin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch("/api/admin/callins", { cache: "no-store" });
    if (!response.ok) {
      setError("Couldn't load the call-ins.");
      return;
    }
    const body = (await response.json()) as { callins: Callin[] };
    setCallins(body.callins);
    setError(null);
  }, []);

  useEffect(() => {
    // Initial load; the callback only sets state after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [load]);

  async function act(id: string, action: "approve" | "reject" | "hold") {
    const response = await fetch(`/api/admin/callins/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      setError(body.error || "That didn't work.");
    }
    await load();
  }

  async function remove(id: string) {
    await fetch(`/api/admin/callins/${id}`, { method: "DELETE" });
    setConfirmId(null);
    await load();
  }

  const waiting = callins?.filter((item) => item.status === "approved").length ?? 0;
  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl">Call-ins</h2>
        <p className="text-xs text-muted-foreground">{waiting ? `${waiting} queued` : "Nothing queued"}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        Listeners record these on the station page. Each call is transcribed and screened automatically, then plays once
        at the next host break, followed by a short reaction from the hosts. Calls with bad language, threats, sexual
        content or personal info are skipped and kept here. Reject or Hold pulls a queued call; Approve overrules a skip.
      </p>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {callins && callins.length === 0 ? (
        <p className="station-card p-5 text-sm text-muted-foreground">No calls yet.</p>
      ) : null}
      <ol className="space-y-3">
        {callins?.map((item) => (
          <li key={item.id} className="station-card space-y-2 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-primary">{LABEL[item.status]}</p>
                <h3 className="font-display text-xl">{item.name || "No name given"}</h3>
                <p className="text-xs text-muted-foreground">
                  {when(item.createdAt)} · {Math.max(1, Math.round(item.durationMs / 1000))} s
                </p>
              </div>
            </div>
            {item.transcript ? <p className="text-sm">&ldquo;{item.transcript}&rdquo;</p> : null}
            {item.skipReason ? <p className="text-xs text-destructive">Skipped: {item.skipReason}</p> : null}
            {item.reaction ? <p className="text-xs text-muted-foreground">Hosts said: {item.reaction}</p> : null}
            <audio controls preload="none" src={`/api/admin/callins/${item.id}/audio`} className="w-full" />
            <div className="flex flex-wrap gap-2">
              {item.status === "pending" || item.status === "rejected" || item.status === "skipped" ? (
                <Button type="button" size="sm" onClick={() => void act(item.id, "approve")}>
                  Approve
                </Button>
              ) : null}
              {item.status === "aired" ? (
                <Button type="button" size="sm" variant="outline" onClick={() => void act(item.id, "approve")}>
                  Play again
                </Button>
              ) : null}
              {item.status === "approved" ? (
                <Button type="button" size="sm" variant="outline" onClick={() => void act(item.id, "hold")}>
                  Hold
                </Button>
              ) : null}
              {item.status !== "rejected" ? (
                <Button type="button" size="sm" variant="outline" onClick={() => void act(item.id, "reject")}>
                  Reject
                </Button>
              ) : null}
              {confirmId === item.id ? (
                <>
                  <Button type="button" size="sm" variant="destructive" onClick={() => void remove(item.id)}>
                    Delete for good
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmId(null)}>
                    Keep it
                  </Button>
                </>
              ) : (
                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmId(item.id)}>
                  Delete
                </Button>
              )}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
