import { NextResponse } from "next/server";
import { banterCallsToday } from "@/lib/banter";
import { getStation } from "@/lib/station";

// Admin-only (see proxy.ts): write and render one two-host news break from the live desk
// without putting it on air. Listen at the returned audioUrl.
// POST {} for the next scheduled item, or { "withDetail": true } for the first current story
// that has extra detail (so the reactions can be heard); "index" picks the nth such story.
// The response includes the writer's raw reactions and why each was accepted or rejected.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { withDetail?: unknown; index?: unknown };
  const result = await getStation().previewDuo({ withDetail: body.withDetail === true, index: typeof body.index === "number" ? body.index : 0 });
  return NextResponse.json({ ...result, writingCallsToday: banterCallsToday() });
}
