import { impactKind, impactLine } from "@/lib/impact";
import type { ContentBrief, ResearchNote } from "@/lib/types";
import { clockLabel, daypart, season, zonedParts } from "@/lib/time";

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
  const lines = [`Next up: ${spoken(track.title)}.`];
  const description = cleanDescription(track.description);
  if (description) lines.push(sentence(description));
  return lines.join(" ");
}

export function writeFallbackIntro(track: { title: string; artist: string }) {
  return `The library is empty, so here's a royalty-free track instead. This is ${spoken(track.title)} by ${spoken(track.artist)}.`;
}

export function writeIdScript(ctx: ScriptContext) {
  const zone = zonedParts(ctx.now, ctx.timeZone);
  const hello =
    daypart(zone.hour) === "night"
      ? `You're with ${ctx.stationName}`
      : `Good ${daypart(zone.hour)}. You're with ${ctx.stationName}`;
  return `${hello}. I'm ${ctx.hostName}, with you from ${ctx.city}. This is a friends-only internet station: local headlines, the weather, songs from our library, and whatever you drop in the request box.`;
}

export function writeWeatherScript(ctx: ScriptContext) {
  const weather = ctx.brief.weather;
  if (!weather) {
    return `I'm ${ctx.hostName} in ${ctx.city}. I don't have a weather reading right now, so I won't guess the temperature.`;
  }
  const zone = zonedParts(ctx.now, ctx.timeZone);
  const hello =
    daypart(zone.hour) === "night" ? `It's late in ${ctx.city}` : `Good ${daypart(zone.hour)} from ${ctx.city}`;
  const alerts = weather.alerts ?? [];
  const alertLine = alerts.length
    ? ` Environment Canada has an alert for the Central Okanagan: ${spoken(alerts[0]!.title)}. ${firstSentence(alerts[0]!.summary)}`
    : "";
  return `${hello}. Right now it's ${weather.summary} and ${tempPhrase(weather.tempC)}, feeling like ${tempPhrase(weather.feelsC)}. The wind is around ${Math.round(weather.windKmh)} kilometres an hour. Today runs from ${tempPhrase(weather.todayMin)} to ${tempPhrase(weather.todayMax)}, with a ${Math.round(weather.precipProb)} percent chance of precipitation. Sunset is ${clockLabel(weather.sunset)}. Tomorrow looks ${weather.tomorrowSummary}, ${tempPhrase(weather.tomorrowMin)} to ${tempPhrase(weather.tomorrowMax)}.${alertLine} I'm ${ctx.hostName}.`;
}

export function writeNewsScript(ctx: ScriptContext) {
  const stories = ctx.brief.news.slice(0, 3);
  if (!stories.length) {
    return `I'm ${ctx.hostName} in ${ctx.city}. I don't have a practical local, provincial, or national update that clearly affects daily life this hour, so I won't fill the time with filler headlines.`;
  }
  const lead = ctx.brief.newsStale
    ? "Here are useful updates that are still worth knowing"
    : "Here's what can actually affect daily life right now";
  const lines = stories.map((story) => {
    const detail = story.summary ? firstSentence(story.summary) : "";
    const why = impactLine(impactKind(story.title, story.summary));
    return [sentence(story.title), detail, `That's from ${spoken(story.source)}.`, why].filter(Boolean).join(" ");
  });
  return `${lead}. ${lines.join(" ")} I'm ${ctx.hostName}.`;
}

export function writeEventsScript(ctx: ScriptContext) {
  const events = ctx.brief.events.slice(0, 3);
  if (!events.length) {
    return `I don't have a useful community event listing for ${ctx.region} this hour, and I won't invent one. If you know what's on, use the request box.`;
  }
  const lines = events
    .map((event) => {
      const detail = event.summary ? firstSentence(event.summary) : "";
      return `${spoken(event.title)}. ${detail} That's from ${spoken(event.source)}.`.replace(/\s+/g, " ").trim();
    })
    .join(" ");
  return `Looking around ${ctx.region}. ${lines} Details are linked on the player. Check with the venue before you go.`;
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
      return `A sports note from around ${ctx.region}. ${sentence(story.title)} That's from ${spoken(story.source)}. I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
    }
  }
  if (theme === "community") {
    const event = ctx.brief.events[0];
    if (event) {
      return `One community item worth knowing. ${sentence(event.title)} That's from ${spoken(event.source)}. I'm ${ctx.hostName}.`;
    }
  }
  if (theme === "history") {
    return `A little local context. The Syilx Okanagan people have lived in this valley for a very long time, and Kelowna sits on the east side of the lake, with West Kelowna across the water. I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
  }
  if (theme === "weather" && weather) {
    return `A quick feel for the day: it's ${weather.summary} and about ${tempPhrase(weather.tempC)} in ${ctx.city}. Sunset is around ${clockLabel(weather.sunset)}. I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
  }
  if (theme === "everyday") {
    const cold = weather && weather.tempC <= 2;
    const snowy = weather && /snow|ice|freez/i.test(weather.summary);
    const tip = snowy
      ? "If you're heading out, give yourself a little extra time on the roads."
      : cold
        ? "It's a cold one, so dress for it if you're heading out."
        : `It's ${daypart(zone.hour)} in ${ctx.city}, and the station is here in the background.`;
    return `${tip} I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
  }
  const temp = weather
    ? `It's ${weather.summary} and about ${tempPhrase(weather.tempC)} in ${ctx.city}.`
    : `I'm in ${ctx.city}, and I don't have a fresh temperature.`;
  return `${seasonalLine(ctx, zone.month)} ${temp} I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
}

export function writeRequestScript(ctx: ScriptContext) {
  const request = ctx.request;
  if (!request) return writeBanterScript(ctx);
  const who = request.name === "A listener" ? "A listener" : request.name;
  const asked = `${who} asked about ${spoken(request.text)}.`;
  if (!request.notes.length) {
    return `From the request box. ${asked} I checked the local headlines and a public lookup, and I don't have a confirmed brief. I won't guess. If you have a detail, send it back through the box.`;
  }
  const notes = request.notes
    .slice(0, 2)
    .map((note) => `From ${note.source}: ${spoken(note.text)}`)
    .join(" ");
  return `From the request box. ${asked} ${notes} That's as far as I'll take it without inventing the rest.`;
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
