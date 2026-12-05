import { NextRequest, NextResponse } from "next/server";
import { addTrack, libraryBytes, listTracks } from "@/lib/library";

function publicTrack(track: Awaited<ReturnType<typeof listTracks>>[number]) {
  return {
    id: track.id,
    title: track.title,
    artist: track.artist,
    credit: track.credit,
    description: track.description,
    durationMs: track.durationMs,
    bytes: track.bytes,
    createdAt: track.createdAt,
    role: track.role === "id" ? "id" : "song",
  };
}

export async function GET() {
  const tracks = await listTracks();
  return NextResponse.json({
    tracks: tracks.map(publicTrack),
    totalBytes: await libraryBytes(),
  });
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Upload a form with an MP3." }, { status: 400 });
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose an MP3 file." }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const result = await addTrack({
    title: String(form.get("title") ?? ""),
    artist: String(form.get("artist") ?? ""),
    credit: String(form.get("credit") ?? ""),
    description: String(form.get("description") ?? ""),
    bytes,
    role: form.get("role") === "id" ? "id" : "song",
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ track: publicTrack(result.track) }, { status: 201 });
}
