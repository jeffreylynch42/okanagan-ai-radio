import { AIRED_TTL_MS, isFresh, isFreshStory, storyFingerprint, storyId, type AiredItem, type AiredMark } from "@/lib/aired";
import {
  attribute,
  breakProblems,
  composeRoadReports,
  composeStoryText,
  isWorthAiring,
  notableWeather,
  sameTopic,
  storyScore,
} from "@/lib/desk";
import { STAT_AIR_TTL_MS, rankStatFacts, statAiredId, statFingerprint } from "@/lib/stats";
import { spokenClock } from "@/lib/time";
import type { ContentBrief, StatFact, Story, WeatherBrief } from "@/lib/types";
import { hasFluff, hostCreditPhrases, ON_AIR_NAME, spoken } from "@/lib/script";

export const UPDATE_CATEGORIES = ["local", "weather", "roads", "wider", "stats", "events"] as const;
export type UpdateCategory = (typeof UPDATE_CATEGORIES)[number] | "backsell";

export type Forecast = WeatherBrief & { place: string };

export type UpdatePick = {
  category: UpdateCategory;
  title: string;
  script: string;
  stories: Story[];
  aired: AiredMark[];
};

type Candidate = {
  title: string;
  body: string;
  stories: Story[];
  aired: AiredMark[];
};

export function nextCategory(last: string | null): UpdateCategory {
  const i = UPDATE_CATEGORIES.indexOf(last as (typeof UPDATE_CATEGORIES)[number]);
  return UPDATE_CATEGORIES[(i + 1) % UPDATE_CATEGORIES.length]!;
}

export function weatherId(place: string, now = new Date()) {
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `weather:${place.toLowerCase()}:${day}`;
}

export function weatherFingerprint(place: string, weather: WeatherBrief) {
  const alert = (weather.alerts ?? []).map((item) => item.title).join(" ");
  const bucket = Math.round(weather.tempC / 2) * 2;
  return `${place.toLowerCase()} ${weather.summary} ${bucket} ${alert}`.replace(/\s+/g, " ").trim();
}

type Frame = {
  hostName: string;
  mentionHost?: boolean;
  clock: string;
  lastSongTitle: string | null;
  phraseIndex: number;
};

// Four ways to wrap a story, so breaks do not all open the same way. The station name
// and Luke's name are said in the open, the close, or after a back-announce.
function frameBreak(body: string, frame: Frame) {
  const where = `${frame.clock} in Kelowna.`;
  const named = frame.mentionHost;
  const credit = hostCreditPhrases(frame.hostName);
  const creditAt = credit[frame.phraseIndex % credit.length]!;
  const song = frame.lastSongTitle ? spoken(frame.lastSongTitle) : "";
  let style = frame.phraseIndex % 4;
  if (style === 2 && !song) style = 0;
  switch (style) {
    case 1:
      return named ? `${body} ${where} This is ${frame.hostName} on ${ON_AIR_NAME}.` : `${body} ${where} ${ON_AIR_NAME}.`;
    case 2:
      return named
        ? `That was ${song}. ${frame.hostName} here on ${ON_AIR_NAME}. ${body}`
        : `That was ${song}, on ${ON_AIR_NAME}. ${body}`;
    case 3:
      return named ? `${body} ${frame.hostName}, ${ON_AIR_NAME}.` : `${body} ${ON_AIR_NAME}.`;
    default:
      return named ? `${creditAt} ${body}` : `${[ON_AIR_NAME + ".", where][(frame.phraseIndex >> 2) % 2]} ${body}`;
  }
}

function storyMark(story: Story): AiredMark {
  return {
    id: storyId(story),
    fingerprint: storyFingerprint(story),
    title: story.title,
    summary: story.summary,
    source: story.source,
  };
}

function freshStat(fact: StatFact, aired: AiredItem[], now: number) {
  const id = statAiredId(fact);
  const previous = aired.find((item) => item.id === id || item.id.startsWith(`stat:${fact.id}:`));
  if (!previous) return true;
  if (now - previous.airedAt >= STAT_AIR_TTL_MS) return true;
  return previous.fingerprint !== statFingerprint(fact);
}

function freshStory(story: Story, aired: AiredItem[], now: number) {
  if (!story.title.trim()) return false;
  if (!isFreshStory(aired, story, now)) return false;
  // The same story from another outlet, worded differently, is not new.
  const text = `${story.title} ${story.summary ?? ""}`;
  const road = /drivebc/i.test(story.source);
  if (!road) {
    for (const item of aired) {
      if (!item.title || now - item.airedAt >= AIRED_TTL_MS) continue;
      if (sameTopic(text, `${item.title} ${item.summary ?? ""}`)) return false;
    }
  }
  return true;
}

