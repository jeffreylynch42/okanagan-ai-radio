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
    },
  });
  response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
  return response;
}
