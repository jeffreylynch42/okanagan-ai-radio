// Call-in topic segments (Jeff, Dec 15 8:44 PM): a real, freshly sourced story with a funny or
// quirky premise (a bear raiding a bakery, a weird bylaw dispute, a goose holding up traffic).
// The regular news desk keeps only "impact" stories, so these come from the same local feeds plus
// a few more B.C. and Canadian feeds, read without that filter. Nothing here is invented: the
// story text is the outlet's own headline and summary.
import { parseFeedXml } from "@/lib/rss";
import { cleanHeadline, composeStoryText, sourceSpoken, storySentences } from "@/lib/desk";
import { storyDetailSentences } from "@/lib/news-detail";
import { isSkippedStory } from "@/lib/impact";
import { storyFingerprint, storyId, tokenOverlap } from "@/lib/aired";
import type { Story } from "@/lib/types";

type QuirkyFeed = { url: string; source: string; scope: "local" | "provincial" | "national" };

export const QUIRKY_FEEDS: QuirkyFeed[] = [
  { url: "https://www.castanet.net/rss/page-1.xml", source: "Castanet", scope: "local" },
  { url: "https://www.castanet.net/rss/page-101.xml", source: "Castanet", scope: "local" },
  { url: "https://www.castanet.net/rss/page-86.xml", source: "Castanet", scope: "local" },
  { url: "https://www.castanet.net/rss/page-2.xml", source: "Castanet", scope: "local" },
  { url: "https://www.castanet.net/rss/page-21.xml", source: "Castanet", scope: "local" },
  { url: "https://www.kelownacapnews.com/feed/", source: "Kelowna Capital News", scope: "local" },
  { url: "https://globalnews.ca/okanagan/feed/", source: "Global News", scope: "local" },
  { url: "https://www.vernonmorningstar.com/feed/", source: "Vernon Morning Star", scope: "local" },
  { url: "https://www.pentictonwesternnews.com/feed/", source: "Penticton Western News", scope: "local" },
  { url: "https://globalnews.ca/bc/feed/", source: "Global News", scope: "provincial" },
  { url: "https://rss.cbc.ca/lineup/canada-britishcolumbia.xml", source: "CBC News", scope: "provincial" },
  { url: "https://globalnews.ca/feed/", source: "Global News", scope: "national" },
  { url: "https://rss.cbc.ca/lineup/canada.xml", source: "CBC News", scope: "national" },
];

const MAX_AGE_MS = 5 * 24 * 3600_000;
const CACHE_MS = 20 * 60_000;

// Something inherently funny or quirky in the premise.
const QUIRKY_RE =
  /\b(bears?|cubs?|goose|geese|deer|moose|turkeys?|raccoons?|coyotes?|cougars?|beavers?|porcupines?|skunks?|owls?|eagles?|seals?|otters?|chickens?|hens?|roosters?|goats?|llamas?|alpacas?|pigs?|cows?|donkeys?|cats?|dogs?|pets?|squirrels?|marmots?|critters?|wildlife visitor|costume|costumes|halloween|santa suits?|ugly sweater|world record|guinness|quirky|bizarre|unusual|weird|strange|odd|hilarious|prank|mix-?up|mistaken|lookalike|doughnut|donut|poutine|gnome|snowman|pumpkin|unicorn|giant|oversized|3d[- ]print\w*|leg brace|jack skellington|wonky|cheeky|silly|funny)\b/i;

// Worthy or feel-good stories are not the odd, ridiculous premise Jeff wants ("Make it more
// exciting and a bit edgy", Dec 15 9 PM). Charity, fundraising and inspirational stories are skipped.
const WORTHY_RE =
  /\b(charit\w*|fundrais\w*|raise[sd]? (money|funds|awareness)|raising (money|funds|awareness)|donat\w*|food bank|hospice|cancer|foundation|good cause|heartwarming|inspir\w*|heroes|hero|volunteers?|giving back)\b/i;

// Odd or ridiculous premises get a boost: animals causing chaos, weird disputes, bizarre records.
const EDGY_RE =
  /\b(chaos|chaotic|rampage|ransack\w*|broke into|breaks? into|loose|on the loose|escaped|stuck|dispute|feud|feuding|neighbou?rs?|bylaw|banned|bizarre|ridiculous|absurd|outrage\w*|fight|row over|sparks?|complain\w*|standoff|wild|mayhem|havoc|destroys?|trashe[sd]|wreak\w*)\b/i;

// Never a funny premise: harm, crime, tragedy, politics, money trouble.
const NOT_FUNNY_RE =
  /\b(kill(?:s|ed|ing)?|dead|death|deaths|died|dies|fatal\w*|murder\w*|homicide|shoot(?:s|ing)?|shot|stabb\w*|assault\w*|attack(?:s|ed)?|mauled|injur\w*|hospitali[sz]ed|crash\w*|collision|missing|victim|sexual\w*|abuse|overdose|suicide|body|charged|court|sentenced|trial|lawsuit|arrest\w*|theft|stolen|stole|scam\w*|fraud|fire|wildfire|flood\w*|evacuat\w*|outbreak|obituar\w*|election|premier|minister|mla|\bmp\b|parliament|council votes|mayor|trump|carney|poilievre|tariffs?|politic\w*|protest\w*|strike|layoffs?|laid off|bankrupt\w*|tax(?:es)?|budget)\b/i;

const OKANAGAN_RE =
  /kelowna|west kelowna|westbank|peachland|lake country|okanagan|vernon|penticton|summerland|osoyoos|oliver|rutland|big white|silver\s*star|winfield|naramata|armstrong|enderby|salmon arm/i;
