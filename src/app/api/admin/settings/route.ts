import { NextResponse } from "next/server";
import {
  defaultStationSettings,
  getSettingsUpdatedAt,
  getStationSettings,
  saveSettingsOverrides,
  SETTINGS_VOICES,
  validateSettingsPatch,
} from "@/lib/station-settings";

// Admin-only (see proxy.ts). Host & Station Settings saved from /admin.

function payload() {
  return {
    settings: getStationSettings(),
    defaults: defaultStationSettings(),
    voices: SETTINGS_VOICES,
    updatedAt: getSettingsUpdatedAt(),
  };
}

export async function GET() {
  return NextResponse.json(payload(), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const body = (await request.json().catch(() => null)) as unknown;
  const result = validateSettingsPatch(body);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
  try {
    await saveSettingsOverrides(result.overrides);
  } catch (error) {
    console.error("[radio] could not save station settings", error);
    return NextResponse.json({ error: "Couldn't save the settings. Try again." }, { status: 500 });
  }
  console.log("[radio] station settings saved from admin");
  return NextResponse.json(payload(), { headers: { "Cache-Control": "no-store" } });
}
