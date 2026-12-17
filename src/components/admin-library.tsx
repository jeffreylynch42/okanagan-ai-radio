"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AdminCallins } from "@/components/admin-callins";
import { AdminListeners } from "@/components/admin-listeners";
import { AdminSettings } from "@/components/admin-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { LEAD_INSTRUMENTS, TEMPO_BANDS, VOCAL_TYPES, type TrackVariety } from "@/lib/library-model";

type Track = {
  id: string;
  title: string;
  artist: string;
  credit: string;
  description: string;
  durationMs: number;
  bytes: number;
  createdAt: number;
  role?: "song" | "id";
  variety?: TrackVariety;
};

type SongVoteRow = {
  id: string;
  title: string;
  likes: number;
  dislikes: number;
  net: number;
};

function clockMs(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function sizeLabel(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AdminLibrary() {
  const [phase, setPhase] = useState<"loading" | "unconfigured" | "locked" | "ready">("loading");
  const [tab, setTab] = useState<"library" | "settings">("library");
  const [passcode, setPasscode] = useState("");
  const [passError, setPassError] = useState<string | null>(null);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [credit, setCredit] = useState("");
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [stationId, setStationId] = useState(false);
  const [variety, setVariety] = useState<TrackVariety>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [voteRows, setVoteRows] = useState<SongVoteRow[] | null>(null);

  const loadTracks = useCallback(async () => {
    const response = await fetch("/api/admin/tracks", { cache: "no-store" });
    if (response.status === 401) {
      setPhase("locked");
      return;
    }
    if (!response.ok) throw new Error("library");
    const body = (await response.json()) as { tracks: Track[]; totalBytes: number };
    setTracks(body.tracks);
    setTotalBytes(body.totalBytes);
    setPhase("ready");
    const votes = await fetch("/api/admin/votes", { cache: "no-store" });
    if (votes.ok) {
      const payload = (await votes.json()) as { songs?: SongVoteRow[] };
      setVoteRows(Array.isArray(payload.songs) ? payload.songs : []);
    } else {
      setVoteRows([]);
    }
  }, []);

  useEffect(() => {
    fetch("/api/admin/login", { cache: "no-store" })
      .then((response) => response.json())
      .then(async (body: { configured?: boolean; ok?: boolean }) => {
        if (!body.configured) {
          setPhase("unconfigured");
          return;
        }
        if (!body.ok) {
          setPhase("locked");
          return;
        }
        await loadTracks();
      })
      .catch(() => setPhase("locked"));
  }, [loadTracks]);

  async function onUnlock(event: FormEvent) {
    event.preventDefault();
    setPassError(null);
    const response = await fetch("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ passcode }),
    });
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) {
      setPassError(body.error || "That admin passcode didn't match.");
      return;
    }
    setPasscode("");
    await loadTracks();
  }

  async function onUpload(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    if (!file) {
      setFormError("Choose an MP3.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setFormError("That MP3 is over 20 MB.");
      return;
    }
    const body = new FormData();
    body.set("file", file);
    body.set("title", title);
    body.set("artist", artist);
    body.set("credit", credit);
    body.set("description", description);
    body.set("role", stationId ? "id" : "song");
    if (variety.vocal) body.set("vocal", variety.vocal);
    if (variety.tempoBand) body.set("tempoBand", variety.tempoBand);
    if (variety.leadInstrument) body.set("leadInstrument", variety.leadInstrument);
    if (variety.feel) body.set("feel", variety.feel);
    if (variety.key) body.set("key", variety.key);
    if (variety.tempoBpm != null) body.set("tempoBpm", String(variety.tempoBpm));
    setBusy(true);
    const response = await fetch("/api/admin/tracks", { method: "POST", body });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!response.ok) {
      setFormError(payload.error || "The upload didn't land.");
      return;
    }
    setTitle("");
    setArtist("");
    setCredit("");
    setDescription("");
    setFile(null);
    setStationId(false);
    setVariety({});
    await loadTracks();
  }

  async function move(id: string, direction: "up" | "down") {
    const response = await fetch("/api/admin/tracks/move", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, direction }),
    });
    if (!response.ok) return;
    const body = (await response.json()) as { tracks: Track[] };
    setTracks(body.tracks);
  }

  async function saveVariety(id: string, next: TrackVariety) {
    const response = await fetch(`/api/admin/tracks/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ variety: next }),
    });
    if (!response.ok) return;
    const body = (await response.json()) as { track: Track };
    setTracks((current) => current.map((track) => (track.id === body.track.id ? { ...track, ...body.track } : track)));
  }

  async function remove(id: string) {
    const response = await fetch(`/api/admin/tracks/${id}`, { method: "DELETE" });
    if (!response.ok) return;
    setConfirmId(null);
    await loadTracks();
  }

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-5 pl-[calc(1rem+env(safe-area-inset-left,0px))] pr-[calc(1rem+env(safe-area-inset-right,0px))] pt-[calc(1.5rem+env(safe-area-inset-top,0px))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
      <header>
        <Link href="/" className="text-xs uppercase tracking-[0.18em] text-primary">
          Back to the station
        </Link>
        <h1 className="font-display mt-2 text-4xl">{phase === "ready" && tab === "settings" ? "Host & Station" : "Song library"}</h1>
        {phase === "ready" && tab === "settings" ? null : (
        <p className="mt-2 text-sm text-muted-foreground">
          Download MP3s from Suno and upload them here. There is no Suno connection. The host introduces each song
          from the title, credit, and description, in this order.
        </p>
        )}
      </header>

      {phase === "loading" ? <p className="text-sm text-muted-foreground">Opening the library…</p> : null}

      {phase === "unconfigured" ? (
        <div className="station-card space-y-2 p-5 text-sm text-muted-foreground">
          <p className="text-foreground">Set ADMIN_PASSCODE on the server, then restart it.</p>
          <p>Until then, uploads stay closed and the station plays the royalty-free fallback beds.</p>
        </div>
      ) : null}

      {phase === "locked" ? (
        <form onSubmit={onUnlock} className="station-card space-y-3 p-5">
          <h2 className="font-display text-2xl">Admin passcode</h2>
          <Input
            type="password"
            value={passcode}
            onChange={(event) => setPasscode(event.target.value)}
            placeholder="Admin passcode"
            aria-label="Admin passcode"
            autoComplete="current-password"
          />
          {passError ? <p className="text-sm text-destructive">{passError}</p> : null}
          <Button type="submit" disabled={!passcode}>
            Unlock library
          </Button>
        </form>
      ) : null}

      {phase === "ready" ? (
        <nav className="grid grid-cols-2 gap-2" aria-label="Admin sections">
          {(
            [
              ["library", "Library"],
              ["settings", "Host & Station"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className={`h-11 rounded-full border text-sm font-medium transition-colors ${
                tab === id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border text-foreground hover:bg-white/5"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      ) : null}

      {phase === "ready" && tab === "settings" ? <AdminSettings /> : null}

      {phase === "ready" && tab === "library" ? (
        <>
          <AdminListeners />
          <AdminCallins />
          <form onSubmit={onUpload} className="station-card space-y-3 p-5">
            <h2 className="font-display text-2xl">Upload an MP3</h2>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">MP3, up to 20 MB</span>
              <input
                key={tracks.length}
                type="file"
                accept="audio/mpeg,.mp3"
                className="block w-full text-sm text-foreground file:mr-3 file:rounded-full file:border-0 file:bg-primary file:px-3 file:py-2 file:text-sm file:text-primary-foreground"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">Title</span>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} required />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">Artist, optional</span>
              <Input
                value={artist}
                onChange={(event) => setArtist(event.target.value)}
                placeholder="Jeff Lynch"
                maxLength={80}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">Credit, optional</span>
              <Input
                value={credit}
                onChange={(event) => setCredit(event.target.value)}
                placeholder="Made with Suno"
                maxLength={80}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-muted-foreground">What the host should say</span>
              <Textarea
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="A slow one about the lake after dark."
                maxLength={280}
              />
              <span className="mt-1 block text-xs text-muted-foreground">{description.length}/280</span>
            </label>
            <VarietyFields value={variety} onChange={setVariety} />
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                className="mt-1"
                checked={stationId}
                onChange={(event) => setStationId(event.target.checked)}
              />
              <span>Station ID. Play this between segments, not as a regular song.</span>
            </label>
            {formError ? <p className="text-sm text-destructive">{formError}</p> : null}
            <Button type="submit" disabled={busy}>
              {busy ? "Uploading…" : stationId ? "Save station ID" : "Add to the rotation"}
            </Button>
          </form>

          <TrackGroup
            title="Rotation"
            empty="No songs yet. The station plays royalty-free beds until you upload one."
            tracks={tracks.filter((track) => track.role !== "id")}
            totalBytes={totalBytes}
            confirmId={confirmId}
            setConfirmId={setConfirmId}
            move={move}
            remove={remove}
            saveVariety={saveVariety}
          />
          <TrackGroup
            title="Station IDs"
            empty="No station theme yet. The host speaks a short ID instead."
            tracks={tracks.filter((track) => track.role === "id")}
            confirmId={confirmId}
            setConfirmId={setConfirmId}
            move={move}
            remove={remove}
          />
          <SongVotes rows={voteRows} />
        </>
      ) : null}
    </div>
  );
}

function TrackGroup({
  title,
  empty,
  tracks,
  totalBytes,
  confirmId,
  setConfirmId,
  move,
  remove,
  saveVariety,
}: {
  title: string;
  empty: string;
  tracks: Track[];
  totalBytes?: number;
  confirmId: string | null;
  setConfirmId: (id: string | null) => void;
  move: (id: string, direction: "up" | "down") => Promise<void>;
  remove: (id: string) => Promise<void>;
  saveVariety?: (id: string, variety: TrackVariety) => Promise<void>;
}) {
  return (
    <>
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl">{title}</h2>
        <p className="text-xs text-muted-foreground">
          {tracks.length} {title === "Station IDs" ? "theme" : "song"}
          {tracks.length === 1 ? "" : "s"}
          {totalBytes != null ? ` · ${sizeLabel(totalBytes)}` : ""}
        </p>
      </div>
      {tracks.length === 0 ? (
        <p className="station-card p-5 text-sm text-muted-foreground">{empty}</p>
      ) : (
        <ol className="space-y-3">
          {tracks.map((track, index) => (
            <li key={track.id} className="station-card space-y-2 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs text-primary">
                    {index + 1} · {clockMs(track.durationMs)} · {sizeLabel(track.bytes)}
                  </p>
                  <h3 className="font-display text-xl">{track.title}</h3>
                  {track.artist ? <p className="text-sm text-muted-foreground">{track.artist}</p> : null}
                </div>
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="outline" disabled={index === 0} onClick={() => void move(track.id, "up")}>
                    Up
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={index === tracks.length - 1}
                    onClick={() => void move(track.id, "down")}
                  >
                    Down
                  </Button>
                </div>
              </div>
              {track.credit ? <p className="text-sm text-primary">{track.credit}</p> : null}
              {track.description ? <p className="text-sm text-foreground/90">{track.description}</p> : null}
              {saveVariety ? (
                <TrackVarietyEditor track={track} onSave={(next) => saveVariety(track.id, next)} />
              ) : null}
              <audio controls preload="metadata" src={`/api/library/${track.id}`} className="w-full" />
              {confirmId === track.id ? (
                <div className="flex gap-2">
                  <Button type="button" variant="destructive" size="sm" onClick={() => void remove(track.id)}>
                    Delete this song
                  </Button>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                    Keep it
                  </Button>
                </div>
              ) : (
                <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmId(track.id)}>
                  Delete
                </Button>
              )}
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

function SongVotes({ rows }: { rows: SongVoteRow[] | null }) {
  return (
    <>
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl">Song votes</h2>
        <p className="text-xs text-muted-foreground">
          {rows ? `${rows.length} song${rows.length === 1 ? "" : "s"}` : "Loading…"}
        </p>
      </div>
      {!rows ? (
        <p className="station-card p-5 text-sm text-muted-foreground">Counting likes and dislikes…</p>
      ) : rows.length === 0 ? (
        <p className="station-card p-5 text-sm text-muted-foreground">
          No songs in the rotation yet. Votes will show up here once people start listening.
        </p>
      ) : (
        <ol className="space-y-3">
          {rows.map((row) => (
            <li key={row.id} className="station-card flex items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <h3 className="font-display text-xl">{row.title}</h3>
                <p className="text-sm text-muted-foreground">
                  {row.likes} like{row.likes === 1 ? "" : "s"} · {row.dislikes} dislike{row.dislikes === 1 ? "" : "s"}
                </p>
              </div>
              <p className="shrink-0 text-sm text-primary">
                Net {row.net > 0 ? "+" : ""}
                {row.net}
              </p>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}

const VOCAL_LABELS: Record<(typeof VOCAL_TYPES)[number], string> = {
  male: "Male",
  female: "Female",
  duet: "Duet",
};

const TEMPO_LABELS: Record<(typeof TEMPO_BANDS)[number], string> = {
  ballad: "Ballad",
  mid: "Mid",
  upbeat: "Upbeat",
};

const LEAD_LABELS: Record<(typeof LEAD_INSTRUMENTS)[number], string> = {
  "acoustic-guitar": "Acoustic guitar",
  piano: "Piano",
  fiddle: "Fiddle",
  "pedal-steel": "Pedal steel",
  telecaster: "Telecaster",
  mandolin: "Mandolin",
};

function VarietyFields({
  value,
  onChange,
}: {
  value: TrackVariety;
  onChange: (value: TrackVariety) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 text-sm">
      <label className="block">
        <span className="mb-1 block text-muted-foreground">Vocal</span>
        <select
          className="w-full rounded-md border border-input bg-background px-2 py-2"
          value={value.vocal ?? ""}
          onChange={(event) =>
            onChange({ ...value, vocal: (event.target.value || undefined) as TrackVariety["vocal"] })
          }
          aria-label="Vocal"
        >
          <option value="">Not set</option>
          {VOCAL_TYPES.map((item) => (
            <option key={item} value={item}>
              {VOCAL_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-muted-foreground">Tempo</span>
        <select
          className="w-full rounded-md border border-input bg-background px-2 py-2"
          value={value.tempoBand ?? ""}
          onChange={(event) =>
            onChange({ ...value, tempoBand: (event.target.value || undefined) as TrackVariety["tempoBand"] })
          }
          aria-label="Tempo"
        >
          <option value="">Not set</option>
          {TEMPO_BANDS.map((item) => (
            <option key={item} value={item}>
              {TEMPO_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
      <label className="col-span-2 block">
        <span className="mb-1 block text-muted-foreground">Lead instrument</span>
        <select
          className="w-full rounded-md border border-input bg-background px-2 py-2"
          value={value.leadInstrument ?? ""}
          onChange={(event) =>
            onChange({
              ...value,
              leadInstrument: (event.target.value || undefined) as TrackVariety["leadInstrument"],
            })
          }
          aria-label="Lead instrument"
        >
          <option value="">Not set</option>
          {LEAD_INSTRUMENTS.map((item) => (
            <option key={item} value={item}>
              {LEAD_LABELS[item]}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function TrackVarietyEditor({
  track,
  onSave,
}: {
  track: Track;
  onSave: (variety: TrackVariety) => Promise<void>;
}) {
  const [value, setValue] = useState<TrackVariety>(track.variety ?? {});
  const [busy, setBusy] = useState(false);
  // Reset the form when the saved track changes (React's "adjust state while rendering" pattern).
  const [shownFrom, setShownFrom] = useState(track.variety);
  if (shownFrom !== track.variety) {
    setShownFrom(track.variety);
    setValue(track.variety ?? {});
  }

  async function save() {
    setBusy(true);
    await onSave(value);
    setBusy(false);
  }

  return (
    <div className="space-y-2 rounded-lg border border-border/60 p-3">
      <p className="text-xs text-muted-foreground">Spacing. Keep similar songs from playing back to back.</p>
      <VarietyFields value={value} onChange={setValue} />
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void save()}>
        {busy ? "Saving…" : "Save spacing"}
      </Button>
    </div>
  );
}
