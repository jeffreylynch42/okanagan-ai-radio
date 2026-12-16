// Where the native app lives. Paste the App Store link here once Apple approves the app
// (looks like https://apps.apple.com/ca/app/okanagan-radio/id1234567890). Empty means "not listed yet".
export const APP_STORE_URL = "";

// Shown on /privacy for removal requests. Empty until the station has its own mailbox.
export const SUPPORT_EMAIL = "";

export type DownloadPlan =
  /** Already running as an installed app: no button. */
  | "hidden"
  /** iPhone or iPad with a store link: go to the App Store. */
  | "app-store"
  /** The browser offered its own install prompt (Android Chrome, desktop Chrome/Edge). */
  | "install-prompt"
  /** iPhone or iPad without a store link: Share, then Add to Home Screen. */
  | "ios-guide"
  /** Any other browser: point at its menu. */
  | "browser-guide";

export type DownloadContext = {
  appStoreUrl: string;
  standalone: boolean;
  ios: boolean;
  canPrompt: boolean;
};

export function downloadPlan({ appStoreUrl, standalone, ios, canPrompt }: DownloadContext): DownloadPlan {
  if (standalone) return "hidden";
  if (ios) return appStoreUrl ? "app-store" : "ios-guide";
  if (canPrompt) return "install-prompt";
  return "browser-guide";
}

/** iPadOS 13+ reports itself as a Mac, so a touch-capable "Macintosh" counts as iOS too. */
export function isIosDevice(userAgent: string, maxTouchPoints: number) {
  if (/iPhone|iPad|iPod/i.test(userAgent)) return true;
  return /Macintosh/i.test(userAgent) && maxTouchPoints > 1;
}

/** Safari proper, not Chrome, Firefox or an in-app browser on iOS (those can't Add to Home Screen the same way). */
export function isIosSafari(userAgent: string) {
  return /Safari/i.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA|FBAN|FBAV|Instagram|Line\//i.test(userAgent);
}
