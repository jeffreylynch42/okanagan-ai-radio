import { loadConfig } from "@/lib/config";

const SYSTEM = `You are the host of a friends-only internet radio station in Kelowna, British Columbia.
Rewrite the draft for the ear: spoken Canadian English, warm, brief, no hashtags, no stage directions, no quotes around the whole script.
Keep every fact. Add no facts, numbers, scores, names, road conditions, or events that are not in the draft.
If the draft names a source, keep that source name.
If the draft explains why something matters to listeners, keep that reason; do not invent a new one.
Do not add summer, lake, beach, boat, or patio imagery unless the draft already has it.
Match the season and topics already in the draft. Do not steer every break toward summer in the Okanagan.
If the draft says you do not know, keep that honesty.
Never say who made, wrote, performed, or generated a song, and never mention Suno or AI music tools. Introduce songs by title only.
Output only the words to speak.`;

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

export async function maybeRewrite(draft: string) {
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
          { role: "system", content: SYSTEM },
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
