import { stationSettingsModule } from "@/lib/station-settings-bridge";
// Call-in topic segments: the story read in full first (from the outlet, with where and the
// credit), then one or two short, genuinely funny but grounded lines from the two hosts, then a
// fun question and an invitation to call in with the "Call the station" button on the website.
import { COHOST_NAME, HOST_NAME, loadConfig, shortName } from "@/lib/config";
import { FILLER_RE, banterProblems, parseBanter, reserveWritingCall, type Turn } from "@/lib/banter";
import { splitSentences, wordsIn } from "@/lib/desk";
import { hasFluff, ON_AIR_NAME } from "@/lib/script";
import type { TopicParts } from "@/lib/quirky";

export const TOPIC_MAX_REACTIONS = 3;
export const TOPIC_REACTION_MAX_WORDS = 26;
// Whole segment, including the read and the invitation. About 170 words is about 70 seconds.
export const TOPIC_MAX_WORDS = 170;
const TOPIC_MAX_TOKENS = 200;

export const CALLIN_INVITES: readonly string[] = [
  "So pick a side and call in with the Call the station button on okanaganradio.com.",
  "We want to hear it. Hit the Call the station button on okanaganradio.com and make your case.",
  "Whose side are you on? Use the Call the station button on okanaganradio.com and tell us.",
  "Settle it for us. Call in with the Call the station button on okanaganradio.com.",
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
// Punching down or swearing. Cheeky teasing of the situation is fine.
const MEAN_RE =
  /\b(stupid|idiots?|dumb|ugly|loser|moron|pathetic|weirdo|freak|fat|crazy|insane|psycho|creep)\b|\b(damn|hell no|crap|shit|fuck\w*|bitch|ass)\b/i;
// Keep tragedy, crime and politics out of the banter too.
const OFF_LIMITS_RE = /\b(died|death|killed|victim|murder\w*|election|vote for|liberal|conservative|ndp|trump|poilievre|carney|premier|minister)\b/i;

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
  }
  const q = question.trim();
  if (!/\?$/.test(q)) problems.push("question missing");
  if (wordsIn(q) < 5 || wordsIn(q) > 30) problems.push("question length");
  if ((q.match(/\?/g) ?? []).length > 1) problems.push("more than one question");
  // Pick a side: the question offers two ways to see it.
  if (!/\bor\b/i.test(q)) problems.push("question does not pick a side");
  const all = [...reactions.map((t) => t.text), q].join(" ");
  if (CORNY_RE.test(all)) problems.push("corny");
  if (MEAN_RE.test(all)) problems.push("mean or swearing");
  if (OFF_LIMITS_RE.test(all)) problems.push("off limits");
  if (FILLER_RE.test(all) || hasFluff(all)) problems.push("filler");
  if (/\b(call in|call-in|call the station|phone|website)\b/i.test(reactions.map((t) => t.text).join(" ") + " " + q)) problems.push("invitation in writer lines");
  if (/\b(song|songs|tune|track)\b/i.test(all)) problems.push("song reference");
  if ((all.match(/!/g) ?? []).length > 3) problems.push("too much hype");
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
  const L = luke.toUpperCase();
  const C = co.toUpperCase();
  return "You write a short call-in topic segment for " + luke + " and " + co + ", the two equal co-hosts (neither is the main host or the sidekick) of " + ON_AIR_NAME + ", a country station in Kelowna, B.C. The story has ALREADY been read to listeners in full. Now the hosts react with energy, attitude and real country-radio pizzazz (playful phrasing, warm teasing, lively punctuation), then ask listeners to pick a side.\n" +
    "Output:\n" +
    "2 or 3 reaction lines, each starting \"" + L + ":\" or \"" + C + ":\", " + L + " first, alternating.\n" +
    "Then one line starting \"QUESTION:\" with one pick-a-side question for listeners.\n" +
    "REACTIONS: high-energy morning-show banter. The hosts tease the story and playfully tease each other, and one of them gives a quick hot take or a mild, good-natured roast of the situation. Build on a detail that is actually in the STORY. A short rhetorical jab is fine (for example 'Seriously, " + co + "?'). Opinions and jokes can be the hosts' own; facts cannot. Each reaction is under 24 words.\n" +
    "Style examples for tone only (do not reuse them): '" + L + ": A chicken in a custom leg brace. That bird is living better than me, " + co + ".' / '" + C + ": Honestly, I'd take the brace. You'd just complain about the colour.'\n" +
    "QUESTION: a provocative pick-a-side question with two clear sides, joined by 'or', such as 'Is this guy a genius or should he be banned from the Costco?' Cheeky and opinionated. Do not mention calling in; the invitation is added separately.\n" +
    "TONE LIMITS: cheeky, never cruel. No swearing, no insults aimed at a person, nothing about tragedy, crime victims or politics. No puns, no 'Talk about', no corny catchphrases.\n" +
    "FACTS: use only the STORY. Do not add any number, date, name, place or detail that is not in it, and never name a month that is not in the STORY. Canadian English, contractions.\n" +
    "If the story is not actually odd, ridiculous or funny, output NONE.";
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
            { role: "system", content: withDirections(topicSystemPrompt(config.hostName, config.cohostName)) },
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

// Host personality notes and extra on-air directions saved in /admin, appended after the rules.
function withDirections(prompt: string) {
  try {
    return prompt + stationSettingsModule().writerDirections();
  } catch {
    return prompt;
  }
}
