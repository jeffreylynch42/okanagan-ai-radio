import type { AppConfig } from "@/lib/config";
import { loadConfig } from "@/lib/config";
import { isImpactStory } from "@/lib/impact";
import { parseFeedXml, type FeedItem } from "@/lib/rss";
import { fetchOfficialStats } from "@/lib/stats";
import type { ContentBrief, Forecast, StatFact, Story, WeatherBrief } from "@/lib/types";
import { describeWeatherCode } from "@/lib/weather-codes";

const LOCAL_RE =
  /kelowna|west kelowna|westbank|peachland|lake country|okanagan|vernon|penticton|summerland|osoyoos|oliver|rutland|big white|silver\s*star|rockets|ubco|knox|winfield|naramata/i;
const EVENT_RE =
  /\b(festival|market|concert|tickets|fireworks|parade|tournament|game|exhibition|theatre|theater|fair|marathon|gala|fundraiser|comedy|rodeo|regatta|workshop|new year|ring in|live music|playoffs?|season opener|registration|santa bus|street market|ice rink)\b/i;
const SPORTS_RE = /rocket|kelowna|okanagan|whl|penticton|vernon|west kelowna/i;
const LOCAL_ROAD_RE =
  /\b(highway\s*97[abc]?|hwy\.?\s*97[abc]?|highway\s*33|hwy\.?\s*33|highway\s*5\b|hwy\.?\s*5\b|highway\s*6\b|hwy\.?\s*6\b|coquihalla|coq\b|okanagan connector|pennask|westside\s*r(?:oa)?d|harvey(?:\s*avenue|\s*ave)?|kelowna|west kelowna|peachland|lake country|vernon|penticton|summerland|winfield|rutland|merritt)\b/i;

export type FeedScope = "local" | "provincial" | "national";

type FeedSpec = {
  url: string;
  source: string;
  place: string;
  tier: "kelowna" | "nearby" | "valley" | "sports" | "filtered" | "official" | "provincial" | "national";
  scope: FeedScope;
  official?: boolean;
  requireLocal?: boolean;
};

const FEEDS: FeedSpec[] = [
  { url: "https://www.castanet.net/rss/page-1.xml", source: "Castanet", place: "Kelowna", tier: "kelowna", scope: "local" },
  { url: "https://www.castanet.net/rss/page-101.xml", source: "Castanet", place: "West Kelowna", tier: "nearby", scope: "local" },
  { url: "https://www.castanet.net/rss/page-86.xml", source: "Castanet", place: "Peachland", tier: "nearby", scope: "local" },
  { url: "https://www.kelownacapnews.com/feed/", source: "Kelowna Capital News", place: "Kelowna", tier: "filtered", scope: "local", requireLocal: true },
  { url: "https://www.kelownanow.com/feed/", source: "Kelowna Now", place: "Kelowna", tier: "filtered", scope: "local", requireLocal: true },
  { url: "https://infonews.ca/rss/", source: "InfoNews", place: "Kelowna", tier: "filtered", scope: "local", requireLocal: true },
  {
    url: "https://www.cbc.ca/webfeed/rss/rss-canada-britishcolumbia",
    source: "CBC News",
    place: "Kelowna",
    tier: "filtered",
    scope: "local",
    requireLocal: true,
  },
  { url: "https://www.castanet.net/rss/page-2.xml", source: "Castanet", place: "Vernon", tier: "valley", scope: "local" },
  { url: "https://www.castanet.net/rss/page-21.xml", source: "Castanet", place: "Penticton", tier: "valley", scope: "local" },
  { url: "https://www.castanet.net/rss/page-7.xml", source: "Castanet Sports", place: "Kelowna", tier: "sports", scope: "local" },
  { url: "https://www.interiorhealth.ca/stories/feed", source: "Interior Health", place: "Interior", tier: "official", scope: "local" },
  {
    url: "https://rss.cbc.ca/lineup/canada-britishcolumbia.xml",
    source: "CBC British Columbia",
    place: "B.C.",
    tier: "provincial",
    scope: "provincial",
  },
  { url: "https://news.gov.bc.ca/feed", source: "BC Gov News", place: "B.C.", tier: "official", scope: "provincial", official: true },
  { url: "https://news.gov.bc.ca/ministries/finance/feed", source: "BC Gov News", place: "B.C.", tier: "official", scope: "provincial", official: true },
  { url: "https://rss.cbc.ca/lineup/canada.xml", source: "CBC News", place: "Canada", tier: "national", scope: "national" },
  {
    url: "https://api.io.canada.ca/io-server/gc/news/en/v2?format=atom&sort=publishedDate&orderBy=desc&pick=50&type=newsreleases",
    source: "Government of Canada",
    place: "Canada",
    tier: "official",
    scope: "national",
    official: true,
  },
  {
    url: "https://www.bankofcanada.ca/content_type/press-releases/feed/",
    source: "Bank of Canada",
    place: "Canada",
    tier: "official",
    scope: "national",
    official: true,
  },
];

