export type FallbackTrack = {
  id: string;
  file: string;
  title: string;
  artist: string;
  durationMs: number;
  credit: string;
  license: string;
  licenseUrl: string;
  sourceUrl: string;
};

const LICENSE = "CC BY 4.0";
const LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/";
const SOURCE = "https://incompetech.com/music/royalty-free/music.html";

function track(id: string, file: string, title: string, durationMs: number): FallbackTrack {
  return {
    id,
    file,
    title,
    artist: "Kevin MacLeod",
    durationMs,
    credit: `"${title}" by Kevin MacLeod (incompetech.com), Licensed under Creative Commons: By Attribution 4.0. Excerpt edited for length.`,
    license: LICENSE,
    licenseUrl: LICENSE_URL,
    sourceUrl: SOURCE,
  };
}

export const FALLBACK_TRACKS: FallbackTrack[] = [
  track("local-forecast", "local-forecast.mp3", "Local Forecast", 150_047),
  track("easy-lemon", "easy-lemon.mp3", "Easy Lemon", 126_407),
  track("clear-air", "clear-air.mp3", "Clear Air", 150_047),
  track("deliberate-thought", "deliberate-thought.mp3", "Deliberate Thought", 150_047),
  track("bossa-antigua", "bossa-antigua.mp3", "Bossa Antigua", 150_047),
];

export function fallbackCredits() {
  return FALLBACK_TRACKS.map((item) => ({
    title: item.title,
    artist: item.artist,
    license: item.license,
    licenseUrl: item.licenseUrl,
    credit: item.credit,
  }));
}
