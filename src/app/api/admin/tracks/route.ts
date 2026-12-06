import { NextRequest, NextResponse } from "next/server";
import { addTrack, libraryBytes, listTracks, toAdminTrack } from "@/lib/library";
import { cleanVariety } from "@/lib/library-model";

export async function GET() {
  const tracks = await listTracks();
  return NextResponse.json({
    tracks: tracks.map(toAdminTrack),
    totalBytes: await libraryBytes(),
  });
}

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "Upload a form with an MP3." }, { status: 400 });
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose an MP3 file." }, { status: 400 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const variety = cleanVariety({
    vocal: String(form.get("vocal") ?? ""),
    tempoBpm: String(form.get("tempoBpm") ?? ""),
    tempoBand: String(form.get("tempoBand") ?? ""),
    leadInstrument: String(form.get("leadInstrument") ?? ""),
    feel: String(form.get("feel") ?? ""),
    key: String(form.get("key") ?? ""),
  });
  const result = await addTrack({
    title: String(form.get("title") ?? ""),
    artist: String(form.get("artist") ?? ""),
    credit: String(form.get("credit") ?? ""),
    description: String(form.get("description") ?? ""),
    bytes,
    role: form.get("role") === "id" ? "id" : "song",
    variety,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ track: toAdminTrack(result.track) }, { status: 201 });
}