const HOUR = 60 * 60 * 1000;
const DRIVEBC_URLS = [
  "https://api.open511.gov.bc.ca/events?format=json&status=ACTIVE&area_id=drivebc.ca/5&limit=100",
  "https://api.open511.gov.bc.ca/events?format=json&status=ACTIVE&area_id=drivebc.ca/6&limit=100",
  "https://api.open511.gov.bc.ca/events?format=json&status=ACTIVE&area_id=drivebc.ca/1&limit=100",
];
const EC_ALERT_FEEDS = [
  { url: "https://weather.gc.ca/rss/battleboard/bcrm3_e.xml", place: "Kelowna" },
  { url: "https://weather.gc.ca/rss/battleboard/bcrm1_e.xml", place: "Vernon" },
  { url: "https://weather.gc.ca/rss/battleboard/bcrm2_e.xml", place: "Penticton" },
];
const BOC_RATE_URL = "https://www.bankofcanada.ca/valet/observations/V39079/json?recent=40";

function num(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)",
      Accept: "application/rss+xml, application/atom+xml, application/xml, application/json, text/xml, */*",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.text();
}

function tierRank(tier: FeedSpec["tier"] | "roads" | "alerts") {
  if (tier === "roads" || tier === "alerts") return 0;
  if (tier === "kelowna") return 1;
  if (tier === "nearby") return 2;
  if (tier === "official" ) return 3;
  if (tier === "sports") return 4;
  if (tier === "valley") return 5;
  if (tier === "provincial") return 6;
  if (tier === "national") return 7;
  return 8;
}

function allowItem(spec: FeedSpec, title: string, summary: string) {
  const hay = `${title} ${summary}`;
  if (spec.requireLocal || spec.tier === "filtered") {
    if (!LOCAL_RE.test(hay)) return false;
  }
  if (spec.tier === "sports") return SPORTS_RE.test(hay);
  return isImpactStory(title, summary);
}

export function isUsefulEvent(title: string, summary = "") {
  const hay = `${title} ${summary}`;
  if (/\b(housing prices?|benchmark housing|real estate market|mls listings?)\b/i.test(hay)) return false;
  if (!EVENT_RE.test(hay)) return false;
  return isImpactStory(title, summary) || /\b(parade|market|registration|road closure|ice rink|santa bus|recreation|community award)\b/i.test(hay);
}

type RankedStory = Story & { tier: FeedSpec["tier"] | "roads" | "alerts" };

export function selectNews(stories: RankedStory[], now = Date.now()) {
  const fresh = stories.filter((story) => story.publishedAt == null || now - story.publishedAt <= 72 * HOUR);
  const week = stories.filter((story) => story.publishedAt == null || now - story.publishedAt <= 7 * 24 * HOUR);
  const pool = fresh.length >= 1 ? fresh : week;
  const newsStale = fresh.length < 1 && week.length > 0;
  const ranked = pool.slice().sort((a, b) => {
    const scopeRank = (scope: Story["scope"]) => (scope === "local" ? 0 : scope === "provincial" ? 1 : 2);
    const scope = scopeRank(a.scope) - scopeRank(b.scope);
    if (scope !== 0) return scope;
    const tier = tierRank(a.tier) - tierRank(b.tier);
    if (tier !== 0) return tier;
    return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
  });

  const toStory = (story: RankedStory): Story => ({
    title: story.title,
    url: story.url,
    source: story.source,
    place: story.place,
    publishedAt: story.publishedAt,
    summary: story.summary,
    scope: story.scope,
  });

  const events = ranked
    .filter((story) => story.scope === "local" && isUsefulEvent(story.title, story.summary))
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .slice(0, 8)
    .map(toStory);

  const eventKeys = new Set(events.map((event) => event.title));
  const sports = ranked
    .filter((story) => story.tier === "sports" && !eventKeys.has(story.title))
    .slice(0, 8)
    .map(toStory);

  const candidates = ranked.filter((story) => {
    if (eventKeys.has(story.title) || story.tier === "sports") return false;
    if (story.tier === "roads" || story.tier === "alerts") return true;
    return isImpactStory(story.title, story.summary);
  });
  const roads = ranked.filter((story) => story.tier === "roads" || story.tier === "alerts").slice(0, 10).map(toStory);
  const roadKeys = new Set(roads.map((story) => story.title));
  const localNews = candidates
    .filter((story) => story.scope === "local" && !roadKeys.has(story.title))
    .slice(0, 10)
    .map(toStory);
  const wider = candidates
    .filter((story) => story.scope !== "local" && !roadKeys.has(story.title))
    .slice(0, 10)
    .map(toStory);
  const news = localNews;
  return { news, events, sports, roads, wider, newsStale };
}

