// Runs once when the server starts. The station is a live radio: its clock, schedule and audio
// pipeline must be on the air from the first second the process is up, not when the first
// listener happens to connect.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getStation } = await import("@/lib/station");
  const { getBroadcast } = await import("@/lib/broadcast");
  getStation();
  getBroadcast().start();
  console.log("[radio] station on the air (continuous playout)");
}
