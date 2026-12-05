import { NextRequest } from "next/server";
import { callinFile, getCallin } from "@/lib/callin";
import { isCallinId } from "@/lib/callin-model";
import { serveFile } from "@/lib/serve-file";

// What the player fetches when a call-in airs. Only approved or aired calls are
// served here, and src/proxy.ts has already checked the listener cookie.
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isCallinId(id)) return new Response("Not found", { status: 404 });
  const entry = await getCallin(id);
  const file = callinFile(id);
  if (!entry || !file || (entry.status !== "approved" && entry.status !== "aired")) {
    return new Response("Not found", { status: 404 });
  }
  try {
    return await serveFile(request, file, "audio/mpeg");
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
