import type { ContentBrief, ResearchNote, Story } from "@/lib/types";

const STOP = new Set([
  "about",
  "after",
  "again",
  "around",
  "from",
  "have",
  "happening",
  "kelowna",
  "okanagan",
  "please",
  "talk",
  "that",
  "them",
  "there",
  "this",
  "what",
  "whats",
  "with",
  "your",
]);

function tokens(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length > 3 && !STOP.has(word) || /^(?:\d{1,3}[a-z]?|hwy|highway)$/.test(word));
}

function isConditionsQuery(query: string) {
  return /\b(weather|forecast|road|roads|hwy|highway|snow|ice|wind|drive|conditions?|closure|slippery)\b/i.test(
    query,
  );
}

function trimNote(value: string) {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean.length <= 240) return clean;
  const cut = clean.slice(0, 240);
  const space = cut.lastIndexOf(" ");
  return `${(space > 80 ? cut.slice(0, space) : cut).trim()}.`;
}

function matchStories(query: string, stories: Story[]): ResearchNote[] {
  const wanted = tokens(query);
  if (!wanted.length) return [];
  return stories
    .map((story) => {
      const hay = tokens(`${story.title} ${story.summary ?? ""} ${story.place}`);
      const score = wanted.filter((word) => hay.includes(word)).length;
      return { story, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ story }) => ({
      source: story.source,
      text: story.title,
      url: story.url || undefined,
    }));
}

async function wiki(query: string): Promise<ResearchNote | null> {
  const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&utf8=&format=json&srlimit=1`;
  const searchResponse = await fetch(searchUrl, {
    headers: { "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)" },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!searchResponse.ok) return null;
  const search = (await searchResponse.json()) as {
    query?: { search?: { title: string }[] };
  };
  const title = search.query?.search?.[0]?.title;
  if (!title) return null;
  const summaryUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}`;
  const summaryResponse = await fetch(summaryUrl, {
    headers: { "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)" },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!summaryResponse.ok) return null;
  const summary = (await summaryResponse.json()) as {
    type?: string;
    extract?: string;
    content_urls?: { desktop?: { page?: string } };
    title?: string;
  };
  if (summary.type === "disambiguation" || !summary.extract) return null;
  return {
    source: "Wikipedia",
    text: trimNote(summary.extract),
    url: summary.content_urls?.desktop?.page,
  };
}

async function duck(query: string): Promise<ResearchNote | null> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
  const response = await fetch(url, {
    headers: { "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)" },
    signal: AbortSignal.timeout(6000),
    cache: "no-store",
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { AbstractText?: string; AbstractURL?: string; Heading?: string };
  if (!payload.AbstractText || payload.AbstractText.length < 40) return null;
  return {
    source: payload.Heading ? `DuckDuckGo: ${payload.Heading}` : "DuckDuckGo",
    text: trimNote(payload.AbstractText),
    url: payload.AbstractURL || undefined,
  };
}

function weatherNotes(query: string, brief: ContentBrief): ResearchNote[] {
  if (!isConditionsQuery(query) || !brief.weather) return [];
  const weather = brief.weather;
  const notes: ResearchNote[] = [];
  for (const alert of weather.alerts ?? []) {
    notes.push({
      source: "Environment Canada",
      text: `${alert.title}. ${alert.summary ?? ""}`.replace(/\s+/g, " ").trim(),
      url: alert.url,
    });
  }
  notes.push({
    source: "Environment Canada",
    text: `It's ${weather.summary} in Kelowna, ${Math.round(weather.tempC)} degrees, feeling like ${Math.round(weather.feelsC)}.`,
  });
  return notes;
}

export async function researchTopic(query: string, brief: ContentBrief): Promise<ResearchNote[]> {
  const local = matchStories(query, [...brief.roads, ...brief.news, ...brief.events, ...brief.sports, ...brief.wider]);
  const notes = [...local, ...weatherNotes(query, brief)];
  // Conditions questions should stay on local road and weather facts, not a generic encyclopedia summary.
  if (!isConditionsQuery(query)) {
    const [wikiResult, duckResult] = await Promise.allSettled([wiki(query), duck(query)]);
    if (wikiResult.status === "fulfilled" && wikiResult.value) notes.push(wikiResult.value);
    if (duckResult.status === "fulfilled" && duckResult.value) notes.push(duckResult.value);
  }
  const seen = new Set<string>();
  return notes.filter((note) => {
    const key = note.text.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 3);
}
