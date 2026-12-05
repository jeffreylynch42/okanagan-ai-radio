import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, cookieOptions } from "@/lib/auth";
import { deviceFromRequest } from "@/lib/audience";
import { allowVote, listenerVote, parseVoteChoice, recordVote } from "@/lib/votes";

function withVisitor(response: NextResponse, visitorId: string) {
  response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}

function trackIdFrom(request: NextRequest, body?: { trackId?: unknown } | null) {
  const fromBody = typeof body?.trackId === "string" ? body.trackId.trim() : "";
  const fromQuery = request.nextUrl.searchParams.get("trackId")?.trim() ?? "";
  return fromBody || fromQuery;
}

export async function GET(request: NextRequest) {
  const visitorId = deviceFromRequest(request);
  const trackId = trackIdFrom(request);
  if (!trackId) {
    return withVisitor(NextResponse.json({ error: "Say which song you mean." }, { status: 400 }), visitorId);
  }
  const result = await listenerVote(trackId, visitorId);
  if (!result.ok) {
    return withVisitor(NextResponse.json({ error: result.error }, { status: result.status }), visitorId);
  }
  return withVisitor(NextResponse.json({ trackId: result.trackId, vote: result.vote }), visitorId);
}

export async function POST(request: NextRequest) {
  const visitorId = deviceFromRequest(request);
  const body = (await request.json().catch(() => null)) as { trackId?: unknown; vote?: unknown } | null;
  const trackId = trackIdFrom(request, body);
  const vote = parseVoteChoice(body?.vote);
  if (!trackId || vote == null) {
    return withVisitor(
      NextResponse.json({ error: "Send a song and a like, dislike, or undo." }, { status: 400 }),
      visitorId,
    );
  }
  const limited = allowVote(visitorId);
  if (!limited.ok) {
    const response = NextResponse.json({ error: limited.error }, { status: 429 });
    response.headers.set("Retry-After", String(limited.retryAfterSec));
    return withVisitor(response, visitorId);
  }
  const result = await recordVote({ trackId, visitorId, vote });
  if (!result.ok) {
    return withVisitor(NextResponse.json({ error: result.error }, { status: result.status }), visitorId);
  }
  return withVisitor(NextResponse.json({ ok: true, trackId: result.trackId, vote: result.vote }), visitorId);
}