type DriveBcEvent = {
  url?: string;
  headline?: string;
  description?: string;
  severity?: string;
  event_type?: string;
  updated?: string;
  created?: string;
  roads?: { name?: string; from?: string; to?: string }[];
};

export function driveBcStories(events: DriveBcEvent[], now = Date.now()): RankedStory[] {
  const stories: RankedStory[] = [];
  for (const event of events) {
    const roads = (event.roads ?? []).map((road) => road.name ?? "").filter(Boolean).join(", ");
    const description = event.description ?? "";
    const hay = `${event.headline ?? ""} ${description} ${roads}`;
    if (!LOCAL_ROAD_RE.test(hay)) continue;
    const updated = event.updated ? Date.parse(event.updated) : event.created ? Date.parse(event.created) : null;
    const age = updated != null ? now - updated : 0;
    const kind = (event.event_type ?? "").toUpperCase();
    if (kind === "ROAD_CONDITION" && age > 36 * HOUR) continue;
    if (kind === "CONSTRUCTION" && age > 21 * 24 * HOUR) continue;
    const roadLabel = roads || "area highways";
    const title = driveBcTitle(event.headline, event.event_type, description, roadLabel);
    stories.push({
      title,
      url: event.url ?? "https://www.drivebc.ca/",
      source: "DriveBC",
      place: roadLabel,
      publishedAt: Number.isFinite(updated) ? updated : null,
      summary: description.replace(/\s+/g, " ").replace(/\bLast update:.*$/i, "").trim().slice(0, 400),
      scope: "local",
      tier: "roads",
    });
  }
  return stories
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .slice(0, 10);
}

export function policyRateStory(payload: {
  observations?: { d?: string; V39079?: { v?: string } }[];
  seriesDetail?: { V39079?: { label?: string } };
}, now = Date.now()): RankedStory | null {
  const rows = (payload.observations ?? [])
    .map((row) => ({ date: row.d ?? "", value: row.V39079?.v ?? "" }))
    .filter((row) => row.date && row.value)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (rows.length < 2) return null;
  const latest = rows.at(-1)!;
  let changeIndex = -1;
  for (let i = rows.length - 1; i > 0; i -= 1) {
    if (rows[i - 1]!.value !== latest.value) {
      changeIndex = i;
      break;
    }
  }
  if (changeIndex < 1) return null;
  const previous = rows[changeIndex - 1]!;
  const changeDate = rows[changeIndex]!.date;
  const stamp = Date.parse(`${changeDate}T18:00:00Z`);
  if (!Number.isFinite(stamp) || now - stamp > 45 * 24 * HOUR) return null;
  const title = `Bank of Canada policy rate is now ${latest.value} percent, changed from ${previous.value} percent on ${changeDate}`;
  return {
    title,
    url: "https://www.bankofcanada.ca/valet/observations/V39079/json",
    source: "Bank of Canada",
    place: "Canada",
    publishedAt: stamp,
    summary: `The Bank of Canada's target for the overnight rate moved from ${previous.value} percent to ${latest.value} percent on ${changeDate}.`,
    scope: "national",
    tier: "official",
  };
}

