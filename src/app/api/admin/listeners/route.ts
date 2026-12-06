import { NextRequest, NextResponse } from "next/server";
import { deleteTestSessions, listenerReport } from "@/lib/listeners";

export async function GET(request: NextRequest) {
  const includeJeff = request.nextUrl.searchParams.get("includeJeff") === "1";
  const includeTest = request.nextUrl.searchParams.get("includeTest") === "1";
  const report = await listenerReport(Date.now(), { excludeJeff: !includeJeff, includeTest });
  return NextResponse.json(report);
}

export async function DELETE(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { test?: unknown } | null;
  if (body?.test !== true) {
    return NextResponse.json({ error: "Say which sessions to delete." }, { status: 400 });
  }
  const store = await deleteTestSessions();
  return NextResponse.json({ ok: true, removed: true, remaining: store.sessions.length });
}
