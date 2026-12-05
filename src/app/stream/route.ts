import { randomUUID } from "crypto";
import { connection, NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, cookieOptions } from "@/lib/auth";
import { deviceFromRequest, isCountableListener } from "@/lib/audience";
import { getBroadcast } from "@/lib/broadcast";

export async function GET(request: NextRequest) {
  await connection();
  const visitorId = deviceFromRequest(request);
  const asked = request.nextUrl.searchParams.get("sid") ?? "";
  const sid = /^[A-Za-z0-9_-]{8,64}$/.test(asked) ? asked : "";
  const streamId = randomUUID();
  const body = getBroadcast().subscribe(streamId, visitorId, isCountableListener(request), sid);
  const response = new NextResponse(body, {
    headers: {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      Pragma: "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
      "Accept-Ranges": "none",
      "icy-name": "Okanagan Radio",
      "icy-genre": "Country",
      "icy-pub": "0",
      // Default Media Receiver (CC1AD845) fetches /stream from a gstatic origin, so CORS is required.
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Accept-Encoding, Range",
      "Access-Control-Expose-Headers": "Content-Type, Accept-Ranges, Content-Length, Content-Range",
    },
  });
  response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}

const CORS_PREFLIGHT = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept-Encoding, Range",
  "Access-Control-Max-Age": "86400",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_PREFLIGHT });
}

export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      "Content-Type": "audio/mpeg",
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "Accept-Ranges": "none",
      ...CORS_PREFLIGHT,
    },
  });
}
