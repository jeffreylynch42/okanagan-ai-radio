import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, cookieOptions } from "@/lib/auth";
import { deviceFromRequest, isCountableListener } from "@/lib/audience";
import { getStation } from "@/lib/station";

export async function GET(request: NextRequest) {
  const visitorId = deviceFromRequest(request);
  const live = request.nextUrl.searchParams.get("live") === "1";
  const countable = isCountableListener(request);
  const state = await getStation().snapshot(visitorId, live, countable);
  const response = NextResponse.json(state);
  response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}
