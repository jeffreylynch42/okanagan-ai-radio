// Longer news breaks: adds real detail from the same source item to the desk's line.
// Nothing is added that the item did not say. Cut-off text, quotes and junk are dropped.
import { tokenOverlap } from "@/lib/aired";
import { JUNK_SENTENCE, cleanHeadline, sentenceOk, splitSentences, toSpoken, wordsIn } from "@/lib/desk";
import type { Story } from "@/lib/types";

// Target length of the source material handed to a news break, as a multiple of the desk line.
export const NEWS_LENGTH_FACTOR = 1.5;
const MAX_DETAIL_SENTENCES = 2;
const MAX_DETAIL_SENTENCE_WORDS = 48;

const UPDATE_LABEL = /^\s*(?:UPDATE|ORIGINAL|EARLIER|BREAKING|DEVELOPING)\b\s*(?:\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?)?\s*[:.\-]?\s*/i;

function shortenForCheck(sentence: string) {
  return sentence.split(/\s+/).slice(0, 30).join(" ") + ".";
}

// A long sentence is cut at a clause boundary ("..., and", "..., but", ";") into a shorter piece
// that still reads as a complete statement. Only the first piece is kept.
function clausePieces(sentence: string): string[] {
  if (wordsIn(sentence) <= 34) return [sentence];
  const body = sentence.replace(/[.!?]+$/, "");
  const parts = body.split(/;\s+|,\s+(?=(?:and|but|after|while|which|who)\b)|\s+(?=(?:after|while|because|although)\s)/);
  const pieces: string[] = [];
  let acc = "";
  for (const part of parts) {
    const next = acc ? `${acc}, ${part}` : part;
    if (wordsIn(next) > 34) break;
    acc = next;
  }
  if (acc && wordsIn(acc) >= 8 && wordsIn(acc) < wordsIn(sentence)) pieces.push(`${acc.replace(/[,\s]+$/, "")}.`);
  return pieces.length ? pieces : [sentence];
}

function dropLabel(sentence: string) {
  return sentence.replace(UPDATE_LABEL, "").trim();
}

// Detail sentences from the story that are not already in the desk line.
export function storyDetailSentences(story: Pick<Story, "title" | "summary">, deskLine: string): string[] {
  // Text after an "ORIGINAL" or "EARLIER" label is the older version of the story: not detail.
  const raw = (story.summary ?? "").replace(/<[^>]*>/g, " ").split(/\b(?:ORIGINAL|EARLIER)\b/)[0]!.trim();
  const cut = /(\.{3}|\u2026)\s*$/.test(raw);
  let sentences = splitSentences(toSpoken(raw));
  if (cut && sentences.length) sentences = sentences.slice(0, -1);
  const headline = cleanHeadline(story.title).toLowerCase();
  const out: string[] = [];
  for (const s0 of sentences.flatMap(clausePieces)) {
    const s = dropLabel(s0).replace(/^["'\s]+/, "");
    if (!s || /^["']/.test(s) || /["\u201c\u201d]/.test(s)) continue;
    if (!/[.!?]$/.test(s)) continue;
    const n = wordsIn(s);
    if (n < 6 || n > MAX_DETAIL_SENTENCE_WORDS) continue;
    // Long single sentences (over the desk's 34-word limit) are still usable detail if they are
    // complete and clean; only the length rule is relaxed.
    if (!sentenceOk(s) && !(n > 34 && sentenceOk(shortenForCheck(s)))) continue;
    if (JUNK_SENTENCE.test(s)) continue;
    const lower = s.toLowerCase().replace(/[.!?]$/, "");
    if (deskLine.toLowerCase().includes(lower) || lower === headline) continue;
    if (tokenOverlap(s, deskLine) >= 0.6) continue;
    out.push(/[.!?]$/.test(s) ? s : `${s}.`);
    if (out.length >= MAX_DETAIL_SENTENCES) break;
  }
  return out;
}

// The story part of a desk line: without a leading "That was <song>.", a leading credit, and the
// trailing time and station close.
export function storyCore(deskLine: string) {
  return deskLine
    .replace(/^That was [^.]+\.\s*/i, "")
    .replace(/^(?:Okanagan Radio|[A-Z][a-z]+ [A-Z][a-z]+ here on Okanagan Radio)\.\s*/, "")
    .replace(/^It's \d{1,2}(?::\d{2})?\b[^.]*\bin Kelowna\.\s*/i, "")
    .replace(/\s*It's \d{1,2}(?::\d{2})?\b[^.]*\bin Kelowna\.?.*$/i, "")
    .replace(/\s*It's \d{1,2}(?::\d{2})? in the (?:morning|afternoon|evening)\.?.*$/i, "")
    .replace(/\s*Okanagan Radio\.\s*$/, "")
    .trim();
}

function framingWords(deskLine: string) {
  return Math.max(0, wordsIn(deskLine) - wordsIn(storyCore(deskLine)));
}

// The desk line with up to NEWS_LENGTH_FACTOR times its words of source detail added before the
// outlet credit. Returns the desk line unchanged when the item has no usable extra detail.
export function longerNewsSource(deskLine: string, stories: Pick<Story, "title" | "summary">[]): string {
  const story = stories[0];
  if (!story) return deskLine;
  const base = wordsIn(deskLine);
  const target = Math.round(base * NEWS_LENGTH_FACTOR);
  const detail = storyDetailSentences(story, deskLine);
  if (!detail.length) return deskLine;
  // Insert before a trailing credit ("That's according to CBC.") and the time/station close.
  const creditRe = /\s*((?:That's (?:from|according to|per)|From) [^.]+\.)/;
  const m = creditRe.exec(deskLine);
  const picked: string[] = [];
  // Budget by the story text itself, not the "That was ...", time and station-name framing.
  // Target: the whole break (story plus framing) at NEWS_LENGTH_FACTOR times its current length.
  let total = wordsIn(storyCore(deskLine));
  const budget = Math.round(wordsIn(deskLine) * NEWS_LENGTH_FACTOR);
  for (const d of detail) {
    if (total + wordsIn(d) > budget) continue;
    picked.push(d);
    total += wordsIn(d);
  }
  if (!picked.length) return deskLine;
  const extra = picked.join(" ");
  if (m && m.index > 0) return `${deskLine.slice(0, m.index).trim()} ${extra} ${deskLine.slice(m.index).trim()}`.replace(/\s+/g, " ");
  return `${deskLine.trim()} ${extra}`.replace(/\s+/g, " ");
}
