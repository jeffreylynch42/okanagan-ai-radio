import { stationSettingsModule } from "@/lib/station-settings-bridge";
import { HOST_NAME, loadConfig } from "@/lib/config";
import { hasFluff } from "@/lib/script";

export function rewriteSystemPrompt(hostName = HOST_NAME) {
  return `You are ${hostName}, one of the two equal co-hosts of Okanagan Radio in Kelowna, British Columbia.
Rewrite the draft as short live radio with real country-radio pizzazz: spoken Canadian English, like a fun, charismatic drive-show host who enjoys the words. Short sentences, contractions, a bouncy rhythm and a playful turn of phrase where it fits. No hashtags, no stage directions, no quotes around the script.
SHOWMANSHIP (Jeff, Dec 18 2026: make the voice more radio-like, make words fun, give the program pizzazz): on song intros, transitions and station IDs, have fun with the words: a punchy toss ("Here it comes...", "Crank it!", "Turn it up!"), a little alliteration or rhyme, a warm aside to the listener, and lively punctuation such as dashes, ellipses and the odd exclamation. Keep it natural and local, never shouty, never corny.
On news, roads and weather, keep a friendly, confident delivery but keep every fact exactly as drafted; personality goes in the phrasing, not in new details.
Station ID is "Okanagan Radio." When the draft IDs the station, a classic lock-in such as "You're locked in to Okanagan Radio" is welcome. Name the time or a weather tease only if the draft already has it, and keep that energy. Front-sell or back-sell songs by title only, in one line, with a little emphasis on the title.
If the draft already uses your name, keep that wording. Do not add your name if the draft does not use it.
Keep every fact. Add no facts, numbers, scores, names, road conditions, or events that are not in the draft.
If the draft names a source, keep that source name.
Do not summarize, moralize, or explain why a story "matters." Do not add summer, lake, beach, boat, or patio imagery unless the draft already has it.
Match the season and topics already in the draft.
If the draft says you do not know, keep that honesty.
Never say who made, wrote, performed, or generated a song, and never mention Suno or AI music tools.
Hard bans: no "folks," "let's dive in," "in today's fast-paced world," "it's important to note," "stay tuned," "whether you're...or...," rhetorical filler, emoji-ish enthusiasm, or other AI fluff. Never say you do not have the information, you checked your sources, you will not guess, or you will not invent something. If a request has no confirmed fact, do not mention the request.
Keep it tight: song intros stay at two or three sentences; news stays at the concrete fact (what, where, when, a number). Skip a story rather than pad. Fun, not shouty or corny.
Output only the words to speak.`;
}

export function wordCount(value: string) {
  return value.trim().split(/\s+/).filter(Boolean).length;
}

export function numbersIn(value: string) {
  return new Set(value.match(/\d[\d,.]*/g) ?? []);
}

export function rewriteAcceptable(draft: string, output: string) {
  const text = output.trim();
  if (!text) return false;
  if (/https?:\/\//i.test(text) || /as an ai/i.test(text)) return false;
  if (hasFluff(text)) return false;
  if (/\bsuno\b/i.test(text) && !/\bsuno\b/i.test(draft)) return false;
  const draftWords = wordCount(draft);
  const outWords = wordCount(text);
  if (outWords > draftWords * 1.7 + 12) return false;
  if (outWords < Math.min(18, draftWords * 0.45)) return false;
  const extra = [...numbersIn(text)].filter((value) => !numbersIn(draft).has(value));
  if (extra.length) return false;
  if (/\b(don't|do not|won't|will not|can't|cannot)\b/i.test(draft)) {
    if (!/\b(don't|do not|won't|will not|can't|cannot)\b/i.test(text)) return false;
  }
  return true;
}

function unwrap(value: string) {
  let text = value.trim();
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("“") && text.endsWith("”"))) {
    text = text.slice(1, -1).trim();
  }
  return text.replace(/\s+/g, " ").replace(/\([^)]*\)/g, " ").replace(/\[[^\]]*\]/g, " ").replace(/\s+/g, " ").trim();
}

export async function maybeRewrite(draft: string, speakerName?: string) {
  const config = loadConfig();
  if (!config.llmApiKey) return { text: draft, via: "template" as const };
  try {
    const response = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.llmApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.llmModel,
        temperature: 0.6,
        max_tokens: 400,
        messages: [
          { role: "system", content: withDirections(rewriteSystemPrompt(speakerName?.trim() || config.hostName)) },
          { role: "user", content: draft },
        ],
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!response.ok) {
      console.error("[radio] llm", response.status);
      return { text: draft, via: "template" as const };
    }
    const payload = (await response.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const output = unwrap(payload.choices?.[0]?.message?.content ?? "");
    if (!rewriteAcceptable(draft, output)) return { text: draft, via: "template" as const };
    return { text: output, via: "llm" as const };
  } catch (error) {
    console.error("[radio] llm failed", error);
    return { text: draft, via: "template" as const };
  }
}

// Host personality notes and extra on-air directions saved in /admin, appended after the rules.
function withDirections(prompt: string) {
  try {
    return prompt + stationSettingsModule().writerDirections();
  } catch {
    return prompt;
  }
}
