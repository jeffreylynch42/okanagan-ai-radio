import { NextRequest } from "next/server";
import { ADMIN_COOKIE, SESSION_COOKIE, adminAllowed, listenerAllowed } from "@/lib/auth";
import { listTracks, trackFilePath } from "@/lib/library";
import { serveFile } from "@/lib/serve-file";

export async function GET(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const allowed =
    listenerAllowed(request.cookies.get(SESSION_COOKIE)?.value) ||
    (await adminAllowed(request.cookies.get(ADMIN_COOKIE)?.value));
  if (!allowed) return new Response("Locked", { status: 401 });
  const { id } = await context.params;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const track = (await listTracks()).find((item) => item.id === id);
  const file = track ? trackFilePath(track) : null;
  if (!file) return new Response("Not found", { status: 404 });
  try {
    return await serveFile(request, file, "audio/mpeg");
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
