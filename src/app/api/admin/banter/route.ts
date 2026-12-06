import { NextResponse } from "next/server";
import { banterCallsToday } from "@/lib/banter";
import { getStation } from "@/lib/station";

// Admin-only (see proxy.ts): write and render one two-host break from the live desk
// without putting it on air. Listen at the returned audioUrl.
export async function POST() {
  const result = await getStation().previewDuo();
  return NextResponse.json({ ...result, writingCallsToday: banterCallsToday() });
}
