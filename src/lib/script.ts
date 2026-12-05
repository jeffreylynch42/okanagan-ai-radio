import type { ContentBrief, ResearchNote } from "@/lib/types";
import { clockLabel, daypart, season, spokenClock, zonedParts } from "@/lib/time";

export type BanterTheme = "season" | "weather" | "sports" | "community" | "everyday" | "history";

export type ScriptContext = {
  stationName: string;
  hostName: string;
  city: string;
  region: string;
  now: Date;
  timeZone: string;
  brief: ContentBrief;
  request?: {
    name: string;
    text: string;
    notes: ResearchNote[];
  };
  banterTheme?: BanterTheme;
  lastBanterTheme?: BanterTheme | null;
};

export type SongIntro = {
  title: string;
  artist: string;
  credit: string;
  description: string;
};

export function tempPhrase(celsius: number) {
  const rounded = Math.round(celsius);
  if (rounded === 0) return "zero degrees";
  if (rounded < 0) return `minus ${Math.abs(rounded)} degrees`;
  return `${rounded} degrees`;
}

export function spoken(value: string) {
  return value
    .replace(/https?:\/\/\S+/g, "")
    .replace(/&/g, " and ")
    .replace(/[_*#]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const ON_AIR_NAME = "Okanagan Radio";

// Phrases that sound like generated filler. Templates avoid them; LLM rewrites that add them are dropped.
export const FLUFF_RE =
  /\b(folks|let'?s dive(?: in)?|in today'?s fast-paced world|it'?s important to note|stay tuned(?: for more)?|whether you'?re\b|as we all know|in this day and age|without further ado|let that sink|wrapping up|that'?s all for now|exciting news|we'?re thrilled|don'?t forget to|in conclusion|as an ai|at the end of the day|it goes without saying|needless to say|in a world where|deep dive|here'?s what you need to know|let'?s take a look|in today'?s episode|journey together|unlock your|so anyway)\b/i;

export function hasFluff(text: string) {
  return FLUFF_RE.test(text);
}


function sentence(value: string) {
  const text = spoken(value);
  if (!text) return "";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

function firstSentence(value: string) {
  const text = spoken(value);
  if (!text) return "";
  const match = text.match(/.*?[.!?](?=\s|$)/);
  return sentence(match?.[0] ?? text);
}

// Who made a song is never said on air. Drop any sentence of a description that does.
const CREDIT_WORDS = /\b(suno|made (?:by|with|using)|created (?:by|with|using)|written by|produced by|performed by|generated|original song|jeff lynch|ai[- ]made|ai[- ]generated)\b/i;

export function cleanDescription(description: string) {
  const sentences = description.replace(/\s+/g, " ").trim().match(/[^.!?]+[.!?]*/g) ?? [];
  return sentences
    .map((part) => part.trim())
    .filter((part) => part && !CREDIT_WORDS.test(part))
    .join(" ");
}

export function writeLibraryIntro(track: Pick<SongIntro, "title" | "description">) {
  const title = spoken(track.title);
  const hook = firstSentence(cleanDescription(track.description));
  if (hook) return `Up next on ${ON_AIR_NAME}: ${title}. ${hook}`;
  return `Up next on ${ON_AIR_NAME}: ${title}.`;
}

export function writeFallbackIntro(track: { title: string; artist: string }) {
  return `The library is empty, so here's a royalty-free track instead. This is ${spoken(track.title)} by ${spoken(track.artist)}.`;
}

export function writeIdScript(ctx: ScriptContext) {
  const time = spokenClock(ctx.now, ctx.timeZone);
  const weather = ctx.brief.weather;
  const tease = weather
    ? ` Right now in ${ctx.city} it's ${weather.summary} and ${tempPhrase(weather.tempC)}.`
    : ` You're in ${ctx.city}.`;
  return `${ON_AIR_NAME}. ${time}.${tease} I'm ${ctx.hostName}.`;
}

export function writeWeatherScript(ctx: ScriptContext) {
  const weather = ctx.brief.weather;
  if (!weather) {
    return `${ON_AIR_NAME} in ${ctx.city}. I don't have a weather reading, so I won't guess.`;
  }
  const alerts = weather.alerts ?? [];
  const alertLine = alerts.length
    ? ` Environment Canada alert for the Central Okanagan: ${spoken(alerts[0]!.title)}. ${firstSentence(alerts[0]!.summary)}`
    : "";
  const wind = weather.windKmh >= 30 ? ` Winds around ${Math.round(weather.windKmh)} kilometres an hour.` : "";
  return `${ON_AIR_NAME}. It's ${weather.summary} in ${ctx.city}, ${tempPhrase(weather.tempC)}, feeling like ${tempPhrase(weather.feelsC)}. Today's high is ${tempPhrase(weather.todayMax)}, with a ${Math.round(weather.precipProb)} percent chance of precipitation. Sunset is ${clockLabel(weather.sunset)}. Tomorrow, ${weather.tomorrowSummary}, ${tempPhrase(weather.tomorrowMin)} to ${tempPhrase(weather.tomorrowMax)}.${wind}${alertLine}`;
}

export function writeNewsScript(ctx: ScriptContext) {
  const stories = ctx.brief.news.slice(0, 3);
  if (!stories.length) {
    return `${ON_AIR_NAME} in ${ctx.city}. No new local or B.C. stories this hour.`;
  }
  const lines = stories.map((story) => {
    const title = sentence(story.title);
    const detail = story.summary ? firstSentence(story.summary) : "";
    const fact =
      detail && !detail.toLowerCase().startsWith(story.title.toLowerCase().slice(0, 18).toLowerCase())
        ? `${title} ${detail}`
        : title;
    return `${fact} That's from ${spoken(story.source)}.`;
  });
  const lead = ctx.brief.newsStale ? "A couple of stories still standing. " : "";
  return `${lead}${lines.join(" ")}`;
}

export function writeEventsScript(ctx: ScriptContext) {
  const events = ctx.brief.events.slice(0, 3);
  if (!events.length) {
    return `${ON_AIR_NAME}. I don't have a community listing for ${ctx.region} this hour, and I won't invent one.`;
  }
  const lines = events
    .map((event) => {
      const detail = event.summary ? firstSentence(event.summary) : "";
      return `${spoken(event.title)}. ${detail} That's from ${spoken(event.source)}.`.replace(/\s+/g, " ").trim();
    })
    .join(" ");
  return `Around ${ctx.region}. ${lines}`;
}

export function nextBanterTheme(
  now: Date,
  timeZone: string,
  brief: ContentBrief,
  last?: BanterTheme | null,
): BanterTheme {
  const available: BanterTheme[] = ["season", "everyday", "history"];
  if (brief.weather) available.push("weather");
  if (brief.sports.length) available.push("sports");
  if (brief.events.length) available.push("community");
  const choices = available.filter((theme) => theme !== last);
  const pool = choices.length ? choices : available;
  const zone = zonedParts(now, timeZone);
  return pool[(zone.day + zone.hour) % pool.length]!;
}

function seasonalLine(ctx: ScriptContext, month: string) {
  const kind = season(month);
  if (kind === "winter") {
    if (month === "December") {
      return "It's December in Kelowna: the days are short, holiday plans are in the air, and ski season is on at Big White and Silver Star.";
    }
    return "It's winter in the valley. The days stay short, and Big White and Silver Star are in season.";
  }
  if (kind === "spring") return "Spring is working its way through the valley, and the light is coming back.";
  if (kind === "summer") return "It's summer in the Okanagan, and people are making the most of the long evenings.";
  return "The light on the hills changes fast this time of year, and the valley is sliding into fall.";
}

export function writeBanterScript(ctx: ScriptContext) {
  const zone = zonedParts(ctx.now, ctx.timeZone);
  const theme = ctx.banterTheme ?? nextBanterTheme(ctx.now, ctx.timeZone, ctx.brief, ctx.lastBanterTheme);
  const weather = ctx.brief.weather;
  if (theme === "sports") {
    const story = ctx.brief.sports[0];
    if (story) {
      return `${ON_AIR_NAME}. ${sentence(story.title)} That's from ${spoken(story.source)}.`;
    }
  }
  if (theme === "community") {
    const event = ctx.brief.events[0];
    if (event) {
      return `${ON_AIR_NAME}. ${sentence(event.title)} That's from ${spoken(event.source)}.`;
    }
  }
  if (theme === "history") {
    return `${ON_AIR_NAME}. Kelowna sits on the east shore of the lake, West Kelowna across the water, on Syilx Okanagan land. I'm ${ctx.hostName}.`;
  }
  if (theme === "weather" && weather) {
    return `${ON_AIR_NAME}. It's ${weather.summary} in ${ctx.city}, about ${tempPhrase(weather.tempC)}. Sunset is ${clockLabel(weather.sunset)}.`;
  }
  if (theme === "everyday") {
    const cold = weather && weather.tempC <= 2;
    const snowy = weather && /snow|ice|freez/i.test(weather.summary);
    const tip = snowy
      ? "If you're heading out, give yourself a little extra time on the roads."
      : cold
        ? "It's a cold one, so dress for it if you're heading out."
        : `It's ${daypart(zone.hour)} in ${ctx.city}.`;
    return `${ON_AIR_NAME}. ${tip} I'm ${ctx.hostName}.`;
  }
  const temp = weather
    ? `It's ${weather.summary} and about ${tempPhrase(weather.tempC)} in ${ctx.city}.`
    : `I'm in ${ctx.city}, and I don't have a fresh temperature.`;
  return `${ON_AIR_NAME}. ${seasonalLine(ctx, zone.month)} ${temp} I'm ${ctx.hostName}.`;
}

export function writeRequestScript(ctx: ScriptContext) {
  const request = ctx.request;
  if (!request) return writeBanterScript(ctx);
  const who = request.name === "A listener" ? "A listener" : request.name;
  const asked = `${who} asked about ${spoken(request.text)}.`;
  if (!request.notes.length) {
    return `${ON_AIR_NAME}. ${asked} I checked the local sources I have, and I don't have a confirmed brief, so I won't guess.`;
  }
  const notes = request.notes
    .slice(0, 2)
    .map((note) => `From ${note.source}: ${spoken(note.text)}`)
    .join(" ");
  return `${ON_AIR_NAME}. ${asked} ${notes}`;
}

export function writeTalk(topic: "id" | "weather" | "news" | "events" | "banter" | "request", ctx: ScriptContext) {
  switch (topic) {
    case "id":
      return writeIdScript(ctx);
    case "weather":
      return writeWeatherScript(ctx);
    case "news":
      return writeNewsScript(ctx);
    case "events":
      return writeEventsScript(ctx);
    case "request":
      return writeRequestScript(ctx);
    default:
      return writeBanterScript(ctx);
  }
}
