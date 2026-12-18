import type { VoiceRole } from "@/lib/tts";

/**
 * Solo host breaks (song intros, updates, listener messages, station IDs, call-in intros and
 * thank-yous) alternate between Host 1 and Host 2, so both get about half of them.
 */
export function soloRoleForTurn(turn: number, twoHosts: boolean): VoiceRole {
  if (!twoHosts) return "host";
  return turn % 2 === 0 ? "host" : "cohost";
}

function escapeRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * A solo break written for Host 1, re-credited to whoever reads it. When Host 2 reads it, Host 1's
 * name becomes Host 2's name, so the name on air matches the voice.
 */
export function creditSoloScript(script: string, role: VoiceRole, hostName: string, cohostName: string): string {
  if (role !== "cohost") return script;
  const host = hostName.trim();
  const cohost = cohostName.trim();
  if (!host || !cohost) return script;
  return script.replace(new RegExp(escapeRegex(host), "gi"), cohost);
}
