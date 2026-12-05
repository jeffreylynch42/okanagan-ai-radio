import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, cookieOptions } from "@/lib/auth";
import { deviceFromRequest, isCountableListener } from "@/lib/audience";
import { getBroadcast } from "@/lib/broadcast";
import { getStation } from "@/lib/station";

export async function GET(request: NextRequest) {
  const visitorId = deviceFromRequest(request);
  const live = request.nextUrl.searchParams.get("live") === "1";
  const countable = isCountableListener(request);
  const state = await getStation().snapshot(visitorId, live, countable);
  const sid = request.nextUrl.searchParams.get("sid");
  const broadcast = getBroadcast();
  const response = NextResponse.json({
    ...state,
    streamAheadMs: broadcast.streamAheadMs(),
    streamStartMs: sid ? broadcast.streamStartMs(sid) : null,
  });
  response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}
