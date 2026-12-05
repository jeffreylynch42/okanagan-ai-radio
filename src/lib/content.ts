import type { AppConfig } from "@/lib/config";
import { loadConfig } from "@/lib/config";
import { parseFeedXml } from "@/lib/rss";
import type { ContentBrief, Story, WeatherBrief } from "@/lib/types";
import { describeWeatherCode } from "@/lib/weather-codes";

const LOCAL_RE =
  /kelowna|west kelowna|westbank|peachland|lake country|okanagan|vernon|penticton|summerland|osoyoos|oliver|rutland|big white|rockets|ubco|knox|winfield|naramata/i;
const EVENT_RE =
  /\b(festival|market|concert|tickets|fireworks|parade|tournament|game|exhibition|theatre|theater|fair|marathon|gala|fundraiser|comedy|rodeo|regatta|workshop|new year|ring in|live music|playoffs?|season opener)\b/i;
const SPORTS_RE = /rocket|kelowna|okanagan|whl|penticton|vernon|west kelowna/i;

type FeedSpec = {
  url: string;
  source: string;
  place: string;
  tier: "kelowna" | "nearby" | "valley" | "sports" | "filtered";
};

const FEEDS: FeedSpec[] = [
  { url: "https://www.castanet.net/rss/page-1.xml", source: "Castanet", place: "Kelowna", tier: "kelowna" },
  { url: "https://www.castanet.net/rss/page-101.xml", source: "Castanet", place: "West Kelowna", tier: "nearby" },
  { url: "https://www.castanet.net/rss/page-86.xml", source: "Castanet", place: "Peachland", tier: "nearby" },
  { url: "https://www.kelownacapnews.com/feed/", source: "Kelowna Capital News", place: "Kelowna", tier: "filtered" },
  { url: "https://www.castanet.net/rss/page-2.xml", source: "Castanet", place: "Vernon", tier: "valley" },
  { url: "https://www.castanet.net/rss/page-21.xml", source: "Castanet", place: "Penticton", tier: "valley" },
  { url: "https://www.castanet.net/rss/page-7.xml", source: "Castanet Sports", place: "Kelowna", tier: "sports" },
  {
    url: "https://rss.cbc.ca/lineup/canada-britishcolumbia.xml",
    source: "CBC British Columbia",
    place: "B.C.",
    tier: "filtered",
  },
];

const HOUR = 60 * 60 * 1000;

function num(value: unknown) {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

async function fetchText(url: string) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": "OkanaganAIRadio/1.0 (personal friends station)",
      Accept: "application/rss+xml, application/xml, application/json, text/xml, */*",
    },
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.text();
}

function tierRank(tier: FeedSpec["tier"]) {
  if (tier === "kelowna") return 0;
  if (tier === "nearby") return 1;
  if (tier === "sports") return 2;
  if (tier === "valley") return 3;
  return 4;
}

function allowItem(spec: FeedSpec, title: string, summary: string) {
  if (spec.tier === "filtered") return LOCAL_RE.test(`${title} ${summary}`);
  if (spec.tier === "sports") return SPORTS_RE.test(`${title} ${summary}`);
  return true;
}

async function fetchWeather(config: AppConfig): Promise<WeatherBrief> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", String(config.latitude));
  url.searchParams.set("longitude", String(config.longitude));
  url.searchParams.set("timezone", config.timezone);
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
  const payload = (await fetchText(url.toString()).then((body) => JSON.parse(body))) as {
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
  };
}

export function emptyBrief(error?: string): ContentBrief {
  return {
    fetchedAt: Date.now(),
    weather: null,
    news: [],
    events: [],
    newsStale: false,
    errors: error ? [error] : [],
  };
}

export async function fetchBrief(config = loadConfig()): Promise<ContentBrief> {
  const errors: string[] = [];
  const stories: (Story & { tier: FeedSpec["tier"] })[] = [];
  const seen = new Set<string>();

  const [weatherResult, ...feedResults] = await Promise.allSettled([
    fetchWeather(config),
    ...FEEDS.map(async (spec) => {
      const xml = await fetchText(spec.url);
      return { spec, items: parseFeedXml(xml) };
    }),
  ]);

  let weather: WeatherBrief | null = null;
  if (weatherResult.status === "fulfilled") weather = weatherResult.value;
  else errors.push("Weather did not load.");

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
        tier: spec.tier,
      });
    }
  });

  const now = Date.now();
  const fresh = stories.filter((story) => story.publishedAt == null || now - story.publishedAt <= 72 * HOUR);
  const week = stories.filter((story) => story.publishedAt == null || now - story.publishedAt <= 7 * 24 * HOUR);
  const pool = fresh.length >= 2 ? fresh : week;
  const newsStale = fresh.length < 2 && week.length > 0;

  const ranked = pool.slice().sort((a, b) => {
    const tier = tierRank(a.tier) - tierRank(b.tier);
    if (tier !== 0) return tier;
    return (b.publishedAt ?? 0) - (a.publishedAt ?? 0);
  });

  const toStory = (story: Story & { tier: FeedSpec["tier"] }): Story => ({
    title: story.title,
    url: story.url,
    source: story.source,
    place: story.place,
    publishedAt: story.publishedAt,
  });

  const events = ranked
    .filter((story) => EVENT_RE.test(story.title))
    .sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0))
    .slice(0, 3)
    .map(toStory);

  const eventKeys = new Set(events.map((event) => event.title));
  const news = ranked
    .filter((story) => !eventKeys.has(story.title) && story.tier !== "sports")
    .slice(0, 3)
    .map(toStory);

  if (!news.length && !events.length && !weather) errors.push("No local copy loaded.");

  return { fetchedAt: Date.now(), weather, news, events, newsStale, errors };
}
