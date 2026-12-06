import { NextResponse } from "next/server";
import { deleteTrack, toAdminTrack, updateTrack } from "@/lib/library";
import { cleanVariety } from "@/lib/library-model";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const body = (await request.json().catch(() => null)) as { variety?: unknown } | null;
  if (!body || !("variety" in body)) {
    return NextResponse.json({ error: "Send the vocal, tempo, or lead instrument to save." }, { status: 400 });
  }
  const variety = body.variety === null ? null : cleanVariety(body.variety);
  if (body.variety !== null && !variety) {
    return NextResponse.json({ error: "That spacing info isn't valid." }, { status: 400 });
  }
  const track = await updateTrack(id, { variety });
  if (!track) return NextResponse.json({ error: "That song isn't in the library." }, { status: 404 });
  return NextResponse.json({ track: toAdminTrack(track) });
}

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const removed = await deleteTrack(id);
  if (!removed) return NextResponse.json({ error: "That song isn't in the library." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
