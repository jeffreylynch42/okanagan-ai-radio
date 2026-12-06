import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  VISITOR_COOKIE,
  adminAllowed,
  adminConfigured,
  cookieOptions,
  makeToken,
  passwordMatches,
} from "@/lib/auth";
import { isDeviceId } from "@/lib/audience";
import { loadConfig } from "@/lib/config";
import { rememberJeffDevice } from "@/lib/listeners";

export async function GET(request: NextRequest) {
  const configured = adminConfigured();
  const ok = await adminAllowed(request.cookies.get(ADMIN_COOKIE)?.value);
  return NextResponse.json({ configured, ok });
}

export async function POST(request: NextRequest) {
  const expected = loadConfig().adminPasscode;
  if (!expected) {
    return NextResponse.json(
      { ok: false, error: "Set ADMIN_PASSCODE in the server environment before uploading songs." },
      { status: 503 },
    );
  }
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  const given = typeof body?.passcode === "string" ? body.passcode : "";
  if (!passwordMatches(given, expected)) {
    return NextResponse.json({ ok: false, error: "That admin passcode didn't match." }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true, configured: true });
  response.cookies.set(ADMIN_COOKIE, makeToken(expected, "admin"), cookieOptions(60 * 60 * 24 * 30));
  const known =
    request.nextUrl.searchParams.get("device") ||
    request.cookies.get(VISITOR_COOKIE)?.value;
  if (isDeviceId(known)) void rememberJeffDevice(known);
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE, "", { ...cookieOptions(0), maxAge: 0 });
  return response;
}
