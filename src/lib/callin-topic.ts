// Call-in topic segments: the story read in full first (from the outlet, with where and the
// credit), then one or two short, genuinely funny but grounded lines from the two hosts, then a
// fun question and an invitation to call in with the "Call the station" button on the website.
import { COHOST_NAME, HOST_NAME, loadConfig, shortName } from "@/lib/config";
import { FILLER_RE, banterProblems, parseBanter, reserveWritingCall, type Turn } from "@/lib/banter";
import { splitSentences, wordsIn } from "@/lib/desk";
import { hasFluff, ON_AIR_NAME } from "@/lib/script";
import type { TopicParts } from "@/lib/quirky";

export const TOPIC_MAX_REACTIONS = 2;
export const TOPIC_REACTION_MAX_WORDS = 26;
// Whole segment, including the read and the invitation. About 170 words is about 70 seconds.
export const TOPIC_MAX_WORDS = 170;
const TOPIC_MAX_TOKENS = 200;

export const CALLIN_INVITES: readonly string[] = [
  "Call in with the Call the station button on okanaganradio.com and tell us.",
  "Hit the Call the station button on okanaganradio.com and let us hear it.",
  "Use the Call the station button on our website, okanaganradio.com, and tell us your answer.",
  "Send us a call-in with the Call the station button on okanaganradio.com.",
];

export type TopicScript = { turns: Turn[]; question: string };

// The writer marks the question line with "QUESTION:". Everything else is a host line.
export function parseTopicReply(raw: string, hostName = HOST_NAME, cohostName = COHOST_NAME): { reactions: Turn[]; question: string; asker: "host" | "cohost" } | null {
  const lines = raw.split(/\n+/).map((l) => l.trim()).filter(Boolean);
  const qi = lines.findIndex((l) => /^question\s*:/i.test(l));
  if (qi < 0) return null;
  let question = lines[qi]!.replace(/^question\s*:\s*/i, "").trim();
  let asker: "host" | "cohost" = "host";
  const who = /^(luke|jamie|host|cohost)\s*:\s*/i.exec(question);
  if (who) {
    asker = /jamie|cohost/i.test(who[1]!) ? "cohost" : "host";
    question = question.slice(who[0].length).trim();
  }
  const reactionLines = [...lines.slice(0, qi), ...lines.slice(qi + 1)];
  if (!reactionLines.length) return { reactions: [], question, asker };
  const reactions = parseBanter(reactionLines.join("\n"), hostName, cohostName);
  if (!reactions) return null;
  return { reactions, question, asker };
}

