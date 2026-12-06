export type Story = {
  title: string;
  url: string;
  source: string;
  place: string;
  publishedAt: number | null;
  summary?: string;
  scope?: "local" | "provincial" | "national";
};

export type WeatherBrief = {
  tempC: number;
  feelsC: number;
  code: number;
  summary: string;
  windKmh: number;
  precipMm: number;
  todayMax: number;
  todayMin: number;
  precipProb: number;
  sunrise: string;
  sunset: string;
  tomorrowSummary: string;
  tomorrowMax: number;
  tomorrowMin: number;
  alerts?: { title: string; summary: string; url: string }[];
};

export type StatFact = {
  id: string;
  kind: "core" | "surprise";
  title: string;
  body: string;
  period: string;
  source: string;
  sourceUrl: string;
  releasedAt: number;
  stories: Story[];
};

export type ResearchNote = {
  source: string;
  text: string;
  url?: string;
};

export type Forecast = WeatherBrief & { place: string };

export type ContentBrief = {
  fetchedAt: number;
  weather: WeatherBrief | null;
  forecasts: Forecast[];
  roads: Story[];
  news: Story[];
  events: Story[];
  sports: Story[];
  wider: Story[];
  stats?: StatFact[];
  newsStale: boolean;
  errors: string[];
};

export type PublicTrack = {
  origin: "library" | "fallback";
  title: string;
  artist: string;
  credit: string;
  description: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
  // Present only while a library song is playing so listeners can vote on it.
  trackId?: string;
};

export type PublicSegment = {
  id: string;
  kind: "talk" | "music";
  topic: string;
  title: string;
  script: string | null;
  audioUrl: string | null;
  startTime: number;
  durationMs: number;
  track: PublicTrack | null;
  stories: { title: string; url: string; source: string }[];
  request: { name: string; text: string } | null;
};

export type PublicState = {
  stationName: string;
  hostName: string;
  city: string;
  region: string;
  serverNow: number;
  listeners: number;
  voice: "cloud" | "espeak" | "browser";
  libraryCount: number;
  segment: PublicSegment | null;
  // How far into `segment` the station is at serverNow.
  offsetMs: number;
  // How far the audio in the /stream pipe runs ahead of serverNow, in ms. Null when
  // nothing is being streamed. A player subtracts what it has buffered to know
  // which segment is actually audible.
  streamAheadMs?: number | null;
  streamStartMs?: number | null;
  // The segments scheduled after it, so players can line up the next one early.
  next: PublicSegment[];
  upNext: { title: string; topic: string; kind: string }[];
  requests: { id: string; name: string; text: string; status: "queued" | "on-air" }[];
  credits: {
    title: string;
    artist: string;
    license: string;
    licenseUrl: string;
    credit: string;
  }[];
};
