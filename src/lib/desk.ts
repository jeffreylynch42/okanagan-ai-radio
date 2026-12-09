// The news desk: turns vetted source items into short spoken lines. Everything here
// is built from the fetched text itself. Nothing is added that the source did not say.
import { tokenOverlap } from "@/lib/aired";
import { SUMMARY_CUT } from "@/lib/rss";
import type { Story, WeatherBrief } from "@/lib/types";
import { hasFluff } from "@/lib/script";

export const MAX_BREAK_WORDS = 70;
export const MAX_SENTENCE_WORDS = 34;
export const MIN_SENTENCE_WORDS = 5;

export function wordsIn(text: string) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

const MONTHS: Record<string, string> = {
  Jan: "January", Feb: "February", Mar: "March", Apr: "April", Jun: "June", Jul: "July",
  Aug: "August", Sep: "September", Sept: "September", Oct: "October", Nov: "November", Dec: "December",
};

// Make source text safe and natural for a voice to read.
export function toSpoken(raw: string) {
  let text = raw
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, " and ")
    .replace(/&/g, " and ")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2013|\u2014/g, ", ")
    .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?(?=\s+\d)/g, (_m, mon: string) => MONTHS[mon] ?? mon)
    .replace(/(\b\d{1,2}),?\s+20\d\d\b/g, "$1")
    .replace(/\bCoun\.\s/g, "Councillor ")
    .replace(/\bHwy\.?\s*(\d)/gi, "Highway $1")
    .replace(/\s*\(([A-Z]{2,6})\)/g, "")
    .replace(/\bK\.L\.O\./g, "K L O")
    .replace(/\bKGH\b/g, "K G H")
    .replace(/\bUBCO\b/g, "U B C O")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\b(\d{1,2}):(\d{2})\s*([AP])M\b(?:\s*[PM][SCD]?T)?/g, (_m, h: string, mi: string, ap: string) => {
      const clock = mi === "00" ? String(Number(h)) : `${Number(h)}:${mi}`;
      return `${clock} ${ap === "A" ? "a.m." : "p.m."}`;
    })
    .replace(/[_*#|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  text = text.replace(/\s+([,.;:!?])/g, "$1");
  return text;
}

const ABBREV = /\b(?:(?:[A-Z]\.){2,4}|(?:Mr|Mrs|Ms|Dr|St|No|vs|Inc|Ltd|Corp|Ave|Rd|Mt|Sgt|Cst|Const|Insp|Hon|Gen|Prof|Rev|a\.m|p\.m)\.)/g;

export function splitSentences(text: string) {
  const marked = text.replace(ABBREV, (chunk) => chunk.replace(/\./g, "\u2024"));
  const parts = marked.match(/[^.!?]+(?:[.!?]+["')\]]*|$)/g) ?? [];
  return parts.map((part) => part.replace(/\u2024/g, ".").trim()).filter(Boolean);
}

function endsComplete(sentence: string) {
  return /[.!?]["')\]]*$/.test(sentence);
}

export const JUNK_SENTENCE =
  /\b(read more|click here|sign up|subscribe|newsletter|photo:|photo by|video:|castanet news|follow us|advertisement|learn more|visit our|for more information)\b/i;

// Newsroom puns and weather metaphors for money and housing stories.
const METAPHOR = /\b(cooldown|cool-down|frigid|heating up|red[- ]hot|skyrocket\w*|plummet\w*|rollercoaster|sizzl\w*|chill\w*|frosty|icy reception|thaw\w*|blockbuster)\b/i;

export function sentenceOk(sentence: string) {
  const n = wordsIn(sentence);
  if (n < MIN_SENTENCE_WORDS || n > MAX_SENTENCE_WORDS) return false;
  if (/^["']/.test(sentence)) return false;
  if (JUNK_SENTENCE.test(sentence)) return false;
  if (hasFluff(sentence)) return false;
  if (METAPHOR.test(sentence)) return false;
  if (/\b[A-Z]{5,}\b/.test(sentence.replace(/\b(RCMP|ICBC|HOUSING|CANADA|WHL|COVID)\b/g, ""))) return false;
  return true;
}

const SOURCE_SPOKEN: Record<string, string> = {
  "Castanet Sports": "Castanet",
  "CBC British Columbia": "CBC",
  "CBC News": "CBC",
  "BC Gov News": "the B.C. government",
  "Government of Canada": "the federal government",
};

export function sourceSpoken(source: string) {
  return SOURCE_SPOKEN[source] ?? toSpoken(source);
}

// Outlets whose headlines are written as news statements, so they lead the line.
const HEADLINE_FIRST = /^(CBC|BC Gov|Government of Canada|Bank of Canada|Interior Health)/i;

export function cleanHeadline(title: string) {
  return toSpoken(title)
    .replace(/\s+[|\-]\s+(Castanet|Kelowna Now|InfoNews|CBC News|Capital News).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function asSentence(text: string) {
  const t = text.trim().replace(/[,;:\s]+$/, "");
  return /[.!?]["')\]]*$/.test(t) ? t : `${t}.`;
}

// The sentences of a story that can be read as written. `lede` is the first sentence of
// the summary whether or not it can be read, so the caller knows if the lede was rejected.
export function storySentences(story: Pick<Story, "title" | "summary" | "source">) {
  const headline = cleanHeadline(story.title);
  const rawSummary = (story.summary ?? "").replace(/<[^>]*>/g, " ").trim();
  let sentences = splitSentences(toSpoken(rawSummary));
  // The feed cuts long summaries at a fixed length. A cut-off last sentence is never read.
  const cutOff = /(\.{3}|\u2026)\s*$/.test(rawSummary) || (rawSummary.length >= SUMMARY_CUT - 5 && !endsComplete(rawSummary));
  if (cutOff && sentences.length) sentences = sentences.slice(0, -1);
  sentences = sentences.map(asSentence);
  const ledeOk = sentences.length > 0 && sentenceOk(sentences[0]!);
  const good = sentences.filter((s) => sentenceOk(s));
  const headlineIsOk =
    wordsIn(headline) >= 4 && wordsIn(headline) <= MAX_SENTENCE_WORDS && !/^["']/.test(headline) && !hasFluff(headline);
  return { headline, headlineIsOk, sentences: good, ledeOk };
}

const HAS_DIGIT = { test: (text: string) => /\d/.test(text.replace(/\b20\d\d\b/g, "")) };
const FOLLOW_MAX_WORDS = 26;

export function composeStoryText(story: Pick<Story, "title" | "summary" | "source">): string | null {
  const { headline, headlineIsOk, sentences, ledeOk } = storySentences(story);
  let lead: string | null = null;
  let pool = sentences;
  if (HEADLINE_FIRST.test(story.source) && headlineIsOk) {
    // Lead with the news itself. A headline with no figures yields to a short sentence that has them.
    const figures = sentences.find((s) => /\d/.test(s) && wordsIn(s) <= 20);
    if (!/\d/.test(headline) && figures) {
      lead = figures;
    } else {
      lead = asSentence(headline);
    }
  } else if (ledeOk && sentences[0]) {
    lead = sentences[0];
    // A vague first sentence followed by the same point with the facts in it: read the facts.
    const second = sentences[1];
    if (second && !HAS_DIGIT.test(lead) && HAS_DIGIT.test(second) && tokenOverlap(lead, second) >= 0.15) {
      lead = second;
      pool = sentences.slice(2);
      const place = /\b(kelowna|west kelowna|peachland|lake country|vernon|penticton|summerland|okanagan)\b/i.exec(`${headline} ${story.title}`);
      if (place && !new RegExp(`\\b${place[1]}\\b`, "i").test(lead)) {
        lead = `In ${place[1]!.replace(/\b\w/g, (c) => c.toUpperCase())}, ${lead.replace(/^(The|A|An) /, (m) => m.toLowerCase())}`;
      }
    }
  } else if (headlineIsOk) {
    lead = asSentence(headline);
  } else if (sentences[0]) {
    lead = sentences[0];
  }
  // A vague lede under a headline that carries the figures: lead with the headline.
  if (lead && !HEADLINE_FIRST.test(story.source) && headlineIsOk && !HAS_DIGIT.test(lead) && HAS_DIGIT.test(headline) && wordsIn(headline) <= 20 && lead !== asSentence(headline)) {
    pool = [lead, ...pool.filter((s) => s !== lead)];
    lead = asSentence(headline);
  }
  if (!lead) return null;
  const parts = [lead];
  // One follow-up sentence that carries the detail. Never one that only repeats the lead.
  const startIndex = pool.indexOf(lead);
  const rest = startIndex >= 0 ? pool.slice(startIndex + 1) : pool;
  const follow = rest.find((s) => s !== lead && wordsIn(s) <= FOLLOW_MAX_WORDS && tokenOverlap(s, lead) < 0.45);
  if (follow && wordsIn(parts.join(" ")) + wordsIn(follow) <= 52) parts.push(follow);
  return parts.map(asSentence).join(" ");
}

export function attribute(story: Pick<Story, "source">, text: string, variant: number) {
  const who = sourceSpoken(story.source);
  const forms = [
    () => `${text} That's from ${who}.`,
    () => `From ${who}: ${text}`,
    () => `${text} That's according to ${who}.`,
    () => `${text} That's per ${who}.`,
  ];
  return forms[variant % forms.length]!();
}

// ---------- same story from another outlet ----------

const GENERIC_ANCHORS = new Set(["kelowna", "okanagan", "b.c.", "canada", "castanet", "cbc", "rcmp", "city", "kelowna now"]);

// Names, acronyms and figures that pin a story down. Two outlets running the same story
// share several of them even when the headlines are worded differently.
export function anchors(text: string) {
  const found = new Set<string>();
  for (const m of text.matchAll(/\b[A-Z]{3,}\b/g)) found.add(m[0].toLowerCase());
  for (const m of text.matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)+\b/g)) found.add(m[0].toLowerCase());
  for (const m of text.matchAll(/\$\d[\d,.]*|\b\d{4}\b|\b\d{2,}(?:,\d{3})+\b/g)) found.add(m[0].toLowerCase());
  for (const m of text.matchAll(/\b(?:Cozumel|Peachland|Penticton|Vernon|Summerland|Osoyoos|Merritt)\b/g)) found.add(m[0].toLowerCase());
  for (const g of GENERIC_ANCHORS) found.delete(g);
  return found;
}

export function sameTopic(a: string, b: string) {
  const left = anchors(a);
  const right = anchors(b);
  let shared = 0;
  for (const item of left) if (right.has(item)) shared += 1;
  return shared >= 2;
}

// ---------- editorial filters ----------

const NOT_IMPORTANT =
  /\b(raffle|bake sale|photo contest|50\/50|trivia|recipe|horoscope|lottery|giveaway|contest winner|sweepstakes|toy drive|food drive|santa(?:'s)? workshop|santa claus|tree lighting|cookie|craft fair)\b/i;
const PAST_EVENT = /\b(gathered|took place|was held|were held|attended|enjoyed|celebrated|wrapped up|packed|kicked off)\b/i;
const GRIM_WIDE = /\b(suicide|self-harm|sexual|abuse|knife|stabbing|murder|hit-and-run|sentenced|exploitation)\b/i;
const ELSEWHERE =
  /\b(vancouver|burnaby|surrey|richmond|coquitlam|langley|abbotsford|chilliwack|victoria|nanaimo|cumberland|cranbrook|prince george|kootenay|edmonton|calgary|toronto|ottawa|montreal|winnipeg|halifax|regina|saskatoon|new brunswick|nova scotia|quebec|ontario|alberta|yukon)\b/i;
const OKANAGAN_HOME =
  /\b(kelowna|okanagan|peachland|west kelowna|lake country|vernon|penticton|summerland|osoyoos|oliver|kamloops|interior|coquihalla|connector|big white|silver star|thompson)\b/i;
const PROVINCE_WIDE =
  /\b(b\.?c\.?|british columbia|icbc|bc hydro|bc ferries|provincial|province|bank of canada|minimum wage|canada pension|cpp|carbon tax|employment insurance|canada post|cra|canada revenue|medical services plan|pharmacare|wildfire|avalanche|drought|flood)\b/i;

export function isWorthAiring(story: Story, category: "local" | "events" | "wider", now = Date.now()) {
  const hay = `${story.title} ${story.summary ?? ""}`;
  if (NOT_IMPORTANT.test(hay)) return false;
  if (story.publishedAt != null) {
    const age = now - story.publishedAt;
    if (category === "wider" && age > 36 * 3600_000) return false;
    if (category === "local" && age > 48 * 3600_000) return false;
  }
  if (category === "events" && PAST_EVENT.test(hay)) return false;
  if (category === "wider") {
    if (GRIM_WIDE.test(hay)) return false;
    // Big stories for everybody in B.C. or Canada. A city-only story somewhere else is not.
    if (ELSEWHERE.test(hay) && !OKANAGAN_HOME.test(hay)) {
      // Except a rate or tax decision that applies provincially or nationally.
      if (!/\b(bank of canada|policy rate|icbc|minimum wage|province-wide|provincewide)\b/i.test(hay)) return false;
    }
    if (!PROVINCE_WIDE.test(hay) && !OKANAGAN_HOME.test(hay)) return false;
    if (story.scope === "provincial" && /\b(road|bridge|interchange|lane closure|night work)\b/i.test(hay) && !OKANAGAN_HOME.test(hay)) return false;
  }
  return true;
}

const LOCAL_WEIGHT: [RegExp, number][] = [
  [/\b(evacuat|wildfire|boil[- ]water|power outage|closure|closed|collision|killed|amber alert)\b/i, 5],
  [/\b(icbc|insurance|rate|tax|hydro|minimum wage|budget|bylaw|council|housing|rent|tuition)\b/i, 3],
  [/\b(hospital|interior health|emergency|clinic|school|sd\s*23|wait)\b/i, 3],
  [/\b(pay|wage|jobs?|layoffs?|strike|union|daycare|child care)\b/i, 3],
  [/\b(\$\d[\d,]*|\d+ percent|\d{2,} (?:people|staff|workers|homes|units))\b/i, 2],
];

export function storyScore(story: Story, now = Date.now()) {
  const hay = `${story.title} ${story.summary ?? ""}`;
  let score = 0;
  for (const [re, weight] of LOCAL_WEIGHT) if (re.test(hay)) score += weight;
  if (/kelowna|west kelowna|peachland|lake country/i.test(hay)) score += 2;
  if (story.publishedAt != null) {
    const hours = (now - story.publishedAt) / 3600_000;
    score += hours < 6 ? 3 : hours < 24 ? 2 : hours < 48 ? 1 : 0;
  }
  return score;
}

// ---------- roads ----------

type Segment = { cond: string; text: string; updated: number | null; planned: boolean };

const CORE_ROAD_PLACE =
  /\b(kelowna|west kelowna|peachland|lake country|vernon|penticton|summerland|osoyoos|oliver|winfield|westside|pennask|brenda mine|trepanier|aspen grove|loon lake|connector|merritt|coquihalla|okanagan|highway 97c|highway 5\b|highway 97\b|highway 33|highway 97a|highway 3\b)\b/i;
const WORTH_CONDITION = /\b(dense fog|limited visibility|slippery|snow|icy|ice|closed|closure|avalanche|rockslide|washout|flood|collision|incident|vehicle|wildfire|detour|reduced to single)\b/i;

function tidyRoadText(value: string) {
  return toSpoken(value)
    .replace(/\s*\(\s*\d+(?:\.\d+)?\s*(?:miles?|km)[^)]*\)/gi, "")
    .replace(/\s*\(([^)]+)\)/g, (all, inner: string, offset: number, whole: string) => {
      const rest = whole.replace(all, "").toLowerCase();
      return rest.includes(String(inner).toLowerCase()) ? "" : ` in ${inner}`;
    })
    .replace(/\s+/g, " ")
    .trim();
}

const HWY_SPOKEN: [RegExp, string][] = [
  [/97C/i, "Highway 97C, the Okanagan Connector"],
  [/\bhighway 5A\b/i, "Highway 5A"],
  [/\bhighway 5\b/i, "the Coquihalla, Highway 5"],
  [/97A/i, "Highway 97A"],
  [/97B/i, "Highway 97B"],
  [/\bhighway 97\b/i, "Highway 97"],
  [/\bhighway 33\b/i, "Highway 33"],
  [/\bhighway 3\b/i, "Highway 3"],
];

function roadName(label: string) {
  const text = tidyRoadText(label);
  for (const [re, spoken] of HWY_SPOKEN) if (re.test(text)) return spoken;
  return text;
}

function lowerFirst(value: string) {
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function condKind(text: string) {
  const t = text.toLowerCase();
  if (/closed|closure|avalanche|rockslide|washout|flood|detour/.test(t)) return "closed";
  if (/collision|incident|vehicle/.test(t)) return "incident";
  if (/dense fog|limited visibility/.test(t)) return "fog";
  if (/slippery|snow|icy|ice/.test(t)) return "slippery";
  return "";
}

export type RoadReport = { text: string; stories: Story[]; updated: number | null; kinds: string[]; place: string };

function niceJunction(value: string) {
  return value.replace(/^Junction (Highway \w+)(?: in ([\w ]+))?$/i, (_m, hwy: string, town?: string) =>
    town ? `the ${hwy} junction in ${town}` : `the ${hwy} junction`,
  );
}

type Stretch = { what: string; from: string; to: string };

function parseStretch(text: string): Stretch | null {
  const m = /^(.+?)\s+between\s+(.+?)\s+and\s+(.+)$/i.exec(text);
  if (!m) return null;
  return { what: m[1]!.trim(), from: niceJunction(m[2]!.trim()), to: niceJunction(m[3]!.trim()) };
}

// "A to B" and "B to C" on the same highway with the same condition read as "A to C".
function joinStretches(items: Stretch[]) {
  const out = items.slice();
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < out.length && !merged; i += 1) {
      for (let j = 0; j < out.length && !merged; j += 1) {
        if (i === j) continue;
        if (out[i]!.to.toLowerCase() === out[j]!.from.toLowerCase()) {
          out[i] = { ...out[i]!, to: out[j]!.to };
          out.splice(j, 1);
          merged = true;
        }
      }
    }
  }
  return out;
}

// One highway report, built from that highway's current DriveBC items. Nothing is
// returned for a highway where nothing is worth interrupting the music for.
export function composeRoadReports(roads: Story[], now = Date.now()): RoadReport[] {
  const byRoad = new Map<string, { stories: Story[]; segments: Segment[] }>();
  for (const story of roads) {
    if (!/drivebc/i.test(story.source)) continue;
    const title = tidyRoadText(story.title);
    const summary = tidyRoadText(story.summary ?? "");
    if (!WORTH_CONDITION.test(title)) continue;
    const planned = /\bstarting\b/i.test(summary) && !/^(dense fog|slippery|fog|limited)/i.test(title);
    if (planned) continue;
    if (!CORE_ROAD_PLACE.test(`${title} ${story.place}`)) continue;
    if (/\bfog patches\b/i.test(title)) continue;
    // Conditions are only "right now" for a few hours.
    if (story.publishedAt != null && now - story.publishedAt > 12 * 3600_000) continue;
    const road = roadName(story.place);
    const entry = byRoad.get(road) ?? { stories: [], segments: [] };
    entry.stories.push(story);
    const body = title.replace(/\s+on\s+(?:Highway|the)\s[^,]*$/i, "").replace(/\s+on Highway \w+$/i, "");
    entry.segments.push({ cond: condKind(title), text: body, updated: story.publishedAt, planned: false });
    byRoad.set(road, entry);
  }
  const reports: RoadReport[] = [];
  for (const [road, entry] of byRoad) {
    const order = ["closed", "incident", "fog", "slippery"];
    const groups = order
      .map((kind) => ({ kind, items: entry.segments.filter((s) => s.cond === kind) }))
      .filter((g) => g.items.length);
    if (!groups.length) continue;
    const sentences: string[] = [];
    groups.slice(0, 2).forEach((g, gi) => {
      const parsed = g.items.map((i) => parseStretch(i.text));
      if (parsed.some((p) => !p)) {
        g.items.slice(0, 2).forEach((i, n) => sentences.push(n === 0 && gi === 0 ? `On ${road}, DriveBC has ${lowerFirst(i.text)}.` : `${i.text}.`));
        return;
      }
      const stretches = joinStretches(parsed as Stretch[]).slice(0, 2);
      stretches.forEach((st, n) => {
        const what = lowerFirst(st.what);
        if (gi === 0 && n === 0) sentences.push(`On ${road}, DriveBC has ${what} between ${st.from} and ${st.to}.`);
        else if (n === 0) sentences.push(`${st.what.charAt(0).toUpperCase()}${st.what.slice(1)} between ${st.from} and ${st.to}.`);
        else sentences.push(`More ${what} between ${st.from} and ${st.to}.`);
      });
    });
    const kinds = groups.map((g) => g.kind);
    const advice = kinds.includes("closed")
      ? "Check DriveBC before you go."
      : kinds.includes("fog")
        ? "Slow down and leave extra room."
        : "Give yourself extra room.";
    let text = [...sentences, advice].join(" ");
    while (wordsIn(text) > 52 && sentences.length > 1) {
      sentences.pop();
      text = [...sentences, advice].join(" ");
    }
    const times = entry.segments.map((s) => s.updated ?? 0);
    const updated = Math.max(...times) || null;
    reports.push({ text, stories: entry.stories, updated, kinds, place: road });
  }
  // Closures first, then incidents, then fog or ice. Fresher first within that.
  const rank = (r: RoadReport) => (r.kinds.includes("closed") ? 0 : r.kinds.includes("incident") ? 1 : 2);
  return reports.sort((a, b) => rank(a) - rank(b) || (b.updated ?? 0) - (a.updated ?? 0));
}

// ---------- weather ----------

export type NotableWeather = { place: string; text: string; why: string };

const SNOWY = /snow/i;

export function notableWeather(
  forecasts: (WeatherBrief & { place: string })[],
): NotableWeather[] {
  const out: NotableWeather[] = [];
  const deg = (c: number) => {
    const r = Math.round(c);
    return r < 0 ? `minus ${Math.abs(r)}` : `${r}`;
  };
  for (const f of forecasts) {
    const alert = f.alerts?.[0];
    if (alert) {
      const title = toSpoken(alert.title).toLowerCase().replace(/\bin effect\b.*$/, "").trim();
      out.push({ place: f.place, text: `Environment Canada has a ${title} for ${f.place}.`, why: "alert" });
      continue;
    }
    const resort = /big white|silver star/i.test(f.place);
    if (resort) {
      if (SNOWY.test(f.summary) && f.precipMm >= 0.2) {
        out.push({
          place: f.place,
          text: `It's snowing at ${f.place}, ${deg(f.tempC)} degrees on the hill.`,
          why: "snow",
        });
      }
      continue;
    }
    const swing = Math.abs(f.tomorrowMax - f.todayMax);
    if (SNOWY.test(f.summary) && f.precipMm >= 0.2) {
      out.push({ place: f.place, text: `It's snowing in ${f.place}, ${deg(f.tempC)} degrees right now. Today's high is ${deg(f.todayMax)}.`, why: "snow" });
    } else if (f.windKmh >= 40) {
      out.push({ place: f.place, text: `Wind in ${f.place} is gusting around ${Math.round(f.windKmh)} kilometres an hour right now.`, why: "wind" });
    } else if (f.tempC <= -12 || f.tempC >= 32) {
      out.push({ place: f.place, text: `It's ${deg(f.tempC)} degrees in ${f.place} right now.`, why: "extreme" });
    } else if (SNOWY.test(f.tomorrowSummary) || /heavy|thunder|freezing/i.test(f.tomorrowSummary)) {
      out.push({ place: f.place, text: `Tomorrow's forecast for ${f.place} is ${f.tomorrowSummary}, ${deg(f.tomorrowMin)} to ${deg(f.tomorrowMax)}.`, why: "tomorrow" });
    } else if (swing >= 8) {
      const dir = f.tomorrowMax > f.todayMax ? "warmer" : "colder";
      out.push({ place: f.place, text: `Tomorrow gets ${dir} in ${f.place}. High of ${deg(f.tomorrowMax)}, after ${deg(f.todayMax)} today.`, why: "swing" });
    }
  }
  return out;
}

// ---------- final guard ----------

export function breakProblems(script: string): string[] {
  const problems: string[] = [];
  if (hasFluff(script)) problems.push("banned phrase");
  if (/https?:\/\//i.test(script)) problems.push("url");
  if (/\bsuno\b/i.test(script)) problems.push("credit");
  if (wordsIn(script) > MAX_BREAK_WORDS) problems.push("too long");
  for (const s of splitSentences(script)) if (wordsIn(s) > MAX_SENTENCE_WORDS + 6) problems.push("long sentence");
  if (/\.\.|,,|\s,|\bundefined\b|\bnull\b|\[object/.test(script)) problems.push("malformed");
  return problems;
}
