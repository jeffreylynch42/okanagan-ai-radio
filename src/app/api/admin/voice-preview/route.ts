import { NextResponse } from "next/server";
import {
  PREVIEW_MAX_INSTRUCTIONS,
  PREVIEW_MAX_TEXT,
  PREVIEW_VOICES,
  renderVoicePreview,
  reservePreview,
} from "@/lib/tts";

// Admin-only (see proxy.ts). Renders text in the given OpenAI voice and instructions and returns
// the MP3. It is never aired and nothing is saved, so voice samples need no deploy.
// POST { "voice": "marin", "instructions": "...", "text": "...", "model": "gpt-4o-mini-tts" (optional) }
export async function POST(request: Request) {
  let body: { voice?: unknown; instructions?: unknown; text?: unknown; model?: unknown; stationPace?: unknown; speed?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Send JSON: { voice, instructions, text }." }, { status: 400 });
  }
  const voice = typeof body.voice === "string" ? body.voice.trim().toLowerCase() : "";
  const text = typeof body.text === "string" ? body.text.replace(/\s+/g, " ").trim() : "";
  const instructions = typeof body.instructions === "string" ? body.instructions.trim() : "";
  const model = typeof body.model === "string" ? body.model.trim() : "";
  if (!PREVIEW_VOICES.includes(voice)) {
    return NextResponse.json({ error: `voice must be one of: ${PREVIEW_VOICES.join(", ")}` }, { status: 400 });
  }
  if (!text || text.length > PREVIEW_MAX_TEXT) {
    return NextResponse.json({ error: `text is required, up to ${PREVIEW_MAX_TEXT} characters.` }, { status: 400 });
  }
  if (instructions.length > PREVIEW_MAX_INSTRUCTIONS) {
    return NextResponse.json({ error: `instructions are up to ${PREVIEW_MAX_INSTRUCTIONS} characters.` }, { status: 400 });
  }
  const stationPace = body.stationPace === true;
  const speed = typeof body.speed === "number" && body.speed >= 0.75 && body.speed <= 1.5 ? body.speed : undefined;
  if (model && !["gpt-4o-mini-tts", "tts-1", "tts-1-hd"].includes(model)) {
    return NextResponse.json({ error: "model must be gpt-4o-mini-tts, tts-1 or tts-1-hd." }, { status: 400 });
  }
  if (!reservePreview()) return NextResponse.json({ error: "Daily preview limit reached." }, { status: 429 });
  try {
    const result = await renderVoicePreview({ voice, instructions, text, model: model || undefined, stationPace, speed });
    return new Response(new Uint8Array(result.audio), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-Preview-Lufs": result.lufs === null ? "unknown" : result.lufs.toFixed(1),
        "X-Preview-Duration-Ms": String(result.durationMs),
      },
    });
  } catch (error) {
    console.error("[radio] voice preview failed", error);
    return NextResponse.json({ error: "Voice preview failed." }, { status: 502 });
  }
}
