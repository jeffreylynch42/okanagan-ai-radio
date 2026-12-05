export {};

declare global {
  type CastSessionState =
    | "NO_SESSION"
    | "SESSION_STARTING"
    | "SESSION_STARTED"
    | "SESSION_START_FAILED"
    | "SESSION_ENDING"
    | "SESSION_ENDED"
    | "SESSION_RESUMED";

  interface CastImage {
    url: string;
  }

  interface CastMediaMetadata {
    metadataType: number;
    title?: string;
    images?: CastImage[];
  }

  interface CastMediaInfo {
    contentId: string;
    contentType: string;
    streamType: string;
    metadata?: CastMediaMetadata;
  }

  interface CastLoadRequest {
    autoplay?: boolean;
  }

  interface CastMediaSession {
    playerState: string;
  }

  interface CastSession {
    loadMedia: (request: CastLoadRequest) => Promise<unknown>;
    getMediaSession: () => CastMediaSession | null;
    endSession: (stopCasting: boolean) => void;
  }

  interface CastSessionStateEvent {
    sessionState: CastSessionState | string;
    session: CastSession | null;
  }

  interface CastContext {
    setOptions: (options: { receiverApplicationId: string; autoJoinPolicy?: string }) => void;
    getCurrentSession: () => CastSession | null;
    addEventListener: (type: string, handler: (event: CastSessionStateEvent) => void) => void;
    removeEventListener: (type: string, handler: (event: CastSessionStateEvent) => void) => void;
  }

  interface CastFramework {
    CastContext: { getInstance: () => CastContext };
    CastContextEventType: { SESSION_STATE_CHANGED: string };
    SessionState: {
      SESSION_STARTED: string;
      SESSION_RESUMED: string;
      SESSION_ENDED: string;
    };
  }

  interface ChromeCastMedia {
    DEFAULT_MEDIA_RECEIVER_APP_ID: string;
    MediaInfo: new (contentId: string, contentType: string) => CastMediaInfo;
    LoadRequest: new (mediaInfo: CastMediaInfo) => CastLoadRequest;
    GenericMediaMetadata: new () => CastMediaMetadata;
    StreamType: { LIVE: string; BUFFERED: string };
    MetadataType: { GENERIC: number };
    PlayerState: { IDLE: string };
  }

  interface ChromeCast {
    AutoJoinPolicy: { ORIGIN_SCOPED: string };
    Image: new (url: string) => CastImage;
    media: ChromeCastMedia;
  }

  interface Window {
    __onGCastApiAvailable?: (available: boolean) => void;
    chrome?: { cast?: ChromeCast };
    cast?: { framework?: CastFramework };
  }

  namespace React {
    namespace JSX {
      interface IntrinsicElements {
        "google-cast-launcher": React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>;
      }
    }
  }
}
