import { NextRequest } from "next/server";
import { callinFile } from "@/lib/callin";
import { isCallinId } from "@/lib/callin-model";
import { serveFile } from "@/lib/serve-file";

// Admin preview of any call-in, whatever its state. src/proxy.ts checks the admin cookie.
export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const file = isCallinId(id) ? callinFile(id) : null;
  if (!file) return new Response("Not found", { status: 404 });
  try {
    return await serveFile(request, file, "audio/mpeg");
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