export function weatherAlerts(items: FeedItem[]) {
  return items
    .filter((item) => !/no alerts in effect/i.test(`${item.title} ${item.summary}`))
    .map((item) => ({
      title: item.title,
      summary: item.summary,
      url: item.url || "https://weather.gc.ca/warnings/report_e.html?bcrm3",
    }))
    .slice(0, 10);
}

const WEATHER_PLACES: { place: string; latitude: number; longitude: number }[] = [
  { place: "Kelowna", latitude: 49.888, longitude: -119.496 },
  { place: "Vernon", latitude: 50.267, longitude: -119.272 },
  { place: "Penticton", latitude: 49.499, longitude: -119.594 },
  { place: "Big White", latitude: 49.722, longitude: -118.929 },
  { place: "Silver Star", latitude: 50.359, longitude: -119.061 },
];

function dropRepeatedPlace(value: string) {
  return value.replace(/\s*\(([^)]+)\)/g, (all, inner: string) =>
    value.replace(all, "").toLowerCase().includes(String(inner).toLowerCase()) ? "" : all,
  );
}

function driveBcTitle(headline: string | undefined, eventType: string | undefined, description: string, roadLabel: string) {
  const raw = dropRepeatedPlace(description.replace(/\s+/g, " ").trim());
  const detail = raw.split(/(?<=\.)\s+/)[0]?.trim() ?? "";
  if (detail) {
    const lower = detail.toLowerCase();
    if (lower.includes(roadLabel.toLowerCase())) return detail.replace(/\.$/, "");
    return `${detail.replace(/\.$/, "")} on ${roadLabel}`;
  }
  const kind = (eventType || headline || "road update").replace(/_/g, " ").toLowerCase();
  const spokenKind = kind === "road condition" || kind === "road conditions" ? "Road conditions" : kind.charAt(0).toUpperCase() + kind.slice(1);
  return `${spokenKind} on ${roadLabel}`;
}

function localYmd(date: Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function describeMetNoSymbol(symbol: string) {
  const key = symbol.replace(/_(day|night)$/, "").toLowerCase();
  if (/thunder/.test(key)) return "a thunderstorm";
  if (/heavysnow|heavysnowshowers/.test(key)) return "heavy snow";
  if (/snowshowers/.test(key)) return "snow showers";
  if (/lightsnow/.test(key)) return "light snow";
  if (/snow/.test(key)) return "snow";
  if (/sleet|rainand?snow/.test(key)) return "sleet";
  if (/heavyrain|heavyrainshowers/.test(key)) return "heavy rain";
  if (/rainshowers/.test(key)) return "rain showers";
  if (/lightrain/.test(key)) return "light rain";
  if (/rain/.test(key)) return "rain";
  if (/fog/.test(key)) return "foggy";
  if (/cloudy/.test(key) && /partly/.test(key)) return "partly cloudy";
  if (/cloudy/.test(key)) return "overcast";
  if (/fair|clearsky|clear/.test(key)) return "clear";
  return "unsettled";
}

async function fetchJson(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.json() as Promise<unknown>;
}

async function fetchOpenMeteo(latitude: number, longitude: number, timezone: string): Promise<WeatherBrief> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(latitude));
  url.searchParams.set("longitude", String(longitude));
  url.searchParams.set("timezone", timezone);
  url.searchParams.set("temperature_unit", "celsius");
  url.searchParams.set("wind_speed_unit", "kmh");
  url.searchParams.set("precipitation_unit", "mm");
  url.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,weather_code,wind_speed_10m,precipitation",
  );
  url.searchParams.set(
    "daily",
    "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset",
  );
  url.searchParams.set("forecast_days", "2");
  const payload = (await fetchJson(url.toString())) as {
    current?: Record<string, unknown>;
    daily?: Record<string, unknown[]>;
  };
  const current = payload.current ?? {};
  const daily = payload.daily ?? {};
  const tempC = num(current.temperature_2m);
  const code = num(current.weather_code);
  const todayMax = num(daily.temperature_2m_max?.[0]);
  const todayMin = num(daily.temperature_2m_min?.[0]);
  if (tempC == null || code == null || todayMax == null || todayMin == null) {
    throw new Error("weather payload missing fields");
  }
  const tomorrowCode = num(daily.weather_code?.[1]) ?? code;
  return {
    tempC,
    feelsC: num(current.apparent_temperature) ?? tempC,
    code,
    summary: describeWeatherCode(code),
    windKmh: num(current.wind_speed_10m) ?? 0,
    precipMm: num(current.precipitation) ?? 0,
    todayMax,
    todayMin,
    precipProb: num(daily.precipitation_probability_max?.[0]) ?? 0,
    sunrise: String(daily.sunrise?.[0] ?? ""),
    sunset: String(daily.sunset?.[0] ?? ""),
    tomorrowSummary: describeWeatherCode(tomorrowCode),
    tomorrowMax: num(daily.temperature_2m_max?.[1]) ?? todayMax,
    tomorrowMin: num(daily.temperature_2m_min?.[1]) ?? todayMin,
    alerts: [],
  };
}

