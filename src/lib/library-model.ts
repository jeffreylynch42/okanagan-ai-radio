export type LibraryRole = "song" | "id";

export type LibraryTrack = {
  id: string;
  title: string;
  artist: string;
  credit: string;
  description: string;
  filename: string;
  durationMs: number;
  bytes: number;
  createdAt: number;
  /** Station IDs play between segments. Everything else is a song. */
  role?: LibraryRole;
  /** Original filename, used so a seed can be run twice without duplicating. */
  sourceName?: string;
};

export function trackRole(track: { role?: string }): LibraryRole {
  return track.role === "id" ? "id" : "song";
}

export const MAX_TRACK_BYTES = 20 * 1024 * 1024;
export const MAX_TRACKS = 80;

export function cleanField(value: string) {
  return value
    .replace(/[<>]/g, "")
    .replace(/[\u0000-\u001f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function validateTrackFields(input: {
  title: string;
  artist: string;
  credit: string;
  description: string;
}):
  | { ok: true; value: { title: string; artist: string; credit: string; description: string } }
  | { ok: false; error: string } {
  const title = cleanField(input.title);
  const artist = cleanField(input.artist);
  const credit = cleanField(input.credit);
  const description = cleanField(input.description);
  if (!title) return { ok: false, error: "A title is required." };
  if (title.length > 80) return { ok: false, error: "Keep the title under 80 characters." };
  if (artist.length > 80) return { ok: false, error: "Keep the artist under 80 characters." };
  if (credit.length > 80) return { ok: false, error: "Keep the credit under 80 characters." };
  if (description.length > 280) {
    return { ok: false, error: "Keep the description under 280 characters. The host reads it aloud." };
  }
  return { ok: true, value: { title, artist, credit, description } };
}

export function looksLikeMp3(bytes: Uint8Array) {
  if (bytes.byteLength < 64) return false;
  if (bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) return true;
  return bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0;
}

export function moveTrackOrder<T extends { id: string; role?: string }>(
  tracks: T[],
  id: string,
  direction: "up" | "down",
) {
  const index = tracks.findIndex((track) => track.id === id);
  if (index < 0) return null;
  const nextIndex = direction === "up" ? index - 1 : index + 1;
  if (nextIndex < 0 || nextIndex >= tracks.length) return null;
  if (trackRole(tracks[index]!) !== trackRole(tracks[nextIndex]!)) return null;
  const copy = tracks.slice();
  const [item] = copy.splice(index, 1);
  copy.splice(nextIndex, 0, item!);
  return copy;
}

export function safeTrackFilename(id: string) {
  if (!/^[a-f0-9-]{36}$/i.test(id)) return null;
  return `${id}.mp3`;
}
