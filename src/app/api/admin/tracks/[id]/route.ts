import { NextResponse } from "next/server";
import { deleteTrack } from "@/lib/library";

export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const removed = await deleteTrack(id);
  if (!removed) return NextResponse.json({ error: "That song isn't in the library." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
