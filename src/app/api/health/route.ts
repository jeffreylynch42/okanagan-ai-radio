import { NextResponse } from "next/server";
import { adminConfigured, listenerConfigured } from "@/lib/auth";
import { listTracks } from "@/lib/library";
import { availableVoice } from "@/lib/tts";

export async function GET() {
  const tracks = await listTracks().catch(() => []);
  return NextResponse.json({
    ok: true,
    time: Date.now(),
    voice: await availableVoice(),
    libraryTracks: tracks.length,
    listenerPasscode: listenerConfigured(),
    adminPasscode: adminConfigured(),
  });
}
