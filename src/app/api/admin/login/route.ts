import { NextRequest, NextResponse } from "next/server";
import {
  ADMIN_COOKIE,
  VISITOR_COOKIE,
  adminAllowed,
  adminConfigured,
  cookieOptions,
  makeToken,
  matchAdminPasscode,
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
  if (!adminConfigured()) {
    return NextResponse.json(
      { ok: false, error: "Set ADMIN_PASSCODE in the server environment before uploading songs." },
      { status: 503 },
    );
  }
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  const given = typeof body?.passcode === "string" ? body.passcode : "";
  const matched = matchAdminPasscode(given);
  if (matched === null) {
    return NextResponse.json({ ok: false, error: "That admin passcode didn't match." }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true, configured: true });
  response.cookies.set(ADMIN_COOKIE, makeToken(matched, "admin"), cookieOptions(60 * 60 * 24 * 30));
  const known =
    request.nextUrl.searchParams.get("device") ||
    request.cookies.get(VISITOR_COOKIE)?.value;
  // Only the main admin passcode marks a device as Jeff's for "Hide my listening".
  if (matched === loadConfig().adminPasscode && isDeviceId(known)) void rememberJeffDevice(known);
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(ADMIN_COOKIE, "", { ...cookieOptions(0), maxAge: 0 });
  return response;
}