const CORNY_RE =
  /\b(pun intended|get it|ba dum|hilarious|so funny|lol|haha|cracking up|laugh out loud|you can't make this up|only in|what are the odds|talk about|literally|epic|iconic)\b/i;
const MEAN_RE = /\b(stupid|idiot|dumb|ugly|loser|moron|pathetic|weirdo|freak)\b/i;

export function topicProblems(
  reactions: Turn[],
  question: string,
  parts: TopicParts,
  names: { hostName?: string; cohostName?: string } = {},
): string[] {
  const problems: string[] = [];
  if (reactions.length < 1) problems.push("no reaction");
  if (reactions.length > TOPIC_MAX_REACTIONS) problems.push("too many reactions");
  for (const t of reactions) {
    if (wordsIn(t.text) > TOPIC_REACTION_MAX_WORDS) problems.push("long reaction");
    if (/\?/.test(t.text)) problems.push("reaction is a question");
  }
  const q = question.trim();
  if (!/\?$/.test(q)) problems.push("question missing");
  if (wordsIn(q) < 5 || wordsIn(q) > 30) problems.push("question length");
  if ((q.match(/\?/g) ?? []).length > 1) problems.push("more than one question");
  const all = [...reactions.map((t) => t.text), q].join(" ");
  if (CORNY_RE.test(all)) problems.push("corny");
  if (MEAN_RE.test(all)) problems.push("mean");
  if (FILLER_RE.test(all) || hasFluff(all)) problems.push("filler");
  if (/\b(call in|call-in|call the station|phone|website)\b/i.test(reactions.map((t) => t.text).join(" ") + " " + q)) problems.push("invitation in writer lines");
  if (/\b(song|songs|tune|track)\b/i.test(all)) problems.push("song reference");
  if (/!/.test(all)) problems.push("hype");
  if (new RegExp(ON_AIR_NAME, "i").test(all)) problems.push("station name");
  for (const s of splitSentences(all)) if (wordsIn(s) > 34) problems.push("long sentence");
  // Facts: numbers, names and dates must come from the story (the shared banter guard).
  const facts = banterProblems(
    [{ speaker: "cohost", text: parts.read }, ...(reactions.length ? reactions : [{ speaker: "host" as const, text: q }]), { speaker: "host", text: q }],
    {
      source: parts.source,
      category: "wider",
      clock: "",
      lastSongTitle: null,
      opener: "cohost",
      hostName: names.hostName,
      cohostName: names.cohostName,
    },
  ).filter((p) => /^(new |credit|song credit|banned|url|symbols|malformed)/.test(p));
  problems.push(...facts);
  return [...new Set(problems)];
}

export function topicSystemPrompt(hostName = HOST_NAME, cohostName = COHOST_NAME) {
  const luke = shortName(hostName);
  const co = shortName(cohostName);
  return "You write a short call-in topic segment for " + luke + " and " + co + ", the two hosts of " + ON_AIR_NAME + ", a country station in Kelowna, B.C. The story has ALREADY been read to listeners in full. Now the hosts react, then ask listeners a fun question.\n" +
    "Output:\n" +
    "1 or 2 reaction lines, each starting \"" + luke.toUpperCase() + ":\" or \"" + co.toUpperCase() + ":\", " + luke.toUpperCase() + " first, alternating.\n" +
    "Then one line starting \"QUESTION:\" with one fun question for listeners.\n" +
    "REACTIONS: each is one or two short spoken sentences, under 24 words, that finds the genuinely funny or quirky side of what actually happened in the story. Grounded, dry, friendly, like two real radio hosts amused by a true story. Build on a detail from the STORY. Do not invent anything that happened, and do not put words in anyone's mouth.\n" +
    "Style examples of good reaction lines (for tone only, do not reuse them): 'Christmas carols in a Jack Skellington costume is a bold mix of holidays.' / 'A library making a leg brace for a chicken is not something you hear every day.'\n" +
  "Do not start lines with 'Who knew', 'Who would have thought' or 'Right?'. Do not use 'Talk about', 'holiday spirit', exclamation marks, or puns.\n" +
  "QUESTION: one light, fun question listeners can answer from their own life or opinion, tied to the story (for example what they would do, or the best or worst of something). Not a yes/no question. Do not mention calling in; the invitation is added separately.\n" +
    "Reactions are statements only: never put a question mark in a reaction, not even a rhetorical one like 'Who knew...?' or 'Right?'. Never name a month that is not in the STORY ('Christmas' is fine, 'December' is not unless the STORY says December).\n" +
    "FACTS: use only the STORY. Do not add any number, date, name, place or detail that is not in it. Canadian English, contractions.\n" +
    "If the story is not actually funny or quirky, output NONE.";
}

export function topicUserPrompt(parts: TopicParts) {
  return ["STORY AS READ: " + parts.read, "MORE FROM THE SAME STORY: " + (parts.extra.join(" ") || "(none)"), "HEADLINE: " + parts.headline].join("\n");
}

export type TopicWriteResult = { ok: true; script: TopicScript } | { ok: false; reason: string };

export function buildTopicTurns(
  parts: TopicParts,
  reactions: Turn[],
  question: string,
  asker: "host" | "cohost",
  inviteIndex: number,
): Turn[] {
  const turns: Turn[] = [{ speaker: "cohost", text: parts.read }];
  for (const r of reactions) {
    const prev = turns.at(-1)!;
    if (prev.speaker === r.speaker) prev.text = prev.text + " " + r.text;
    else turns.push({ ...r });
  }
  const invite = CALLIN_INVITES[inviteIndex % CALLIN_INVITES.length]!;
  const text = question.trim() + " " + invite;
  const prev = turns.at(-1)!;
  if (prev.speaker === asker) prev.text = prev.text + " " + text;
  else turns.push({ speaker: asker, text });
  return turns;
}

export async function writeTopicSegment(
  parts: TopicParts,
  options: { inviteIndex?: number; fetchImpl?: typeof fetch } = {},
): Promise<TopicWriteResult> {
  const config = loadConfig();
  if (!config.banterEnabled || !config.llmApiKey) return { ok: false, reason: "writer disabled" };
  const fetchImpl = options.fetchImpl ?? fetch;
  let last = "error";
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!reserveWritingCall()) return { ok: false, reason: "daily cap" };
    try {
      const response = await fetchImpl(config.llmBaseUrl + "/chat/completions", {
        method: "POST",
        headers: { Authorization: "Bearer " + config.llmApiKey, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.llmModel,
          temperature: attempt ? 0.5 : 0.8,
          max_tokens: TOPIC_MAX_TOKENS,
          messages: [
            { role: "system", content: topicSystemPrompt(config.hostName, config.cohostName) },
            { role: "user", content: topicUserPrompt(parts) + (attempt ? "\nYour last attempt was rejected for: " + last + ". Fix that, or output NONE." : "") },
          ],
        }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) return { ok: false, reason: "http " + response.status };
      const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const raw = (payload.choices?.[0]?.message?.content ?? "").trim();
      if (/^none\.?$/i.test(raw)) return { ok: false, reason: "writer says not funny" };
      const parsed = parseTopicReply(raw, config.hostName, config.cohostName);
      if (!parsed) {
        last = "unparsed";
        continue;
      }
      const problems = topicProblems(parsed.reactions, parsed.question, parts, config);
      if (problems.length) {
        last = problems.join(", ");
        console.log("[radio] call-in topic draft rejected: " + last + " | " + raw.replace(/\s+/g, " ").slice(0, 300));
        continue;
      }
      const asker = parsed.asker;
      const turns = buildTopicTurns(parts, parsed.reactions, parsed.question, asker, options.inviteIndex ?? 0);
      const words = wordsIn(turns.map((t) => t.text).join(" "));
      if (words > TOPIC_MAX_WORDS) {
        last = "too long";
        continue;
      }
      return { ok: true, script: { turns, question: parsed.question } };
    } catch (error) {
      console.error("[radio] call-in topic writer failed", error);
      return { ok: false, reason: "error" };
    }
  }
  return { ok: false, reason: last };
}
