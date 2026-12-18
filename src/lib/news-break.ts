import { stationSettingsModule } from "@/lib/station-settings-bridge";
// Two-host news breaks, in the order a listener needs them:
//   1. Jamie's opener.
//   2. The story, read clearly and completely: what happened, where, when, the key facts and the
//      credit. This turn comes straight from the desk's line, never from the writer, so it can
//      not be skipped, garbled or assumed.
//   3. Only then, at most two short reactions, each stating a real fact from the same source that
//      the read did not already say. If the source has nothing more, there are no reactions and
//      the station airs a clean read.
import { tokens } from "@/lib/aired";
import { COHOST_NAME, COHOST_OPENER, HOST_NAME, loadConfig, shortName } from "@/lib/config";
import { cohostOpener } from "@/lib/banter";
import {
  FILLER_RE,
  banterProblems,
  creditedOutlet,
  parseBanter,
  reserveWritingCall,
  type Turn,
} from "@/lib/banter";
import { cleanHeadline, splitSentences, wordsIn } from "@/lib/desk";
import { storyCore, storyDetailSentences } from "@/lib/news-detail";
import { ON_AIR_NAME } from "@/lib/script";
import type { Story } from "@/lib/types";

export const NEWS_READ_MAX_WORDS = 75;
export const REACTION_MAX_TURNS = 2;
export const REACTION_MAX_WORDS = 28;
export const REACTION_TOTAL_MAX_WORDS = 48;
// Share of the headline's content words the read must carry.
export const HEADLINE_COVERAGE = 0.6;
// A read this short with no second sentence is only a headline.
const HEADLINE_ONLY_WORDS = 12;
const REACTION_MAX_TOKENS = 120;

export type NewsBreakParts = {
  // The story as Jamie reads it: facts plus credit, without the time or station close.
  read: string;
  // Source sentences the read did not say. Reactions may draw on these and nothing else.
  extra: string[];
  // The story's headline, used to check the read really contains the story.
  headline: string;
  outlet: string | null;
};

// Builds what is read and what is left over from a desk line and its stories. Null when the desk
// line is not a plain news item (no story text to read).
export function newsBreakParts(deskLine: string, stories: Pick<Story, "title" | "summary">[]): NewsBreakParts | null {
  const outlet = creditedOutlet(deskLine);
  let core = storyCore(deskLine);
  // "From Castanet: A crash ..." reads better as the crash, then the credit.
  const lead = /^From ([^:]{2,60}):\s*([\s\S]+)$/.exec(core);
  if (lead) core = `${lead[2]!.trim()} That's according to ${lead[1]!.trim()}.`;
  core = core.replace(/\s+/g, " ").trim();
  if (!core || wordsIn(core) > NEWS_READ_MAX_WORDS) return null;
  const story = stories[0];
  const extra = story ? storyDetailSentences(story, deskLine) : [];
  // A bare headline is not the story: the first detail sentence joins the read, before the credit.
  const creditAt = /\s*That's (?:from|according to|per) [^.]+\.\s*$/.exec(core);
  const body = creditAt ? core.slice(0, creditAt.index) : core;
  if (extra.length && wordsIn(body) < HEADLINE_ONLY_WORDS && splitSentences(body).length === 1) {
    const first = extra.shift()!;
    core = `${body.replace(/\s+$/, "")}${/[.!?]$/.test(body) ? "" : "."} ${first}${creditAt ? ` ${creditAt[0].trim()}` : ""}`;
  }
  const headline = story ? cleanHeadline(story.title) : (core.split(/(?<=[.!?])\s+/)[0] ?? core);
  // A detail sentence only counts if it carries at least four content words the read did not
  // already say (so "traffic is flowing again" after "crash cleared" is not new).
  const said = new Set([...factWords(`${core} ${headline}`)].map((w) => w.slice(0, 5)));
  // Name lists ("Jane Doe, Member of Parliament for ...") are not facts a host can say.
  const nameList = (sentence: string) => {
    const words = sentence.split(/\s+/);
    return words.filter((w) => /^[A-Z]/.test(w)).length / words.length > 0.4;
  };
  const vague = /\b(?:further|more) (?:details|information)\b|\bupdates? (?:as|when)\b|\bwill be (?:provided|released)\b|\bcould not be reached\b/i;
  const fresh = extra.filter((sentence) => !nameList(sentence) && !vague.test(sentence) && [...factWords(sentence)].filter((w) => !said.has(w.slice(0, 5))).length >= 4);
  return { read: core, extra: fresh, headline, outlet };
}

