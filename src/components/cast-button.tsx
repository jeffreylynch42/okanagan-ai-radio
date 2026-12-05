"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const CAST_SDK = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
const DEFAULT_RECEIVER_ID = "CC1AD845";
const STATION_TITLE = "Okanagan AI Radio";

export function endCastSession() {
  const session = window.cast?.framework?.CastContext.getInstance().getCurrentSession();
  session?.endSession(true);
}

function streamUrl() {
  return new URL("/stream", window.location.origin).href;
}

function iconUrl() {
  return new URL("/icon-512.png", window.location.origin).href;
}

function loadLiveStream(session: CastSession) {
  const mediaApi = window.chrome?.cast?.media;
  if (!mediaApi) return;

  const existing = session.getMediaSession();
  if (existing && existing.playerState && existing.playerState !== mediaApi.PlayerState.IDLE) {
    return;
  }

  const mediaInfo = new mediaApi.MediaInfo(streamUrl(), "audio/mpeg");
  mediaInfo.streamType = mediaApi.StreamType.LIVE;
  const metadata = new mediaApi.GenericMediaMetadata();
  metadata.metadataType = mediaApi.MetadataType.GENERIC;
  metadata.title = STATION_TITLE;
  metadata.images = [new window.chrome!.cast!.Image(iconUrl())];
  mediaInfo.metadata = metadata;
  const request = new mediaApi.LoadRequest(mediaInfo);
  request.autoplay = true;
  void session.loadMedia(request).catch((reason: unknown) => {
    console.warn("[radio] cast failed to load the stream", reason);
  });
}

export function CastButton({
  className,
  onSessionStart,
  onSessionEnd,
}: {
  className?: string;
  onSessionStart: () => void;
  onSessionEnd: () => void;
}) {
  const [available, setAvailable] = useState(false);
  const startRef = useRef(onSessionStart);
  const endRef = useRef(onSessionEnd);
  const activeRef = useRef(false);

  useEffect(() => {
    startRef.current = onSessionStart;
    endRef.current = onSessionEnd;
  }, [onSessionStart, onSessionEnd]);

  useEffect(() => {
    let cancelled = false;
    let context: CastContext | null = null;
    let onSessionState: ((event: CastSessionStateEvent) => void) | null = null;

    const markStarted = (session: CastSession) => {
      loadLiveStream(session);
      if (activeRef.current) return;
      activeRef.current = true;
      startRef.current();
    };

    const markEnded = () => {
      if (!activeRef.current) return;
      activeRef.current = false;
      endRef.current();
    };

    const init = () => {
      const framework = window.cast?.framework;
      const chromeCast = window.chrome?.cast;
      if (!framework || !chromeCast || cancelled) return;

      const ctx = framework.CastContext.getInstance();
      ctx.setOptions({
        receiverApplicationId: chromeCast.media.DEFAULT_MEDIA_RECEIVER_APP_ID || DEFAULT_RECEIVER_ID,
        autoJoinPolicy: chromeCast.AutoJoinPolicy.ORIGIN_SCOPED,
      });

      onSessionState = (event: CastSessionStateEvent) => {
        const states = framework.SessionState;
        if (
          event.sessionState === states.SESSION_STARTED ||
          event.sessionState === states.SESSION_RESUMED
        ) {
          if (event.session) markStarted(event.session);
        } else if (event.sessionState === states.SESSION_ENDED) {
          markEnded();
        }
      };

      ctx.addEventListener(framework.CastContextEventType.SESSION_STATE_CHANGED, onSessionState);
      context = ctx;
      setAvailable(true);

      const existing = ctx.getCurrentSession();
      if (existing) markStarted(existing);
    };

    const previous = window.__onGCastApiAvailable;
    window.__onGCastApiAvailable = (isAvailable: boolean) => {
      previous?.(isAvailable);
      if (isAvailable) init();
    };

    if (window.cast?.framework) {
      init();
    } else if (!document.querySelector("script[data-cast-sender]")) {
      const script = document.createElement("script");
      script.src = CAST_SDK;
      script.async = true;
      script.dataset.castSender = "1";
      document.head.appendChild(script);
    }

    return () => {
      cancelled = true;
      const framework = window.cast?.framework;
      if (context && framework && onSessionState) {
        context.removeEventListener(framework.CastContextEventType.SESSION_STATE_CHANGED, onSessionState);
      }
    };
  }, []);

  if (!available) return null;

  return (
    <div className={cn("cast-launcher h-8 w-8 shrink-0", className)} title="Play on a speaker">
      <google-cast-launcher aria-label="Play on a speaker" />
    </div>
  );
}
