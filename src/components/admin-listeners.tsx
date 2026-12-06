"use client";

import { useCallback, useEffect, useState } from "react";

type Longest = {
  id: string;
  deviceType: string;
  start: number;
  startLabel: string;
  durationMs: number;
  durationLabel: string;
};

type Period = {
  label: string;
  listeners: number;
  hours: number;
  hoursLabel: string;
  longest: Longest[];
  returning: number;
  peak: number;
};

type Report = {
  timezone: string;
  excludeJeff: boolean;
  today: Period;
  last7Days: Period;
};

const DEVICE_LABEL: Record<string, string> = {
  iPhone: "iPhone",
  Android: "Android",
  Mac: "Mac",
  Windows: "Windows",
  Chromecast: "Chromecast",
  other: "Other",
};

function people(n: number) {
  return n === 1 ? "1 listener" : `${n} listeners`;
}

function PeriodCard({ period }: { period: Period }) {
  return (
    <div className="station-card space-y-3 p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-xl">{period.label}</h3>
        <p className="text-sm text-primary">{people(period.listeners)}</p>
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
        <div>
          <dt className="text-muted-foreground">Listening time</dt>
          <dd className="text-foreground">{period.hoursLabel}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Peak at once</dt>
          <dd className="text-foreground">{period.peak || "—"}</dd>
        </div>
        <div className="col-span-2">
          <dt className="text-muted-foreground">Came back on another day</dt>
          <dd className="text-foreground">{people(period.returning)}</dd>
        </div>
      </dl>
      {period.longest.length > 0 ? (
        <div>
          <p className="text-sm text-muted-foreground">Longest sessions</p>
          <ol className="mt-2 space-y-2">
            {period.longest.map((row) => (
              <li key={row.id} className="flex items-baseline justify-between gap-3 text-sm">
                <span className="text-foreground">
                  {DEVICE_LABEL[row.deviceType] ?? "Other"}
                  <span className="text-muted-foreground"> · {row.startLabel}</span>
                </span>
                <span className="shrink-0 text-primary">{row.durationLabel}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No sessions long enough to count yet.</p>
      )}
    </div>
  );
}

export function AdminListeners() {
  const [includeJeff, setIncludeJeff] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const response = await fetch(`/api/admin/listeners${includeJeff ? "?includeJeff=1" : ""}`, {
      cache: "no-store",
    });
    if (!response.ok) {
      setError("Couldn't load listener stats.");
      return;
    }
    const body = (await response.json()) as Report;
    setReport(body);
    setError(null);
  }, [includeJeff]);

  useEffect(() => {
    // Initial load; the callback only sets state after the fetch resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
    const timer = setInterval(() => void load(), 20_000);
    return () => clearInterval(timer);
  }, [load]);

  return (
    <section className="space-y-3">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="font-display text-2xl">Listeners</h2>
        <p className="text-xs text-muted-foreground">Times in America/Vancouver</p>
      </div>
      <label className="flex items-start gap-2 text-sm text-foreground">
        <input
          type="checkbox"
          className="mt-1"
          checked={!includeJeff}
          onChange={(event) => setIncludeJeff(!event.target.checked)}
        />
        <span>Hide my listening. Your device is the one that has signed in to admin.</span>
      </label>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {!report && !error ? <p className="text-sm text-muted-foreground">Counting listening sessions…</p> : null}
      {report ? (
        <div className="space-y-3">
          <PeriodCard period={report.today} />
          <PeriodCard period={report.last7Days} />
        </div>
      ) : null}
    </section>
  );
}
