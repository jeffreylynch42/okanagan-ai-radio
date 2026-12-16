import { NextResponse } from "next/server";
import { getStation } from "@/lib/station";

// Admin-only (see proxy.ts): write and render one call-in topic segment from current real stories
// without putting it on air. POST {} or { "index": 1 } to pick the nth current candidate.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { index?: unknown };
  const result = await getStation().previewTopic({ index: typeof body.index === "number" ? body.index : undefined });
  return NextResponse.json(result);
}
