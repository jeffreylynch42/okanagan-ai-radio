import { NextRequest, NextResponse } from "next/server";
import { CallinError, inspectUpload } from "@/lib/callin";
import { MAX_CALLIN_BYTES, cleanCallerName } from "@/lib/callin-model";
import { getStation } from "@/lib/station";

// Admin-only (see proxy.ts): run a recording through transcription, the safety screen and the
// hosts' reaction exactly as a live call would, without storing it or putting anything on air.
export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const file = form?.get("audio");
  if (!form || !(file instanceof File) || file.size > MAX_CALLIN_BYTES) {
    return NextResponse.json({ error: "Send an audio file (2 MB or less) as 'audio'." }, { status: 400 });
  }
  try {
    const analysis = await inspectUpload(Buffer.from(await file.arrayBuffer()));
    const name = cleanCallerName(form.get("name"));
    if (!analysis.verdict.ok) {
      return NextResponse.json({ ok: false, transcript: analysis.transcript, skipReason: analysis.verdict.reason });
    }
    const reaction = await getStation().callinReaction({ transcript: analysis.transcript, name }, { commit: false });
    return NextResponse.json({
      ok: true,
      transcript: analysis.transcript,
      reaction: reaction ? { script: reaction.script, turns: reaction.turns, audioUrl: reaction.audioUrl, durationMs: reaction.durationMs } : null,
    });
  } catch (error) {
    if (error instanceof CallinError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error("[radio] call-in preview failed", error);
    return NextResponse.json({ error: "Preview failed." }, { status: 500 });
  }
}
