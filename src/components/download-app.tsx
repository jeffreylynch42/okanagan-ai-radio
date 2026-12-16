"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { APP_STORE_URL, downloadPlan, isIosDevice, isIosSafari, type DownloadPlan } from "@/lib/app-links";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

function runningInstalled() {
  if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  if (window.matchMedia?.("(display-mode: fullscreen)").matches) return true;
  return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * The "Download App" button. Goes to the App Store on iPhone once APP_STORE_URL is set; until then it
 * installs the website as an app (the browser's prompt on Android and desktop, a two-step guide on iPhone).
 * Hidden when the page is already running as an installed app.
 */
type Env = { standalone: boolean; ios: boolean; safari: boolean };

let cachedEnv: Env | null = null;
function readEnv(): Env {
  if (!cachedEnv) {
    const ua = navigator.userAgent;
    cachedEnv = {
      standalone: runningInstalled(),
      ios: isIosDevice(ua, navigator.maxTouchPoints ?? 0),
      safari: isIosSafari(ua),
    };
  }
  return cachedEnv;
}
const noSubscribe = () => () => undefined;

export function DownloadApp() {
  // Null on the server and during hydration, so the button only appears once the browser is known.
  const env = useSyncExternalStore(noSubscribe, readEnv, () => null);
  const [prompt, setPrompt] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [guide, setGuide] = useState(false);

  useEffect(() => {
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setPrompt(null);
      setInstalled(true);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const plan: DownloadPlan =
    !env || installed
      ? "hidden"
      : downloadPlan({ appStoreUrl: APP_STORE_URL, standalone: env.standalone, ios: env.ios, canPrompt: prompt != null });
  const safari = env?.safari ?? true;

  if (plan === "hidden") return null;

  async function onClick() {
    if (plan === "app-store") {
      window.location.href = APP_STORE_URL;
      return;
    }
    if (plan === "install-prompt" && prompt) {
      await prompt.prompt().catch(() => undefined);
      const choice = await prompt.userChoice.catch(() => null);
      setPrompt(null);
      if (choice?.outcome === "accepted") setInstalled(true);
      return;
    }
    setGuide((open) => !open);
  }

  return (
    <div className="mt-3">
      <Button type="button" onClick={() => void onClick()} aria-expanded={plan === "app-store" ? undefined : guide} className="h-11 gap-2 px-5">
        <DownloadIcon />
        Download App
      </Button>
      {guide ? (
        <div className="station-card mt-3 max-w-sm space-y-2 p-4 text-sm text-foreground" role="note">
          {plan === "ios-guide" ? (
            safari ? (
              <ol className="list-decimal space-y-1 pl-5">
                <li>
                  Tap the <strong>Share</strong> button <ShareIcon /> at the bottom of Safari.
                </li>
                <li>
                  Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
                </li>
              </ol>
            ) : (
              <p>Open okanaganradio.com in Safari, tap Share, then Add to Home Screen.</p>
            )
          ) : (
            <p>
              Open your browser&apos;s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
            </p>
          )}
          <p className="text-muted-foreground">The station opens full screen, like any other app.</p>
        </div>
      ) : null}
    </div>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden>
      <path d="M12 3v12m0 0-5-5m5 5 5-5M5 21h14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className="inline size-4 align-text-bottom" fill="none" stroke="currentColor" strokeWidth={2} aria-label="Share">
      <path d="M12 15V3m0 0-4 4m4-4 4 4M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