// The first content turn (right after the opener) must be the story itself.
export function newsStructureProblems(turns: Turn[], parts: Pick<NewsBreakParts, "headline" | "outlet">): string[] {
  const problems: string[] = [];
  // Jamie's tagline, when it is due, is her own first turn; the story is the next one.
  const first = turns[0]?.text === COHOST_OPENER || turns[0]?.text === cohostOpener() ? turns[1] : turns[0];
  if (!first) return ["no story turn"];
  if (first.speaker !== "cohost") problems.push("story not read by Jamie");
  const need = tokens(parts.headline);
  if (need.size) {
    const have = tokens(first.text);
    let shared = 0;
    for (const word of need) if (have.has(word)) shared += 1;
    if (shared / need.size < HEADLINE_COVERAGE) problems.push("story not read first");
  }
  if (/\?/.test(first.text)) problems.push("story turn is a question");
  if (parts.outlet && !first.text.toLowerCase().includes(parts.outlet.toLowerCase())) problems.push("credit not in the read");
  return problems;
}

// Words a reaction may share with the source without it counting as a fact.
const COMMON = new Set(["that", "this", "there", "their", "about", "have", "has", "been", "were", "was", "with", "from", "they", "them", "than", "then", "also", "more", "most", "some", "into", "over", "after", "before", "which", "would", "could", "should", "just"]);

function factWords(text: string) {
  return new Set([...tokens(text)].filter((w) => w.length >= 4 && !COMMON.has(w)));
}

