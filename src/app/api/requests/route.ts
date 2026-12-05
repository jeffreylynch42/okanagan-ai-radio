import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, clientIp, cookieOptions } from "@/lib/auth";
import { getStation } from "@/lib/station";

export async function POST(request: NextRequest) {
  const existing = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = existing || randomUUID();
  const body = (await request.json().catch(() => null)) as { text?: unknown; name?: unknown } | null;
  const result = await getStation().submit({
    text: typeof body?.text === "string" ? body.text : "",
    name: typeof body?.name === "string" ? body.name : "",
    visitorId,
    ip: clientIp(request),
  });
  const response = NextResponse.json(result.body, { status: result.status });
  if (!existing) response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}
