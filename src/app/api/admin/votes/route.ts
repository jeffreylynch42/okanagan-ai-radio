import { NextResponse } from "next/server";
import { listSongVotes } from "@/lib/votes";

export async function GET() {
  const songs = await listSongVotes();
  return NextResponse.json({ songs });
}
