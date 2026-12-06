import { isFresh, isFreshStory, storyFingerprint, storyId, type AiredItem, type AiredMark } from "@/lib/aired";
import { spokenClock } from "@/lib/time";
import type { ContentBrief, Story, WeatherBrief } from "@/lib/types";
import { firstSentence, hasFluff, hostCreditPhrases, ON_AIR_NAME, spoken, spokenConditions, stationLockIn, tempPhrase } from "@/lib/script";

export const UPDATE_CATEGORIES = ["roads", "weather", "local", "events", "wider"] as const;
export type UpdateCategory = (typeof UPDATE_CATEGORIES)[number] | "backsell";

export type Forecast = WeatherBrief & { place: string };

export type UpdatePick = {
  category: UpdateCategory;
  title: string;
  script: string;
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

function opener(phraseIndex: number, now: Date, timeZone: string, hostName: string, mentionHost?: boolean) {
  const clock = spokenClock(now, timeZone);
  const named = [
    ...hostCreditPhrases(hostName),
    `${hostName} here on ${ON_AIR_NAME}. ${clock} in Kelowna.`,
  ];
  const plain = [
    `${ON_AIR_NAME}.`,
    `${clock} in Kelowna. ${ON_AIR_NAME}.`,
    `You're with ${ON_AIR_NAME}.`,
    `A quick one from ${ON_AIR_NAME}.`,
    `${clock}. ${ON_AIR_NAME}.`,
    stationLockIn(),
  ];
  const options = mentionHost ? named : plain;
  return options[phraseIndex % options.length]!;
}

function factFromStory(story: Story) {
  const title = firstSentence(spoken(story.title));
  const detail = story.summary ? firstSentence(spoken(story.summary)) : "";
  const same = detail && detail.toLowerCase().startsWith(title.toLowerCase().slice(0, 18));
  const body = !detail || same ? title : `${title} ${detail}`;
  if (/drivebc/i.test(story.source)) return /drivebc/i.test(body) ? body : `${body} That's from DriveBC.`;
  if (/environment canada/i.test(story.source)) return body;
  return `${body} That's from ${spoken(story.source)}.`;
}

function weatherLine(place: string, weather: WeatherBrief) {
  const alert = weather.alerts?.[0];
  if (alert) {
    return `Environment Canada has an alert for ${place}: ${spoken(alert.title)}.`;
  }
  const feel = Math.round(weather.feelsC) !== Math.round(weather.tempC)
    ? `, feeling like ${tempPhrase(weather.feelsC)}`
    : "";
  return `In ${place} it's ${spokenConditions(weather.summary)}, ${tempPhrase(weather.tempC)}${feel}.`;
}

function usableStory(story: Story, aired: AiredItem[], now: number) {
  if (!story.title.trim()) return false;
  if (hasFluff(`${story.title} ${story.summary ?? ""}`)) return false;
  return isFreshStory(aired, story, now);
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
  const hello = opener(input.phraseIndex, input.now, input.timeZone, input.hostName, input.mentionHost);

  const tryCategory = (category: (typeof UPDATE_CATEGORIES)[number]) => {
    const picked = pickInCategory(category, input.brief, input.aired, now);
    if (!picked) return null;
    const script = `${hello} ${picked.line}`.replace(/\s+/g, " ").trim();
    if (hasFluff(script)) return null;
    return {
      category,
      title: picked.title,
      script,
      stories: picked.stories,
      aired: picked.aired,
    } satisfies UpdatePick;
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

  const clock = spokenClock(input.now, input.timeZone);
  const back = input.lastSongTitle
    ? `${hello} That was ${spoken(input.lastSongTitle)}. ${clock} in Kelowna.`
    : `${hello} ${clock} in Kelowna.`;
  return {
    category: "backsell",
    title: ON_AIR_NAME,
    script: back.replace(/\s+/g, " ").trim(),
    stories: [],
    aired: [],
  };
}

function pickInCategory(category: (typeof UPDATE_CATEGORIES)[number], brief: ContentBrief, aired: AiredItem[], now: number) {
  if (category === "roads") return firstStory(brief.roads, aired, now, "Road update");
  if (category === "local") return firstStory(brief.news, aired, now, "Okanagan headlines");
  if (category === "events") {
    return firstStory([...brief.sports, ...brief.events], aired, now, "Around the valley");
  }
  if (category === "wider") return firstStory(brief.wider, aired, now, "Across B.C.");
  if (category === "weather") return firstWeather(brief, aired, now);
  return null;
}

function firstStory(stories: Story[], aired: AiredItem[], now: number, fallbackTitle: string) {
  const story = stories.find((item) => usableStory(item, aired, now));
  if (!story) return null;
  return {
    title: story.title || fallbackTitle,
    line: factFromStory(story),
    stories: [story],
    aired: [storyMark(story)],
  };
}

function firstWeather(brief: ContentBrief, aired: AiredItem[], now: number) {
  const forecasts = brief.forecasts ?? [];
  for (const forecast of forecasts) {
    const alerts = (forecast.alerts ?? []).map((alert) => ({
      title: alert.title,
      url: alert.url,
      source: "Environment Canada",
      place: forecast.place,
      publishedAt: now,
      summary: alert.summary,
    })) satisfies Story[];
    for (const alert of alerts) {
      if (!usableStory(alert, aired, now)) continue;
      return {
        title: `${forecast.place} weather`,
        line: weatherLine(forecast.place, forecast),
        stories: [alert],
        aired: [
          storyMark(alert),
          { id: weatherId(forecast.place, new Date(now)), fingerprint: weatherFingerprint(forecast.place, forecast) },
        ],
      };
    }
    const id = weatherId(forecast.place, new Date(now));
    const fingerprint = weatherFingerprint(forecast.place, forecast);
    if (!isFresh(aired, id, fingerprint, now)) continue;
    return {
      title: `${forecast.place} weather`,
      line: weatherLine(forecast.place, forecast),
      stories: [],
      aired: [{ id, fingerprint }],
    };
  }
  return null;
}
