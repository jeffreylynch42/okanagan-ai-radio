import { readFile } from "fs/promises";

export async function serveFile(request: Request, filePath: string, contentType: string) {
  const file = await readFile(filePath);
  const body = new Uint8Array(file);
  const total = body.byteLength;
  const range = request.headers.get("range");
  const headers = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, max-age=3600",
    "Content-Type": contentType,
  };
  if (!range) {
    return new Response(body, {
      headers: { ...headers, "Content-Length": String(total) },
    });
  }
  const match = /^bytes=(\d+)-(\d*)$/.exec(range);
  if (!match) return new Response(null, { status: 416 });
  const start = Number(match[1]);
  let end = match[2] ? Number(match[2]) : total - 1;
  if (start >= total || end < start) {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${total}` },
    });
  }
  end = Math.min(end, total - 1);
  const slice = body.subarray(start, end + 1);
  return new Response(slice, {
    status: 206,
    headers: {
      ...headers,
      "Content-Length": String(slice.byteLength),
      "Content-Range": `bytes ${start}-${end}/${total}`,
    },
  });
}

export function contentTypeFor(name: string) {
  return name.endsWith(".wav") ? "audio/wav" : "audio/mpeg";
}
