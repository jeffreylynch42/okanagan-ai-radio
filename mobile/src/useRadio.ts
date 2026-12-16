import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { streamUrl } from "./api";
import { ARTWORK_URL, STATION_NAME } from "./config";

/** Playback mode for listening: background audio, plays with the ringer switch on silent, takes over from other apps. */
export const LISTEN_MODE = {
  playsInSilentMode: true,
  shouldPlayInBackground: true,
  interruptionMode: "doNotMix" as const,
  allowsRecording: false,
};

// How long the stream may sit silent (network drop, server restart) before we dial back in.
const STALL_MS = 12_000;
// A pause longer than this (lock screen, phone call) means we rejoin live instead of resuming old audio.
const REJOIN_AFTER_PAUSE_MS = 5_000;
// After we connect, give the player this long before reading a "paused" status as the listener's choice.
const CONNECT_GRACE_MS = 4_000;

export type Radio = {
  /** The listener wants the station on (shows Stop). */
  on: boolean;
  /** On, but no sound yet: connecting or reconnecting. */
  connecting: boolean;
  error: string | null;
  play: () => void;
  stop: () => void;
  /** Silence the station while the microphone is open, without forgetting that it was on. */
  holdForMic: () => Promise<boolean>;
  releaseMic: (resume: boolean) => Promise<void>;
};

export function useRadio(nowTitle: string): Radio {
  const player = useAudioPlayer(null, { updateInterval: 1000 });
  const status = useAudioPlayerStatus(player);
  const [on, setOn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const onRef = useRef(false);
  const lastSoundAt = useRef(0);
  const connectedAt = useRef(0);
  const pausedSince = useRef<number | null>(null);
  const attempts = useRef(0);
  const title = useRef(nowTitle);

  useEffect(() => {
    void setAudioModeAsync(LISTEN_MODE).catch(() => undefined);
  }, []);

  const metadata = useCallback(
    () => ({ title: title.current || STATION_NAME, artist: STATION_NAME, artworkUrl: ARTWORK_URL }),
    [],
  );

  const connect = useCallback(async () => {
    connectedAt.current = Date.now();
    lastSoundAt.current = Date.now();
    pausedSince.current = null;
    try {
      // A fresh /stream connection every time, so this phone joins the exact moment everyone else hears.
      player.replace(await streamUrl());
      player.play();
      player.setActiveForLockScreen(true, metadata(), { isLiveStream: true, showSeekBackward: false, showSeekForward: false });
    } catch {
      setError("Can't reach the station. Retrying…");
    }
  }, [player, metadata]);

  const play = useCallback(() => {
    onRef.current = true;
    setOn(true);
    setError(null);
    attempts.current = 0;
    void setAudioModeAsync(LISTEN_MODE).catch(() => undefined);
    void connect();
  }, [connect]);

  const stop = useCallback(() => {
    onRef.current = false;
    setOn(false);
    setError(null);
    player.pause();
    player.clearLockScreenControls();
    // Drop the connection so the station stops counting this phone as a listener.
    player.replace(null);
  }, [player]);

  // Watch the native player: track when sound last came out and notice lock-screen or Control Center taps.
  useEffect(() => {
    const now = Date.now();
    if (status.playing) {
      lastSoundAt.current = now;
      attempts.current = 0;
      if (error) setError(null);
      const paused = pausedSince.current;
      pausedSince.current = null;
      if (!onRef.current) {
        // Play from the lock screen or Control Center.
        onRef.current = true;
        setOn(true);
      }
      if (paused != null && now - paused > REJOIN_AFTER_PAUSE_MS) void connect();
      return;
    }
    if (!onRef.current) return;
    if (status.didJustFinish || status.playbackState === "failed") {
      // The server closed the stream (deploy, restart). Dial straight back in.
      void connect();
      return;
    }
    const inGrace = now - connectedAt.current < CONNECT_GRACE_MS;
    if (!inGrace && status.isLoaded && !status.isBuffering && status.timeControlStatus === "paused") {
      // Paused from the lock screen, Control Center, headphones, or by a phone call.
      pausedSince.current = now;
      onRef.current = false;
      setOn(false);
    }
  }, [status.playing, status.didJustFinish, status.playbackState, status.isBuffering, status.isLoaded, status.timeControlStatus, connect, error]);

  // Reconnect when the network drops or the stream stalls, backing off a little each time.
  useEffect(() => {
    const timer = setInterval(() => {
      if (!onRef.current) return;
      const now = Date.now();
      const wait = STALL_MS * Math.min(4, 1 + attempts.current);
      if (now - lastSoundAt.current > wait && now - connectedAt.current > wait) {
        attempts.current += 1;
        if (attempts.current >= 2) setError("Lost the signal. Reconnecting…");
        void connect();
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [connect]);

  // Coming back to the app after a long time away: make sure we're still live.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active" && onRef.current && Date.now() - lastSoundAt.current > STALL_MS) void connect();
    });
    return () => sub.remove();
  }, [connect]);

  // Keep the lock screen title in step with the station.
  useEffect(() => {
    title.current = nowTitle;
    if (onRef.current) {
      try {
        player.updateLockScreenMetadata(metadata());
      } catch {
        // lock screen not active yet
      }
    }
  }, [nowTitle, player, metadata]);

  const holdForMic = useCallback(async () => {
    const wasOn = onRef.current;
    onRef.current = false;
    setOn(false);
    player.pause();
    player.replace(null);
    await setAudioModeAsync({ ...LISTEN_MODE, allowsRecording: true }).catch(() => undefined);
    return wasOn;
  }, [player]);

  const releaseMic = useCallback(
    async (resume: boolean) => {
      await setAudioModeAsync(LISTEN_MODE).catch(() => undefined);
      if (resume) play();
      else setOn(false);
    },
    [play],
  );

  return { on, connecting: on && !status.playing, error, play, stop, holdForMic, releaseMic };
}
