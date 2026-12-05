import { NextRequest } from "next/server";
import { contentTypeFor, serveFile } from "@/lib/serve-file";
import { mediaPath } from "@/lib/tts";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const file = mediaPath(id);
  if (!file) return new Response("Not found", { status: 404 });
  try {
    return await serveFile(request, file, contentTypeFor(id));
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
