import { NextResponse } from "next/server";
import { listCallins } from "@/lib/callin";
import { publicCallin } from "@/lib/callin-model";

export async function GET() {
  const callins = await listCallins();
  return NextResponse.json({ callins: callins.map(publicCallin) });
}
