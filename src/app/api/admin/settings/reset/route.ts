import { NextResponse } from "next/server";
import {
  defaultStationSettings,
  getSettingsUpdatedAt,
  getStationSettings,
  resetStationSettings,
  SETTINGS_VOICES,
} from "@/lib/station-settings";

// Admin-only (see proxy.ts). Clears every Host & Station Settings override.
export async function POST() {
  try {
    await resetStationSettings();
  } catch (error) {
    console.error("[radio] could not reset station settings", error);
    return NextResponse.json({ error: "Couldn't reset the settings. Try again." }, { status: 500 });
  }
  console.log("[radio] station settings reset to defaults from admin");
  return NextResponse.json(
    {
      settings: getStationSettings(),
      defaults: defaultStationSettings(),
      voices: SETTINGS_VOICES,
      updatedAt: getSettingsUpdatedAt(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
