import type { ContentBrief, ResearchNote } from "@/lib/types";
import { clockLabel, daypart, zonedParts } from "@/lib/time";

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

export function writeLibraryIntro(track: SongIntro) {
  const title = spoken(track.title);
  const lines: string[] = [];
  if (track.artist.trim()) {
    lines.push(`Next from the library: ${title}, from ${spoken(track.artist)}.`);
  } else {
    lines.push(`Next from the library: ${title}.`);
  }
  if (track.description.trim()) lines.push(sentence(track.description));
  if (track.credit.trim()) lines.push(sentence(track.credit));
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
  return `${hello}. Right now it's ${weather.summary} and ${tempPhrase(weather.tempC)}, feeling like ${tempPhrase(weather.feelsC)}. The wind is around ${Math.round(weather.windKmh)} kilometres an hour. Today runs from ${tempPhrase(weather.todayMin)} to ${tempPhrase(weather.todayMax)}, with a ${Math.round(weather.precipProb)} percent chance of precipitation. Sunset is ${clockLabel(weather.sunset)}. Tomorrow looks ${weather.tomorrowSummary}, ${tempPhrase(weather.tomorrowMin)} to ${tempPhrase(weather.tomorrowMax)}. I'm ${ctx.hostName}.`;
}

export function writeNewsScript(ctx: ScriptContext) {
  const stories = ctx.brief.news.slice(0, 3);
  if (!stories.length) {
    return `I'm ${ctx.hostName} in ${ctx.city}. The local news wires didn't load this hour, so I won't invent headlines. If something's happening, drop it in the request box.`;
  }
  const lead = ctx.brief.newsStale ? "This week in the valley" : "Here's the latest on the Kelowna desk";
  const lines = stories.map((story) => spoken(story.title)).join(". ");
  const sources = [...new Set(stories.map((story) => story.source))].join(" and ");
  return `${lead}. ${lines}. That's from ${sources}. Links are on the player. I'm ${ctx.hostName}.`;
}

export function writeEventsScript(ctx: ScriptContext) {
  const events = ctx.brief.events.slice(0, 3);
  if (!events.length) {
    return `I don't have a fresh events listing for ${ctx.region} this hour, and I won't invent a concert or a road closure. If you know what's on, use the request box.`;
  }
  const lines = events.map((event) => spoken(event.title)).join(". ");
  return `Looking around ${ctx.region}. ${lines}. Details are linked on the player. Check with the venue before you go.`;
}

export function writeBanterScript(ctx: ScriptContext) {
  const zone = zonedParts(ctx.now, ctx.timeZone);
  const weather = ctx.brief.weather;
  const seasonal =
    zone.month === "December" || zone.month === "January" || zone.month === "February"
      ? "This time of year the valley goes dark early."
      : zone.month === "June" || zone.month === "July" || zone.month === "August"
        ? "Long evenings in the valley, and the lake is never far from the plan."
        : "The light on the hills changes fast this time of year.";
  const temp = weather
    ? `It's ${weather.summary} and about ${tempPhrase(weather.tempC)} in ${ctx.city}.`
    : `I'm in ${ctx.city}, and I don't have a fresh temperature.`;
  const sun = weather ? ` Sunset is around ${clockLabel(weather.sunset)}.` : "";
  return `${seasonal} ${temp}${sun} I'm ${ctx.hostName}. Send the request box something local if you want it on air.`;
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
