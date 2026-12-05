import { createHash, createHmac, timingSafeEqual } from "crypto";
import { loadConfig } from "@/lib/config";

export const SESSION_COOKIE = "oar_session";
export const ADMIN_COOKIE = "oar_admin";
export const VISITOR_COOKIE = "oar_vid";

export function passwordMatches(given: string, expected: string) {
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function makeToken(passcode: string, purpose: "listener" | "admin") {
  return createHmac("sha256", passcode).update(`okanagan-ai-radio-v1:${purpose}`).digest("hex");
}

export function tokenMatches(given: string | undefined, expected: string) {
  if (!given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export function listenerConfigured() {
  return loadConfig().passcode.length > 0;
}

export function adminConfigured() {
  return loadConfig().adminPasscode.length > 0;
}

export function listenerAllowed(cookie: string | undefined) {
  const passcode = loadConfig().passcode;
  if (!passcode) return true;
  return tokenMatches(cookie, makeToken(passcode, "listener"));
}

export function adminAllowed(cookie: string | undefined) {
  const passcode = loadConfig().adminPasscode;
  if (!passcode) return false;
  return tokenMatches(cookie, makeToken(passcode, "admin"));
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export function clientIp(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() || "local";
  return "local";
}
