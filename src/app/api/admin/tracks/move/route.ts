import { NextRequest, NextResponse } from "next/server";
import { moveTrack } from "@/lib/library";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { id?: unknown; direction?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  const direction = body?.direction === "up" || body?.direction === "down" ? body.direction : null;
  if (!id || !direction) {
    return NextResponse.json({ error: "Say which song and whether it moves up or down." }, { status: 400 });
  }
  const tracks = await moveTrack(id, direction);
  if (!tracks) return NextResponse.json({ error: "That song can't move any further." }, { status: 400 });
  return NextResponse.json({
    tracks: tracks.map((track) => ({
      id: track.id,
      title: track.title,
      artist: track.artist,
      credit: track.credit,
      description: track.description,
      durationMs: track.durationMs,
      bytes: track.bytes,
      createdAt: track.createdAt,
      role: track.role === "id" ? "id" : "song",
    })),
  });
}