export function pickUpdate(input: {
  brief: ContentBrief;
  aired: AiredItem[];
  lastCategory: string | null;
  lastSongTitle: string | null;
  phraseIndex: number;
  now: Date;
  timeZone: string;
  hostName: string;
  mentionHost?: boolean;
}): UpdatePick {
  const now = input.now.getTime();
  const start = nextCategory(input.lastCategory);
  const startIndex = UPDATE_CATEGORIES.indexOf(start as (typeof UPDATE_CATEGORIES)[number]);
  const order = UPDATE_CATEGORIES.map((_, step) => UPDATE_CATEGORIES[(startIndex + step) % UPDATE_CATEGORIES.length]!);
  const clock = spokenClock(input.now, input.timeZone);
  const frame: Frame = {
    hostName: input.hostName,
    mentionHost: input.mentionHost,
    clock,
    lastSongTitle: input.lastSongTitle,
    phraseIndex: input.phraseIndex,
  };

  const tryCategory = (category: (typeof UPDATE_CATEGORIES)[number]) => {
    const variant = input.phraseIndex + UPDATE_CATEGORIES.indexOf(category);
    for (const candidate of candidatesFor(category, input.brief, input.aired, now, variant)) {
      const script = frameBreak(candidate.body, frame).replace(/\s+/g, " ").trim();
      if (breakProblems(script).length) continue;
      return {
        category,
        title: candidate.title,
        script,
        stories: candidate.stories,
        aired: candidate.aired,
      } satisfies UpdatePick;
    }
    return null;
  };

  for (const category of order) {
    if (category === input.lastCategory) continue;
    const picked = tryCategory(category);
    if (picked) return picked;
  }
  if (input.lastCategory && UPDATE_CATEGORIES.includes(input.lastCategory as (typeof UPDATE_CATEGORIES)[number])) {
    const again = tryCategory(input.lastCategory as (typeof UPDATE_CATEGORIES)[number]);
    if (again) return again;
  }

  // Sources failed or nothing is worth saying. Short station ID, no padding.
  const named = input.mentionHost;
  const song = input.lastSongTitle ? `That was ${spoken(input.lastSongTitle)}. ` : "";
  const id = named
    ? `${song}${input.hostName} here on ${ON_AIR_NAME}. ${clock} in Kelowna.`
    : `${song}${clock} in Kelowna. ${ON_AIR_NAME}.`;
  return {
    category: "backsell",
    title: ON_AIR_NAME,
    script: id.replace(/\s+/g, " ").trim(),
    stories: [],
    aired: [],
  };
}

function* candidatesFor(
  category: (typeof UPDATE_CATEGORIES)[number],
  brief: ContentBrief,
  aired: AiredItem[],
  now: number,
  variant: number,
): Generator<Candidate> {
  if (category === "roads") {
    for (const report of composeRoadReports(brief.roads, now)) {
      if (!report.stories.some((story) => freshStory(story, aired, now))) continue;
      yield {
        title: `${report.place} conditions`,
        body: report.text,
        stories: report.stories,
        aired: report.stories.map(storyMark),
      };
    }
    return;
  }
  if (category === "weather") {
    const forecasts = brief.forecasts ?? [];
    const notable = notableWeather(forecasts);
    for (const item of notable) {
      const forecast = forecasts.find((f) => f.place === item.place)!;
      const id = weatherId(item.place, new Date(now));
      const fingerprint = `${weatherFingerprint(item.place, forecast)} ${item.why}`;
      if (!isFresh(aired, id, fingerprint, now)) continue;
      const alert = forecast.alerts?.[0];
      const alertStory: Story[] = alert
        ? [{ title: alert.title, url: alert.url, source: "Environment Canada", place: item.place, publishedAt: now, summary: alert.summary, scope: "local" }]
        : [];
      if (alertStory[0] && !freshStory(alertStory[0], aired, now)) continue;
      yield {
        title: `${item.place} weather`,
        body: item.text,
        stories: alertStory,
        aired: [...alertStory.map(storyMark), { id, fingerprint }],
      };
    }
    return;
  }
  if (category === "stats") {
    for (const item of rankStatFacts(brief.stats ?? [], now)) {
      if (!freshStat(item, aired, now)) continue;
      if (hasFluff(item.body) || breakProblems(item.body).length) continue;
      yield {
        title: item.title,
        body: item.body,
        stories: item.stories,
        aired: [{ id: statAiredId(item), fingerprint: statFingerprint(item), title: item.title, summary: item.body, source: item.source }],
      };
    }
    return;
  }
  const pool =
    category === "local"
      ? brief.news
      : category === "events"
        ? [...brief.events, ...brief.sports]
        : brief.wider;
  const kind = category === "local" ? "local" : category === "events" ? "events" : "wider";
  const ranked = pool
    .filter((story) => isWorthAiring(story, kind, now))
    .map((story) => ({ story, score: storyScore(story, now) }))
    .sort((a, b) => b.score - a.score)
    .map((row) => row.story);
  for (const story of ranked) {
    if (!freshStory(story, aired, now)) continue;
    const text = composeStoryText(story);
    if (!text || hasFluff(text)) continue;
    yield {
      title: story.title,
      body: attribute(story, text, variant),
      stories: [story],
      aired: [storyMark(story)],
    };
  }
}
