import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, cookieOptions } from "@/lib/auth";
import { getStation } from "@/lib/station";

export async function GET(request: NextRequest) {
  const existing = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = existing || randomUUID();
  const live = request.nextUrl.searchParams.get("live") === "1";
  const state = await getStation().snapshot(visitorId, live);
  const response = NextResponse.json(state);
  if (!existing) response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}
