import { NextRequest, NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  cookieOptions,
  listenerAllowed,
  listenerConfigured,
  makeToken,
  passwordMatches,
} from "@/lib/auth";
import { loadConfig } from "@/lib/config";

export async function GET(request: NextRequest) {
  const required = listenerConfigured();
  const ok = listenerAllowed(request.cookies.get(SESSION_COOKIE)?.value);
  return NextResponse.json({ required, ok });
}

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { passcode?: unknown } | null;
  const given = typeof body?.passcode === "string" ? body.passcode : "";
  const expected = loadConfig().passcode;
  if (!expected) return NextResponse.json({ ok: true, required: false });
  if (!passwordMatches(given, expected)) {
    return NextResponse.json({ ok: false, error: "That passcode didn't match." }, { status: 401 });
  }
  const response = NextResponse.json({ ok: true, required: true });
  response.cookies.set(SESSION_COOKIE, makeToken(expected, "listener"), cookieOptions(60 * 60 * 24 * 30));
  return response;
}

export async function DELETE() {
  const response = NextResponse.json({ ok: true });
  response.cookies.set(SESSION_COOKIE, "", { ...cookieOptions(0), maxAge: 0 });
  return response;
}
