import type { ContentBrief, ResearchNote } from "@/lib/types";
import { clockLabel, spokenClock, zonedParts } from "@/lib/time";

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
  mentionHost?: boolean;
  hostPhraseIndex?: number;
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

export function spokenConditions(summary: string) {
  if (summary === "snow") return "snowing";
  if (summary === "light snow") return "light snow";
  if (summary === "heavy snow") return "heavy snow";
  return summary;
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

export function stationLockIn() {
  return `You're locked in to ${ON_AIR_NAME}.`;
}

export type HostCredit = Pick<ScriptContext, "hostName"> & {
  mentionHost?: boolean;
  hostPhraseIndex?: number;
};

// About every other spoken host break, including song intros. The first break
// after a process start has lastMentioned=false, so the name is used immediately.
export function shouldMentionHost(lastMentioned: boolean) {
  return !lastMentioned;
}

export function mentionsHost(text: string, hostName: string) {
  const name = hostName.trim();
  if (!name) return false;
  return text.toLowerCase().includes(name.toLowerCase());
}

export function hostCreditPhrases(hostName: string) {
  return [
    `${hostName} here on ${ON_AIR_NAME}.`,
    `${stationLockIn().replace(/\.$/, "")}, I'm ${hostName}.`,
    `This is ${hostName} on ${ON_AIR_NAME}.`,
    `Hey, it's ${hostName} on ${ON_AIR_NAME}.`,
  ];
}

export function stationOpen(ctx: HostCredit) {
  if (!ctx.mentionHost) return stationLockIn();
  const phrases = hostCreditPhrases(ctx.hostName);
  return phrases[(ctx.hostPhraseIndex ?? 0) % phrases.length]!;
}

export function namedSongIntro(hostName: string, title: string, phraseIndex = 0) {
  const phrases = [
    `${hostName} here on ${ON_AIR_NAME}! Crank it up for ${title}!`,
    `This is ${hostName}... and here's ${title}!`,
    `${hostName}, ${ON_AIR_NAME}. Next up, ${title}... turn it up!`,
    `${hostName} on ${ON_AIR_NAME}. This one's ${title}!`,
    `Hey, it's ${hostName}! Here comes ${title}!`,
    `${hostName} here. Keep it rolling with ${title}!`,
  ];
  return phrases[phraseIndex % phrases.length]!;
}

// Short song intros with a bit of radio pizzazz (Jeff, Dec 18 2026). The song description is never read on air.
export function plainSongIntro(title: string, phraseIndex = 0) {
  const phrases = [
    `${title}!`,
    `Here's ${title}... turn it up!`,
    `Next up, ${title}!`,
    `This one's ${title}!`,
    `${ON_AIR_NAME}. ${title}!`,
    `${title}, on ${ON_AIR_NAME}!`,
    `Here it comes... ${title}!`,
    `Keep it rolling with ${title}!`,
    `Good one coming up... ${title}!`,
  ];
  return phrases[phraseIndex % phrases.length]!;
}

// Phrases that sound like generated filler. Templates avoid them; LLM rewrites that add them are dropped.
export const FLUFF_RE =
  /\b(folks|let'?s dive(?: in)?|in today'?s fast-paced world|it'?s important to note|stay tuned(?: for more)?|stay with us|whether you'?re\b|whether it'?s\b|as we all know|in this day and age|without further ado|let that sink|wrapping up|that'?s all for now|exciting news|we'?re thrilled|thrilled|don'?t forget to|in conclusion|as an ai|at the end of the day|it goes without saying|needless to say|in a world where|deep dive|here'?s what you need to know|let'?s take a look|in today'?s episode|journey together|unlock your|so anyway|vibes?|vibing|cozy|cosy|get ready|sit back|kick back|settle in|buckle up|perfect soundtrack|perfect way to|hidden gem|nestled|bustling|tapestry|magic of|sounds? of the season|festive spirit|holiday spirit|treat yourself|hope you'?re (?:having|enjoying)|enjoy the (?:music|ride|show)|your home for|all day long|(?:an? )?(?:amazing|awesome|incredible|wonderful|fantastic) (?:day|night|evening|morning|story|news)|what a (?:day|night|story)|can'?t wait|good news,? everyone|that'?s one that can|worth factoring|matters if you'?re|daily life here|local service change|that can affect|you won'?t believe|laid-back|laid back|feel-good|heartwarming|tune in|stay cozy|confirmed brief|i won'?t guess|i will not guess|i won'?t invent|i will not invent|i checked (?:my |the )?(?:local )?sources|the local sources i have|i don'?t have (?:a |any )?(?:confirmed )?(?:brief|info|information|weather reading|fresh temperature|community listing))\b/i;

export function hasFluff(text: string) {
  return FLUFF_RE.test(text);
}


function sentence(value: string) {
  const text = spoken(value);
  if (!text) return "";
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

export function firstSentence(value: string) {
  const text = spoken(value);
  if (!text) return "";
  const marked = text.replace(
    /\b(?:(?:[A-Z]\.){2,4}|(?:Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|Mr|Mrs|Ms|Dr|St|Hwy|No|vs|Inc|Ltd|Corp|Ave|Rd|Mt)\.)/g,
    (chunk) => chunk.replace(/\./g, "\u2024"),
  );
  const match = marked.match(/.*?[.!?](?=\s|$)/);
  return sentence((match?.[0] ?? marked).replace(/\u2024/g, "."));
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


const PLACE_NAMES = [
  "West Kelowna",
  "Westside Road",
  "Westside",
  "Westbank",
  "Lake Country",
  "Big White",
  "Silver Star",
  "Kelowna",
  "Peachland",
  "Penticton",
  "Summerland",
  "Naramata",
  "Merritt",
  "Vernon",
  "Winfield",
  "Rutland",
  "Osoyoos",
  "Oliver",
  "Kamloops",
  "Princeton",
  "Pennask",
  "Okanagan",
];

type Highway = {
  spoken: string;
  names: RegExp;
  typo?: RegExp;
  context?: RegExp;
};

const HIGHWAYS: Highway[] = [
  {
    spoken: "Highway 97C, the Okanagan Connector",
    names: /\b(?:(?:hwy|highway)\s*)?97\s*c\b|\bokanagan connector\b/i,
    typo: /\b(?:(?:hwy|highway)\s*)?96\s*c\b/i,
    context: /\b(merritt|west\s*kelowna|westbank|peachland|pennask|connector|asp(?:en)?\s*grove)\b/i,
  },
  { spoken: "Highway 97A", names: /\b(?:(?:hwy|highway)\s*)?97\s*a\b/i },
  { spoken: "Highway 97B", names: /\b(?:(?:hwy|highway)\s*)?97\s*b\b/i },
  { spoken: "Highway 97", names: /\b(?:hwy|highway)\s*97\b(?!\s*[a-c])|\bhighway 97\b/i },
  { spoken: "Highway 33", names: /\b(?:hwy|highway)\s*33\b/i },
  { spoken: "Highway 3", names: /\b(?:hwy|highway)\s*3\b(?!\d)/i },
  { spoken: "Highway 6", names: /\b(?:hwy|highway)\s*6\b(?!\d)/i },
  { spoken: "Highway 5", names: /\b(?:hwy|highway)\s*5\b(?!\d)/i },
];

function applyPlaceNames(text: string) {
  let next = text;
  for (const name of PLACE_NAMES) {
    const pattern = new RegExp(`\\b${name.replace(/ /g, "\\s+")}\\b`, "ig");
    next = next.replace(pattern, name);
  }
  return next;
}

export function resolveHighway(text: string): Highway | null {
  for (const highway of HIGHWAYS) {
    if (highway.names.test(text)) return highway;
    if (highway.typo?.test(text) && highway.context?.test(text)) return highway;
  }
  return null;
}

export function normalizeRequestText(raw: string) {
  let text = raw.replace(/\s+/g, " ").trim();
  if (!text) return text;
  const highway = resolveHighway(text);
  if (highway) {
    text = text.replace(highway.names, highway.spoken);
    if (highway.typo) text = text.replace(highway.typo, highway.spoken);
  } else {
    text = text.replace(/\b(?:hwy|highway)\s*\d+\s*[a-z]?\b/gi, "the highway");
  }
  text = applyPlaceNames(text);
  text = text.replace(/\b(hwy)\b/gi, "Highway");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function midSentence(text: string) {
  if (!text) return text;
  return text.charAt(0).toLowerCase() + text.slice(1);
}

function requestFact(ctx: ScriptContext): string | null {
  const request = ctx.request;
  if (!request) return null;
  const notes = request.notes ?? [];
  for (const note of notes) {
    const text = firstSentence(spoken(note.text));
    if (!text || hasFluff(text)) continue;
    const source = spoken(note.source);
    if (/environment canada/i.test(source)) return text;
    if (/drivebc/i.test(source)) return /drivebc/i.test(text) ? text : `${text} That's from DriveBC.`;
    if (source) return `${text} That's from ${source}.`;
    return text;
  }
  return relatedWeatherFact(ctx, request.text);
}

function relatedWeatherFact(ctx: ScriptContext, query: string): string | null {
  const weather = ctx.brief.weather;
  if (!weather) return null;
  if (!/\b(weather|road|hwy|highway|snow|ice|wind|forecast|drive|conditions?)\b/i.test(query)) return null;
  const alert = weather.alerts?.[0];
  if (alert) {
    return `Environment Canada has an alert for the Central Okanagan: ${spoken(alert.title)}.`;
  }
  return `It's ${spokenConditions(weather.summary)} in ${ctx.city}, ${tempPhrase(weather.tempC)}, feeling like ${tempPhrase(weather.feelsC)}.`;
}

export function writeLibraryIntro(track: Pick<SongIntro, "title"> & Partial<Pick<SongIntro, "description">>, credit?: HostCredit) {
  const title = spoken(track.title).replace(/\s*\([^)]*\)/g, "").trim();
  const index = credit?.hostPhraseIndex ?? 0;
  const line = credit?.mentionHost ? namedSongIntro(credit.hostName, title, index) : plainSongIntro(title, index);
  return line.replace(/\s+/g, " ").trim();
}

export function writeFallbackIntro(track: { title: string; artist: string }, credit?: HostCredit) {
  const body = `The library is empty, so here's a royalty-free track instead. This is ${spoken(track.title)} by ${spoken(track.artist)}.`;
  if (!credit?.mentionHost) return body;
  return `${stationOpen(credit)} ${body}`;
}

export function writeIdScript(ctx: ScriptContext) {
  const time = spokenClock(ctx.now, ctx.timeZone);
  const index = ctx.hostPhraseIndex ?? 0;
  if (ctx.mentionHost) {
    const named = [
      `${ctx.hostName} here on ${ON_AIR_NAME}! ${time} in ${ctx.city}.`,
      `${time} in ${ctx.city}. This is ${ctx.hostName} on ${ON_AIR_NAME}!`,
      `${ON_AIR_NAME}! ${ctx.hostName} with you, ${time.replace(/^It's/, "it's")} in ${ctx.city}.`,
    ];
    return named[index % named.length]!;
  }
  const plain = [
    `${ON_AIR_NAME}! ${time} in ${ctx.city}.`,
    `${time} in ${ctx.city}... ${ON_AIR_NAME}!`,
    `${stationLockIn()} ${time} in ${ctx.city}.`,
    `This is ${ON_AIR_NAME}, Kelowna!`,
  ];
  return plain[index % plain.length]!;
}

export function writeWeatherScript(ctx: ScriptContext) {
  const weather = ctx.brief.weather;
  if (!weather) {
    return `${stationOpen(ctx)} You're in ${ctx.city}.`;
  }
  const alerts = weather.alerts ?? [];
  const alertLine = alerts.length
    ? ` Environment Canada alert for the Central Okanagan: ${spoken(alerts[0]!.title)}. ${firstSentence(alerts[0]!.summary)}`
    : "";
  const wind = weather.windKmh >= 30 ? ` Winds around ${Math.round(weather.windKmh)} kilometres an hour.` : "";
  return `${stationOpen(ctx)} Right now in ${ctx.city}, it's ${spokenConditions(weather.summary)}, ${tempPhrase(weather.tempC)}, feeling like ${tempPhrase(weather.feelsC)}. Today's high is ${tempPhrase(weather.todayMax)}, with a ${Math.round(weather.precipProb)} percent chance of precipitation. Sunset is ${clockLabel(weather.sunset)}. Tomorrow, ${weather.tomorrowSummary}, ${tempPhrase(weather.tomorrowMin)} to ${tempPhrase(weather.tomorrowMax)}.${wind}${alertLine}`;
}

export function writeNewsScript(ctx: ScriptContext) {
  const stories = ctx.brief.news.slice(0, 3);
  if (!stories.length) {
    return `${stationOpen(ctx)} No new local or B.C. stories this hour.`;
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
  return `${stationOpen(ctx)} ${lead}${lines.join(" ")}`.replace(/\s+/g, " ").trim();
}

export function writeEventsScript(ctx: ScriptContext) {
  const events = ctx.brief.events.slice(0, 3);
  if (!events.length) {
    return `${stationOpen(ctx)}`;
  }
  const lines = events
    .map((event) => {
      const detail = event.summary ? firstSentence(event.summary) : "";
      return `${spoken(event.title)}. ${detail} That's from ${spoken(event.source)}.`.replace(/\s+/g, " ").trim();
    })
    .join(" ");
  return `${stationOpen(ctx)} Around ${ctx.region}. ${lines}`;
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

// Chatter without a source is not worth airing. A banter slot is a short station ID.
export function writeBanterScript(ctx: ScriptContext) {
  return writeIdScript(ctx);
}

export function writeRequestScript(ctx: ScriptContext) {
  const request = ctx.request;
  if (!request) return null;
  const fact = requestFact(ctx);
  if (!fact || hasFluff(fact)) return null;
  const who = request.name === "A listener" ? "A listener" : request.name;
  const topic = midSentence(normalizeRequestText(request.text));
  const line = `${stationOpen(ctx)} ${who} asked about ${topic}. ${fact}`;
  return hasFluff(line) ? null : line;
}

/**
 * A listener message the hosts have no confirmed local fact for (a shout-out, a hello, a question
 * about something outside the news). It still goes on the air: the hosts read what the listener
 * wrote, without adding any facts.
 */
export function writeRequestReadout(ctx: ScriptContext) {
  const request = ctx.request;
  if (!request) return null;
  const who = request.name === "A listener" ? "A listener" : request.name;
  let said = normalizeRequestText(request.text);
  if (!said) return null;
  if (!/[.!?]$/.test(said)) said += ".";
  return `${stationOpen(ctx)} A message from ${who}: ${said}`;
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
      return writeRequestScript(ctx) ?? writeBanterScript(ctx);
    default:
      return writeBanterScript(ctx);
  }
}
