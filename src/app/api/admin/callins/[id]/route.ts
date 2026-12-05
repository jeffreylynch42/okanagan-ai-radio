import { NextRequest, NextResponse } from "next/server";
import { deleteCallin, reviewCallin } from "@/lib/callin";
import { isCallinId, publicCallin, type CallinAction } from "@/lib/callin-model";

const ACTIONS: CallinAction[] = ["approve", "reject", "hold"];

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isCallinId(id)) return NextResponse.json({ error: "Not found." }, { status: 404 });
  const body = (await request.json().catch(() => null)) as { action?: unknown } | null;
  const action = ACTIONS.find((item) => item === body?.action);
  if (!action) return NextResponse.json({ error: "Use approve, reject, or hold." }, { status: 400 });
  const result = await reviewCallin(id, action);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ callin: publicCallin(result.entry) });
}

export async function DELETE(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isCallinId(id) || !(await deleteCallin(id))) return NextResponse.json({ error: "Not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