async function fetchMetNo(latitude: number, longitude: number, timezone: string): Promise<WeatherBrief> {
  const url = new URL("https://api.met.no/weatherapi/locationforecast/2.0/compact");
  url.searchParams.set("lat", String(latitude));
  url.searchParams.set("lon", String(longitude));
  const payload = (await fetchJson(url.toString())) as {
    properties?: {
      timeseries?: {
        time: string;
        data?: {
          instant?: { details?: Record<string, unknown> };
          next_1_hours?: { summary?: { symbol_code?: string }; details?: Record<string, unknown> };
          next_6_hours?: { summary?: { symbol_code?: string }; details?: Record<string, unknown> };
        };
      }[];
    };
  };
  const series = payload.properties?.timeseries ?? [];
  if (!series.length) throw new Error("met.no payload missing timeseries");
  const now = Date.now();
  const currentRow = series.find((row) => Date.parse(row.time) >= now - 30 * 60_000) ?? series[0]!;
  const tempC = num(currentRow.data?.instant?.details?.air_temperature);
  if (tempC == null) throw new Error("met.no payload missing temperature");
  const symbol =
    currentRow.data?.next_1_hours?.summary?.symbol_code ??
    currentRow.data?.next_6_hours?.summary?.symbol_code ??
    "";
  const summary = describeMetNoSymbol(symbol);
  const tempsByDay = new Map<string, number[]>();
  for (const row of series) {
    const stamp = Date.parse(row.time);
    if (!Number.isFinite(stamp)) continue;
    const temp = num(row.data?.instant?.details?.air_temperature);
    if (temp == null) continue;
    const day = localYmd(new Date(stamp), timezone);
    const list = tempsByDay.get(day) ?? [];
    list.push(temp);
    tempsByDay.set(day, list);
  }
  const today = localYmd(new Date(), timezone);
  const tomorrow = localYmd(new Date(Date.now() + 24 * 3600_000), timezone);
  const todayTemps = tempsByDay.get(today) ?? [tempC];
  const tomorrowTemps = tempsByDay.get(tomorrow) ?? todayTemps;
  const windMs = num(currentRow.data?.instant?.details?.wind_speed) ?? 0;
  return {
    tempC,
    feelsC: tempC,
    code: 0,
    summary,
    windKmh: Math.round(windMs * 3.6),
    precipMm: num(currentRow.data?.next_1_hours?.details?.precipitation_amount) ?? 0,
    todayMax: Math.max(...todayTemps),
    todayMin: Math.min(...todayTemps),
    precipProb: 0,
    sunrise: "",
    sunset: "",
    tomorrowSummary: summary,
    tomorrowMax: Math.max(...tomorrowTemps),
    tomorrowMin: Math.min(...tomorrowTemps),
    alerts: [],
  };
}

async function fetchWeather(latitude: number, longitude: number, timezone: string): Promise<WeatherBrief> {
  try {
    return await fetchOpenMeteo(latitude, longitude, timezone);
  } catch {
    return await fetchMetNo(latitude, longitude, timezone);
  }
}

export function emptyBrief(error?: string): ContentBrief {
  return {
    fetchedAt: Date.now(),
    weather: null,
    forecasts: [],
    roads: [],
    news: [],
    events: [],
    sports: [],
    wider: [],
    stats: [],
    newsStale: false,
    errors: error ? [error] : [],
  };
}

