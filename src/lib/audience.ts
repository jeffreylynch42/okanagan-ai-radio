import { randomUUID } from "crypto";
import type { NextRequest } from "next/server";
import { VISITOR_COOKIE } from "@/lib/auth";

const DEVICE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BOT_UA =
  /\b(curl|wget|python-requests|python-urllib|go-http-client|httpie|postman|insomnia|okhttp|libwww|scrapy|render\/|healthcheck|kube-probe|prometheus|googlebot|bingbot)\b/i;

export function isDeviceId(value: string | undefined | null): value is string {
  return Boolean(value && DEVICE_RE.test(value));
}

export function deviceFromRequest(request: NextRequest) {
  const fromQuery = request.nextUrl.searchParams.get("device");
  const fromCookie = request.cookies.get(VISITOR_COOKIE)?.value;
  if (isDeviceId(fromQuery)) return fromQuery;
  if (isDeviceId(fromCookie)) return fromCookie;
  return randomUUID();
}

export function isCountableListener(request: NextRequest) {
  if (request.nextUrl.searchParams.get("player") !== "1") return false;
  const ua = request.headers.get("user-agent") ?? "";
  if (!ua || BOT_UA.test(ua)) return false;
  return true;
}
