import { randomUUID } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { VISITOR_COOKIE, clientIp, cookieOptions } from "@/lib/auth";
import { submitCallin } from "@/lib/callin";
import { getStation } from "@/lib/station";
import { MAX_CALLIN_BYTES } from "@/lib/callin-model";

// Listener-only (src/proxy.ts checks the station cookie before this runs).
export async function POST(request: NextRequest) {
  const existing = request.cookies.get(VISITOR_COOKIE)?.value;
  const visitorId = existing || randomUUID();
  const reply = (body: unknown, status: number, headers?: Record<string, string>) => {
    const response = NextResponse.json(body, { status, headers });
    if (!existing) response.cookies.set(VISITOR_COOKIE, visitorId, cookieOptions(60 * 60 * 24 * 365));
    return response;
  };
  const declared = Number(request.headers.get("content-length") ?? 0);
  // The multipart envelope adds a little to the file itself.
  if (declared > MAX_CALLIN_BYTES + 64 * 1024) {
    return reply({ error: "That recording is too big. Keep it to 30 seconds." }, 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("audio");
  if (!form || !(file instanceof File)) return reply({ error: "No recording came through. Try again." }, 400);
  if (file.size > MAX_CALLIN_BYTES) return reply({ error: "That recording is too big. Keep it to 30 seconds." }, 413);
  const result = await submitCallin({
    bytes: Buffer.from(await file.arrayBuffer()),
    name: form.get("name"),
    visitorId,
    ip: clientIp(request),
  });
  if (!result.ok) {
    return reply(
      { error: result.error, retryAfterSec: result.retryAfterSec },
      result.status,
      result.retryAfterSec ? { "Retry-After": String(result.retryAfterSec) } : undefined,
    );
  }
  if (result.entry.status === "approved") getStation().notifySubmission();
  return reply({ ok: true, id: result.entry.id, onAir: result.entry.status === "approved" }, 201);
}
