import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { fetchNow, type NowState } from "./api";

const POLL_MS = 5000;

/** What the station is doing right now, refreshed every few seconds and right when a segment ends. */
export function useNow(listening: boolean) {
  const [now, setNow] = useState<NowState | null>(null);
  const [offline, setOffline] = useState(false);
  const live = useRef(listening);
  live.current = listening;

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let active = AppState.currentState !== "background";

    const tick = async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      let wait = POLL_MS;
      try {
        const state = await fetchNow(live.current);
        if (cancelled) return;
        setNow(state);
        setOffline(false);
        const seg = state.segment;
        if (seg) {
          const left = seg.durationMs - state.offsetMs;
          if (left > 0 && left < wait) wait = Math.max(800, left + 300);
        }
      } catch {
        if (cancelled) return;
        setOffline(true);
        wait = POLL_MS * 2;
      }
      // In the background only keep checking while the radio is on (it keeps the listener count honest).
      if (!cancelled && (active || live.current)) timer = setTimeout(() => void tick(), wait);
    };

    void tick();
    const sub = AppState.addEventListener("change", (next) => {
      const wasActive = active;
      active = next === "active";
      if (active && !wasActive) void tick();
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, []);

  // Tell the station promptly when this phone starts listening.
  useEffect(() => {
    if (listening) void fetchNow(true).then(setNow).catch(() => undefined);
  }, [listening]);

  return { now, offline };
}