const REACTION_FILLER =
  /\b(wow|tough|sad|scary|terrible|rough|hefty|big hit|quite a|for sure|definitely|no kidding|honestly|you know|hope|hoping|wish|careful|take care|be safe|stay safe|stay warm|spirits|good one|crazy|wild|huge|interesting|makes sense|good to know|good to see|that'?s something|big news|nice to see|lucky|unlucky|folks|everyone|everybody|listeners)\b/i;

// Reactions to a story that has already been read. `read` and `extra` come from newsBreakParts.
export function reactionProblems(
  reactions: Turn[],
  ctx: { read: string; extra: string[]; source: string; clock: string; lastSongTitle: string | null; hostName?: string; cohostName?: string; category: string },
): string[] {
  const problems: string[] = [];
  if (reactions.length < 1 || reactions.length > REACTION_MAX_TURNS) problems.push("reaction count");
  if (reactions[0] && reactions[0].speaker !== "host") problems.push("host reacts first");
  const all = reactions.map((t) => t.text).join(" ");
  if (wordsIn(all) > REACTION_TOTAL_MAX_WORDS) problems.push("reactions too long");
  const names = [HOST_NAME, COHOST_NAME, ctx.hostName ?? "", ctx.cohostName ?? "", "kate"]
    .flatMap((n) => [n, shortName(n)])
    .map((n) => n.trim().toLowerCase())
    .filter((n) => n.length > 2);
  const readWords = factWords(ctx.read);
  const extraWords = factWords(ctx.extra.join(" "));
  const seen: string[] = [];
  for (const t of reactions) {
    if (wordsIn(t.text) > REACTION_MAX_WORDS) problems.push("long reaction");
    if (/\?/.test(t.text)) problems.push("question");
    if (/!/.test(t.text)) problems.push("hype");
    if (REACTION_FILLER.test(t.text) || FILLER_RE.test(t.text)) problems.push("filler");
    const lower = t.text.toLowerCase();
    if (names.some((n) => new RegExp(`\\b${n}\\b`).test(lower))) problems.push("names the other host");
    if (new RegExp(ON_AIR_NAME, "i").test(t.text)) problems.push("station name");
    if (/\b(song|songs|tune|track|playlist|album)\b/i.test(t.text)) problems.push("song reference");
    if (ctx.lastSongTitle && lower.includes(ctx.lastSongTitle.toLowerCase())) problems.push("song title");
    // A real fact: at least two content words from the source that the read did not already say.
    const mine = factWords(t.text);
    let fresh = 0;
    for (const w of mine) if (extraWords.has(w) && !readWords.has(w)) fresh += 1;
    if (fresh < 2) problems.push("no new fact");
    for (const prior of seen) {
      const a = factWords(prior);
      let same = 0;
      for (const w of mine) if (a.has(w)) same += 1;
      if (mine.size && same / mine.size > 0.6) problems.push("repeats itself");
    }
    seen.push(t.text);
  }
  // Numbers, dates, names, credit and the rest of the fact guard run over read + reactions together.
  const facts = banterProblems(
    [{ speaker: "cohost", text: ctx.read }, ...reactions],
    { source: ctx.source, category: ctx.category, clock: ctx.clock, lastSongTitle: ctx.lastSongTitle, opener: "cohost", hostName: ctx.hostName, cohostName: ctx.cohostName },
  ).filter((p) => !["long turn", "long sentence", "too long", "too short", "turns", "one voice"].includes(p));
  problems.push(...facts);
  return [...new Set(problems)];
}

export function newsReactionSystemPrompt(hostName = HOST_NAME, cohostName = COHOST_NAME) {
  const luke = shortName(hostName);
  const co = shortName(cohostName);
  return `You write the short reactions that follow a news item on ${ON_AIR_NAME}, a small-town radio station in Kelowna, B.C. The item has ALREADY been read to listeners in full by ${co}. ${luke} reacts first, then ${co} may add one more line. They are two equal co-hosts: neither is the main host and neither is the sidekick, so both lead, read and react as equals.
Output either the single word NONE, or 1 or 2 lines, each starting "${luke.toUpperCase()}:" or "${co.toUpperCase()}:", ${luke.toUpperCase()} first, speakers alternating.
Each line is one or two short spoken sentences, under 24 words, that states ONE specific fact taken from EXTRA FACTS in plain words (who, what, where, when, how many), or ties it to a place named in the SOURCE. Do not repeat what was already read.
Never: ask a question, give advice or a wish ("drive careful", "hope", "fingers crossed"), make a joke or tease, name the other host, mention a song, say the station name or the time, use exclamation marks, or give a generic opinion ("that's tough", "wow", "scary").
FACTS: use only the SOURCE. Do not add any number, date, day, name, place, organization, cause, quote or detail that is not in it. Keep numbers exactly as the SOURCE says them. Canadian English, contractions.
If EXTRA FACTS cannot give every line a real fact, output NONE.`;
}

export function newsReactionUserPrompt(parts: NewsBreakParts) {
  return [
    `ALREADY READ: ${parts.read}`,
    `EXTRA FACTS (not yet said): ${parts.extra.join(" ")}`,
    `SOURCE: ${parts.extra.join(" ")} ${parts.read}`,
  ].join("\n");
}

export type ReactionResult = { ok: true; turns: Turn[] } | { ok: false; reason: string };

// Asks the writer for reactions to an already-read story. Two tries, each guarded; anything that
// is not clean returns a reason and the caller airs a clean read.
export async function writeNewsReactions(
  parts: NewsBreakParts,
  extra: { category: string; clock: string; lastSongTitle: string | null },
  trace?: { raw: string; problems: string[] }[],
): Promise<ReactionResult> {
  const config = loadConfig();
  if (!config.banterEnabled) return { ok: false, reason: "disabled" };
  if (!parts.extra.length) return { ok: false, reason: "no extra substance" };
  // The credit sits last so the outlet is read cleanly by the guard.
  const source = `${parts.extra.join(" ")} ${parts.read}`;
  let lastReason = "unwritten";
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!reserveWritingCall()) return { ok: false, reason: "daily cap" };
    try {
      const messages = [
        { role: "system", content: withDirections(newsReactionSystemPrompt(config.hostName, config.cohostName)) },
        { role: "user", content: newsReactionUserPrompt(parts) + (attempt ? `\nYour last attempt was rejected for: ${lastReason}. Fix that, or output NONE.` : "") },
      ];
      const response = await fetch(`${config.llmBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.llmApiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: config.llmModel, temperature: attempt ? 0.4 : 0.6, max_tokens: REACTION_MAX_TOKENS, messages }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) return { ok: false, reason: `http ${response.status}` };
      const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
      const raw = (payload.choices?.[0]?.message?.content ?? "").trim();
      if (/^none\.?$/i.test(raw)) {
        trace?.push({ raw, problems: [] });
        return { ok: false, reason: "writer found nothing to add" };
      }
      const parsed = parseBanter(raw, config.hostName, config.cohostName);
      if (!parsed) {
        trace?.push({ raw, problems: ["unparsed"] });
        lastReason = "unparsed";
        continue;
      }
      const problems = reactionProblems(parsed, {
        read: parts.read,
        extra: parts.extra,
        source,
        clock: extra.clock,
        lastSongTitle: extra.lastSongTitle,
        hostName: config.hostName,
        cohostName: config.cohostName,
        category: extra.category,
      });
      trace?.push({ raw, problems });
      if (problems.length) {
        lastReason = problems.join(", ");
        console.log(`[radio] news reactions rejected: ${lastReason}`);
        continue;
      }
      return { ok: true, turns: parsed };
    } catch (error) {
      console.error("[radio] news reactions failed", error);
      return { ok: false, reason: "error" };
    }
  }
  return { ok: false, reason: lastReason };
}

// Host personality notes and extra on-air directions saved in /admin, appended after the rules.
function withDirections(prompt: string) {
  try {
    return prompt + stationSettingsModule().writerDirections();
  } catch {
    return prompt;
  }
}
