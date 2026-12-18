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

/**
 * Two-host segments (duo news breaks, call-in reactions, call-in topics): who leads. The segments are
 * written with Host 2 reading/opening; Host 1 and Host 2 take turns leading, so neither is the
 * "secondary" host (Jeff, Dec 18 2026: "there's supposed to be two equal hosts").
 */
export function duoLeadForTurn(turn: number): VoiceRole {
  return turn % 2 === 0 ? "cohost" : "host";
}

export function otherSpeaker(role: VoiceRole): VoiceRole {
  return role === "host" ? "cohost" : "host";
}

/** Swap which host speaks each line, keeping the words. */
export function swapSpeakers<T extends { speaker: VoiceRole }>(turns: T[]): T[] {
  return turns.map((t) => ({ ...t, speaker: otherSpeaker(t.speaker) }));
}

/**
 * Put a two-host segment in the voices of the host who leads this time. TURNS is the segment as
 * written (Host 2 reads/opens), optionally with Host 2's tagline as its own first turn. When Host 1
 * leads, the speakers are swapped and Host 2's tagline turn is dropped (it names Host 2).
 */
export function leadDuoTurns<T extends { speaker: VoiceRole; text: string }>(turns: T[], lead: VoiceRole, taglineText?: string): T[] {
  if (lead === "cohost") return turns;
  const hasTagline = Boolean(taglineText) && turns[0]?.speaker === "cohost" && turns[0]?.text === taglineText;
  const body = hasTagline ? turns.slice(1) : turns;
  return swapSpeakers(body);
}