const BC_RE = /\bb\.?c\.?\b|british columbia|vancouver|victoria|kamloops|cranbrook|nanaimo|kelowna|okanagan/i;
const CANADA_RE =
  /canada|canadian|ontario|alberta|quebec|manitoba|saskatchewan|nova scotia|new brunswick|newfoundland|p\.e\.i\.|yukon|nunavut|northwest territories|toronto|calgary|edmonton|winnipeg|ottawa|halifax|yellowknife/i;

export type QuirkyStory = Story & { region: "okanagan" | "bc" | "canada"; quirkScore: number };

export function classifyRegion(story: Pick<Story, "title" | "summary" | "scope">): QuirkyStory["region"] | null {
  const hay = story.title + " " + (story.summary ?? "");
  if (OKANAGAN_RE.test(hay)) return "okanagan";
  if (story.scope === "local" || story.scope === "provincial" || BC_RE.test(hay)) return "bc";
  if (CANADA_RE.test(hay)) return "canada";
  return null;
}

// A quirky score above zero means the premise looks funny; zero or less means skip it.
export function quirkScore(story: Pick<Story, "title" | "summary">): number {
  const title = cleanHeadline(story.title);
  const hay = title + " " + (story.summary ?? "");
  if (NOT_FUNNY_RE.test(hay) || WORTHY_RE.test(hay) || isSkippedStory(story.title, story.summary ?? "")) return 0;
  let score = 0;
  const titleHits = title.match(new RegExp(QUIRKY_RE.source, "gi"))?.length ?? 0;
  const bodyHits = (story.summary ?? "").match(new RegExp(QUIRKY_RE.source, "gi"))?.length ?? 0;
  score += titleHits * 2 + Math.min(bodyHits, 3);
  if (score > 0 && EDGY_RE.test(hay)) score += 3;
  return score;
}

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)",
      Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, */*",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(response.status + " for " + url);
  return response.text();
}

let cache: { at: number; stories: QuirkyStory[] } | null = null;

export async function fetchQuirkyStories(now = Date.now()): Promise<QuirkyStory[]> {
  if (cache && now - cache.at < CACHE_MS) return cache.stories;
  const results = await Promise.allSettled(QUIRKY_FEEDS.map((feed) => fetchText(feed.url).then((xml) => ({ feed, items: parseFeedXml(xml) }))));
  const out: QuirkyStory[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    if (result.status !== "fulfilled") continue;
    const { feed, items } = result.value;
    for (const item of items) {
      if (!item.title.trim()) continue;
      if (item.publishedAt != null && now - item.publishedAt > MAX_AGE_MS) continue;
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (seen.has(key)) continue;
      seen.add(key);
      const story: Story = {
        title: item.title,
        url: item.url,
        source: feed.source,
        place: "",
        publishedAt: item.publishedAt,
        summary: item.summary,
        scope: feed.scope,
      };
      const region = classifyRegion(story);
      if (!region) continue;
      const score = quirkScore(story);
      if (score <= 0) continue;
      out.push({ ...story, region, quirkScore: score });
    }
  }
  const rank = { okanagan: 0, bc: 1, canada: 2 } as const;
  out.sort((a, b) => rank[a.region] - rank[b.region] || b.quirkScore - a.quirkScore || (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
  cache = { at: now, stories: out };
  return out;
}

export type UsedStory = { id: string; fingerprint: string; title: string; at: number };

export function storyUsed(story: Story, used: UsedStory[]): boolean {
  const id = storyId(story);
  const fp = storyFingerprint(story);
  return used.some(
    (u) => u.id === id || u.fingerprint === fp || tokenOverlap(story.title, u.title) >= 0.6,
  );
}

export function usedMark(story: Story, at: number): UsedStory {
  return { id: storyId(story), fingerprint: storyFingerprint(story), title: story.title, at };
}

const PLACE_RE =
  /\b(West Kelowna|Lake Country|Kelowna|Peachland|Vernon|Penticton|Summerland|Osoyoos|Oliver|Rutland|Armstrong|Salmon Arm|Cranbrook|Kamloops|Vancouver|Victoria|Nanaimo|Ottawa|Toronto|Calgary|Edmonton|Winnipeg|Halifax|Yellowknife|Whitehorse|Iqaluit|Charlottetown|Fredericton|Moncton|Saskatoon|Regina|Quebec City|Montreal|Hamilton|London|Windsor|St\. John's)\b/;

function placeOf(story: Story): string | null {
  const m = PLACE_RE.exec(story.title + " " + (story.summary ?? ""));
  return m ? m[1]! : null;
}

export type TopicParts = {
  // The story as the host reads it: the facts, where it is from, and the outlet.
  read: string;
  // Source sentences the read did not say, for the reactions.
  extra: string[];
  source: string;
  headline: string;
};

// Builds the read from the outlet's own words. Null when the story can't be read cleanly.
export function topicParts(story: Story): TopicParts | null {
  const text = composeStoryText(story);
  if (!text) return null;
  let body = text.replace(/\s+/g, " ").trim();
  const place = placeOf(story);
  if (place && !new RegExp("\\b" + place.replace(/[.']/g, "\\$&") + "\\b", "i").test(body)) {
    body = "In " + place + ", " + body.replace(/^(The|A|An)\b/, (m) => m.toLowerCase());
  }
  const outlet = sourceSpoken(story.source);
  const read = body + " That's according to " + outlet + ".";
  if (read.split(/\s+/).length > 80) return null;
  const { sentences } = storySentences(story);
  const extra = storyDetailSentences(story, read).filter((s) => !body.includes(s));
  const pool = [...extra];
  for (const s of sentences) {
    if (pool.length >= 3) break;
    if (read.includes(s) || pool.includes(s)) continue;
    pool.push(s);
  }
  return { read, extra: pool.slice(0, 3), source: [story.title, story.summary ?? "", read].join(" "), headline: cleanHeadline(story.title) };
}