export async function fetchBrief(config = loadConfig()): Promise<ContentBrief> {
  const errors: string[] = [];
  const stories: RankedStory[] = [];
  const seen = new Set<string>();
  const places = WEATHER_PLACES.map((place) =>
    place.place === "Kelowna"
      ? { ...place, latitude: config.latitude, longitude: config.longitude }
      : place,
  );

  const weatherTasks = places.map((place) =>
    fetchWeather(place.latitude, place.longitude, config.timezone).then((weather) => ({ place: place.place, weather })),
  );
  const alertTasks = EC_ALERT_FEEDS.map((feed) =>
    fetchText(feed.url).then((xml) => ({ place: feed.place, items: parseFeedXml(xml) })),
  );
  const driveTasks = DRIVEBC_URLS.map((url) =>
    fetchText(url).then((body) => JSON.parse(body) as { events?: DriveBcEvent[] }),
  );

  const [weatherResults, alertResults, driveResults, rateResult, ...feedResults] = await Promise.all([
    Promise.allSettled(weatherTasks),
    Promise.allSettled(alertTasks),
    Promise.allSettled(driveTasks),
    Promise.allSettled([
      fetchText(BOC_RATE_URL).then((body) => JSON.parse(body) as Parameters<typeof policyRateStory>[0]),
    ]),
    ...FEEDS.map((spec) =>
      Promise.allSettled([fetchText(spec.url).then((xml) => ({ spec, items: parseFeedXml(xml) }))]).then(
        (rows) => rows[0]!,
      ),
    ),
  ]);

  const forecasts: Forecast[] = [];
  weatherResults.forEach((result, index) => {
    if (result.status === "fulfilled") {
      forecasts.push({ ...result.value.weather, place: result.value.place });
    } else {
      errors.push(`${places[index]!.place} weather did not load.`);
    }
  });
  const weather = forecasts.find((item) => item.place === "Kelowna") ?? forecasts[0] ?? null;

  alertResults.forEach((result, index) => {
    const place = EC_ALERT_FEEDS[index]!.place;
    if (result.status !== "fulfilled") {
      errors.push(`Environment Canada alerts for ${place} did not load.`);
      return;
    }
    const alerts = weatherAlerts(result.value.items);
    const forecast = forecasts.find((item) => item.place === place);
    if (forecast) forecast.alerts = alerts;
    for (const alert of alerts) {
      const key = alert.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      stories.push({
        title: alert.title,
        url: alert.url,
        source: "Environment Canada",
        place,
        publishedAt: Date.now(),
        summary: alert.summary,
        scope: "local",
        tier: "alerts",
      });
    }
  });

  const driveEvents: DriveBcEvent[] = [];
  let driveOk = false;
  for (const result of driveResults) {
    if (result.status === "fulfilled") {
      driveOk = true;
      driveEvents.push(...(result.value.events ?? []));
    }
  }
  if (!driveOk) errors.push("DriveBC did not load.");
  for (const story of driveBcStories(driveEvents)) {
    const key = story.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    stories.push(story);
  }

  const rateSettled = rateResult[0];
  if (rateSettled && rateSettled.status === "fulfilled") {
    const rate = policyRateStory(rateSettled.value);
    if (rate) {
      const key = rate.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (key && !seen.has(key)) {
        seen.add(key);
        stories.push(rate);
      }
    }
  } else {
    errors.push("Bank of Canada rate did not load.");
  }

  feedResults.forEach((result, index) => {
    const spec = FEEDS[index]!;
    if (result.status === "rejected") {
      errors.push(`${spec.source} ${spec.place} did not load.`);
      return;
    }
    for (const item of result.value.items) {
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (!key || seen.has(key)) continue;
      if (!allowItem(spec, item.title, item.summary)) continue;
      seen.add(key);
      stories.push({
        title: item.title,
        url: item.url,
        source: spec.source,
        place: spec.place,
        publishedAt: item.publishedAt,
        summary: item.summary,
        scope: spec.scope,
        tier: spec.tier,
      });
    }
  });

  const selected = selectNews(stories);
  if (!selected.news.length && !selected.events.length && !weather) errors.push("No local copy loaded.");

  let stats: StatFact[] = [];
  try {
    const official = await fetchOfficialStats();
    stats = official.facts;
    errors.push(...official.errors);
  } catch {
    errors.push("Official labour and housing stats did not load.");
  }

  return {
    fetchedAt: Date.now(),
    weather,
    forecasts,
    roads: selected.roads,
    news: selected.news,
    events: selected.events,
    sports: selected.sports,
    wider: selected.wider,
    stats,
    newsStale: selected.newsStale,
    errors,
  };
}
