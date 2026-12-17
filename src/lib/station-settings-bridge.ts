// Server-only bridge to Host & Station Settings. The settings store reads the disk, but config.ts
// is also bundled for the browser and the proxy, so it must not import the store. The store
// registers itself here when the Node server loads it (see instrumentation.ts).
export type StationSettingsBridge = typeof import("@/lib/station-settings");

const KEY = Symbol.for("okanagan-ai-radio.station-settings");

type Holder = { [KEY]?: StationSettingsBridge };

export function registerStationSettings(mod: StationSettingsBridge) {
  (globalThis as Holder)[KEY] = mod;
}

export function stationSettingsModule(): StationSettingsBridge {
  const mod = (globalThis as Holder)[KEY];
  if (!mod) throw new Error("station settings not loaded");
  return mod;
}
