// Runs once when the server starts. The station is a live radio: its clock, schedule and audio
// pipeline must be on the air from the first second the process is up, not when the first
// listener happens to connect.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Host & Station Settings saved in /admin, available before the station starts.
  await import("@/lib/station-settings");
  const { getStation } = await import("@/lib/station");
  const { getBroadcast } = await import("@/lib/broadcast");
  const { parkListenerSessionsSync, recoverListenerSessions } = await import("@/lib/listeners");
  await recoverListenerSessions();
  getStation();
  getBroadcast().start();
  const park = () => {
    try {
      parkListenerSessionsSync();
    } catch (error) {
      console.error("[radio] listener park failed", error);
    }
  };
  process.once("SIGTERM", park);
  process.once("SIGINT", park);
  process.once("beforeExit", park);
  console.log("[radio] station on the air (continuous playout)");
}
