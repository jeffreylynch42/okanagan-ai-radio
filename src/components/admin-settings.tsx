"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type HostSettings = { name: string; voice: string; persona: string; voiceStyle: string };
type StationSettings = {
  host: HostSettings;
  cohost: HostSettings;
  hostSpeed: number;
  extraDirections: string;
  callinTopicsEnabled: boolean;
  voteRemindersEnabled: boolean;
  localUpdatesEnabled: boolean;
};
type Payload = { settings: StationSettings; defaults: StationSettings; voices: string[]; updatedAt: number | null };

const PERSONA_HINT = {
  host: "Optional. e.g. Laid-back valley local who loves the lake and a good hockey game.",
  cohost: "Optional. e.g. Quick with a comeback, playful, always teasing their partner.",
};

export function AdminSettings() {
  const [data, setData] = useState<Payload | null>(null);
  const [draft, setDraft] = useState<StationSettings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [status, setStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const apply = useCallback((payload: Payload) => {
    setData(payload);
    setDraft(structuredClone(payload.settings));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/settings", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Couldn't load the settings.");
        return (await response.json()) as Payload;
      })
      .then((payload) => {
        if (!cancelled) apply(payload);
      })
      .catch(() => {
        if (!cancelled) setLoadError("Couldn't load the settings. Refresh the page to try again.");
      });
    return () => {
      cancelled = true;
    };
  }, [apply]);

  const dirty = Boolean(data && draft && JSON.stringify(data.settings) !== JSON.stringify(draft));

  function setHost(which: "host" | "cohost", field: keyof HostSettings, value: string) {
    setDraft((current) => (current ? { ...current, [which]: { ...current[which], [field]: value } } : current));
    setStatus(null);
  }

  function setField<K extends keyof StationSettings>(field: K, value: StationSettings[K]) {
    setDraft((current) => (current ? { ...current, [field]: value } : current));
    setStatus(null);
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(draft),
      });
      const body = (await response.json().catch(() => null)) as (Payload & { error?: string }) | null;
      if (!response.ok || !body || !body.settings) {
        setStatus({ kind: "error", text: body?.error || "Couldn't save the settings." });
        return;
      }
      apply(body);
      setStatus({ kind: "saved", text: "Saved. Changes start with the next break." });
    } catch {
      setStatus({ kind: "error", text: "Couldn't save the settings. Check your connection." });
    } finally {
      setSaving(false);
    }
  }

  async function reset() {
    setSaving(true);
    setStatus(null);
    try {
      const response = await fetch("/api/admin/settings/reset", { method: "POST" });
      const body = (await response.json().catch(() => null)) as (Payload & { error?: string }) | null;
      if (!response.ok || !body || !body.settings) {
        setStatus({ kind: "error", text: body?.error || "Couldn't reset the settings." });
        return;
      }
      apply(body);
      setStatus({ kind: "saved", text: "Reset to the station defaults." });
    } catch {
      setStatus({ kind: "error", text: "Couldn't reset the settings. Check your connection." });
    } finally {
      setSaving(false);
      setConfirmReset(false);
    }
  }

  if (loadError) return <p className="text-sm text-destructive">{loadError}</p>;
  if (!data || !draft) return <p className="text-sm text-muted-foreground">Loading settings…</p>;

  const hostCard = (which: "host" | "cohost", label: string) => {
    const host = draft[which];
    return (
      <section className="station-card space-y-3 p-5">
        <h2 className="font-display text-2xl">{label}</h2>
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Name</span>
          <Input value={host.name} maxLength={40} onChange={(e) => setHost(which, "name", e.target.value)} />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Voice</span>
          <select
            value={host.voice}
            onChange={(e) => setHost(which, "voice", e.target.value)}
            className="h-11 w-full rounded-2xl border border-border bg-black/25 px-3 text-base text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {(data.voices.includes(host.voice) ? data.voices : [host.voice, ...data.voices]).map((voice) => (
              <option key={voice} value={voice} className="bg-background text-foreground">
                {voice}
                {voice === data.defaults[which].voice ? " (default)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Personality</span>
          <Textarea
            value={host.persona}
            maxLength={400}
            placeholder={PERSONA_HINT[which]}
            onChange={(e) => setHost(which, "persona", e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-muted-foreground">Delivery style (how the voice sounds)</span>
          <Textarea
            value={host.voiceStyle}
            maxLength={400}
            className="min-h-32"
            onChange={(e) => setHost(which, "voiceStyle", e.target.value)}
          />
        </label>
      </section>
    );
  };

  const toggle = (field: "callinTopicsEnabled" | "voteRemindersEnabled" | "localUpdatesEnabled", label: string, hint: string) => (
    <label className="flex items-start justify-between gap-3 text-sm">
      <span>
        <span className="block text-foreground">{label}</span>
        <span className="block text-xs text-muted-foreground">{hint}</span>
      </span>
      <input
        type="checkbox"
        role="switch"
        className="mt-1 h-6 w-6 shrink-0 accent-[var(--primary)]"
        checked={draft[field]}
        onChange={(e) => setField(field, e.target.checked)}
      />
    </label>
  );

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        Change the hosts, their voices and what airs. Saved changes start with the next break, and everyone hears the
        same thing.
      </p>
      {hostCard("host", "Host 1")}
      {hostCard("cohost", "Host 2")}

      <section className="station-card space-y-3 p-5">
        <h2 className="font-display text-2xl">Speaking speed</h2>
        <div className="flex items-center gap-3">
          <input
            type="range"
            min={0.9}
            max={1.4}
            step={0.05}
            value={draft.hostSpeed}
            aria-label="Speaking speed"
            className="w-full accent-[var(--primary)]"
            onChange={(e) => setField("hostSpeed", Number(e.target.value))}
          />
          <span className="w-14 text-right text-base tabular-nums text-foreground">{draft.hostSpeed.toFixed(2)}x</span>
        </div>
        <p className="text-xs text-muted-foreground">Default {data.defaults.hostSpeed.toFixed(2)}x. Higher is faster.</p>
      </section>

      <section className="station-card space-y-4 p-5">
        <h2 className="font-display text-2xl">Segments</h2>
        {toggle("callinTopicsEnabled", "Call-in topics", "The hosts share an odd story and ask listeners to pick a side.")}
        {toggle("voteRemindersEnabled", "Vote reminders", "Now and then a song intro asks listeners to smash that like button, or hit thumbs down if they don't like the song.")}
        {toggle("localUpdatesEnabled", "Local updates", "News, weather, roads and events. When off, those breaks become host chat.")}
      </section>

      <section className="station-card space-y-3 p-5">
        <h2 className="font-display text-2xl">Extra on-air directions</h2>
        <Textarea
          value={draft.extraDirections}
          maxLength={600}
          placeholder="Optional notes for the hosts, e.g. Mention the weekend farmers' market when it fits."
          onChange={(e) => setField("extraDirections", e.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          These shape tone only. The fact checks and station rules always still apply.
        </p>
      </section>

      {status ? (
        <p className={`text-sm ${status.kind === "error" ? "text-destructive" : "text-primary"}`} role="status">
          {status.text}
        </p>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Button type="button" onClick={save} disabled={saving || !dirty}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
        {dirty ? (
          <Button type="button" variant="ghost" onClick={() => setDraft(structuredClone(data.settings))} disabled={saving}>
            Undo changes
          </Button>
        ) : null}
      </div>

      <div className="station-card space-y-3 p-5">
        {confirmReset ? (
          <>
            <p className="text-sm text-foreground">Reset every setting on this page to the station defaults?</p>
            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="destructive" onClick={reset} disabled={saving}>
                Yes, reset
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmReset(false)} disabled={saving}>
                Cancel
              </Button>
            </div>
          </>
        ) : (
          <Button type="button" variant="outline" onClick={() => setConfirmReset(true)} disabled={saving}>
            Reset to defaults
          </Button>
        )}
        {data.updatedAt ? (
          <p className="text-xs text-muted-foreground">
            Last saved{" "}
            {new Date(data.updatedAt).toLocaleString("en-CA", { timeZone: "America/Vancouver" })}
          </p>
        ) : null}
      </div>
    </div>
  );
}
