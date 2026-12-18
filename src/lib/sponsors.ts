// Sponsor ad reads (Jeff, Dec 17 2026: "we have our first sponsor. Imagine Floors is paying us
// $20 a month to be promoted... let's include some ad reads promoting them").
//
// Short host reads, about 12 to 20 seconds, written from facts on the sponsor's own website only.
// A sponsor read takes an ordinary host-break slot once every 5 or 6 songs, so roughly two or
// three an hour. It never takes a slot that a listener voice call-in or a typed "Ask the host"
// message needs, and reads rotate through a shuffled bag so the same read is never heard twice
// in a row and every angle airs before any repeats. Each Imagine Floors read ends with a quick,
// cheeky thanks to Mark for the $20 (Jeff, Dec 17 2026), worded differently each time. To add a sponsor later, add it to SPONSORS.
import { existsSync, mkdirSync, readFileSync } from "fs";
import { rename, writeFile } from "fs/promises";
import path from "path";
import { libraryRoot } from "@/lib/library";

export type SponsorSpeaker = "host" | "cohost";
export type SponsorTurn = { speaker: SponsorSpeaker; text: string };

export type SponsorRead = {
  id: string;
  // "host" = Whiskey Neeks solo, "cohost" = J Rock solo, "duo" = both hosts.
  style: "host" | "cohost" | "duo";
  turns: SponsorTurn[];
};

export type Sponsor = {
  id: string;
  name: string;
  // Shown in /api/now while the read is on air.
  title: string;
  website: string;
  reads: SponsorRead[];
};

// Verified Dec 17, 2026 on https://www.imaginefloorandtile.com/ and /about:
// Imagine Floor & Tile Inc., locally owned and operated; showrooms in Kelowna (1415 Hunter Ct,
// Unit #7) and Penticton (300 Okanagan Ave E #101); serves the whole Okanagan Valley, Osoyoos to
// Vernon; 250-486-3900; hardwood (engineered and solid), tile, water-resistant laminate, luxury
// vinyl plank, vinyl sheet, carpet, commercial flooring; supply and installation, supply only,
// repairs, hardwood refinishing; specializes in insurance claims, renovations and new
// construction; over 30 years' experience in the insurance and flooring industries; ICC member;
// free estimates and free insurance claim consultation; full manufacturer and installation warranty.
// Jeff calls the sponsor "Imagine Floors", so that is the name said on air.
const PHONE = "two five oh, four eight six, three nine hundred";

export const SPONSORS: Sponsor[] = [
  {
    id: "imagine-floors",
    name: "Imagine Floors",
    title: "Sponsored by Imagine Floors",
    website: "https://www.imaginefloorandtile.com/",
    reads: [
      {
        id: "imagine-intro",
        style: "host",
        turns: [
          {
            speaker: "host",
            text: `Okanagan Radio is sponsored by Imagine Floors. They're locally owned and operated, with showrooms in Kelowna and Penticton, and they look after floors right across the valley, from Osoyoos to Vernon. Hardwood, tile, luxury vinyl plank, laminate and carpet. Give Imagine Floors a call at ${PHONE}. Thanks for the twenty bucks, Mark!`,
          },
        ],
      },
      {
        id: "imagine-renovation",
        style: "cohost",
        turns: [
          {
            speaker: "cohost",
            text: `Thinking about new floors? Imagine Floors does supply and installation for hardwood, tile, water-resistant laminate, luxury vinyl plank and carpet. They also do repairs and hardwood refinishing. Stop by their Kelowna showroom on Hunter Court, or call ${PHONE}. That's Imagine Floors. And thanks for the twenty, Mark.`,
          },
        ],
      },
      {
        id: "imagine-insurance",
        style: "host",
        turns: [
          {
            speaker: "host",
            text: `Dealing with water damage or an insurance claim on your floors? Imagine Floors specializes in insurance claims, and they offer free estimates and a free insurance claim consultation. They've got over thirty years of experience in the insurance and flooring business. Imagine Floors, ${PHONE}. Thanks, Mark, for the twenty bucks.`,
          },
        ],
      },
      {
        id: "imagine-duo-showrooms",
        style: "duo",
        turns: [
          { speaker: "cohost", text: "Hey, quick word from our sponsor, Imagine Floors." },
          {
            speaker: "host",
            text: "That's right. Locally owned, with showrooms in Kelowna and Penticton, and they serve the whole Okanagan.",
          },
          {
            speaker: "cohost",
            text: `Hardwood, tile, luxury vinyl, carpet, and every job comes with a full manufacturer and installation warranty. Call ${PHONE}.`,
          },
          { speaker: "host", text: "Much appreciated. Thanks for the twenty, Mark!" },
        ],
      },
      {
        id: "imagine-new-build",
        style: "cohost",
        turns: [
          {
            speaker: "cohost",
            text: `Building a new place, or working with a contractor or designer? Imagine Floors works with developers, realtors, contractors and designers on projects of any size, residential or commercial. They're at imaginefloorandtile.com, or call ${PHONE}. Imagine Floors. Thanks for the twenty bucks, Mark.`,
          },
        ],
      },
      {
        id: "imagine-duo-thanks",
        style: "duo",
        turns: [
          { speaker: "host", text: "This is Okanagan Radio, and we're brought to you by Imagine Floors." },
          {
            speaker: "cohost",
            text: "Good people to know. Supply and install, supply only, repairs, even hardwood refinishing.",
          },
          {
            speaker: "host",
            text: `And they stand by their products and their work. Imagine Floors, ${PHONE}, or online at imaginefloorandtile.com.`,
          },
          { speaker: "cohost", text: "And thanks to Mark for the twenty bucks!" },
        ],
      },
    ],
  },
];

// A sponsor read airs on a host-break slot once this many songs have played since the last one.
export const SPONSOR_EVERY_MIN_SONGS = 5;
export const SPONSOR_EVERY_MAX_SONGS = 6;
// And never sooner than this after the previous read, whatever the song count.
export const SPONSOR_MIN_GAP_MS = 18 * 60_000;

export type SponsorState = {
  songsSinceLast: number;
  // Songs to wait before the next read (5 or 6), picked fresh after each read.
  nextAfterSongs: number;
  lastAiredAt: number | null;
  lastReadId: string | null;
  // Read ids still to air in this rotation.
  bag: string[];
};

export function allReads(sponsors: Sponsor[] = SPONSORS): { sponsor: Sponsor; read: SponsorRead }[] {
  return sponsors.flatMap((sponsor) => sponsor.reads.map((read) => ({ sponsor, read })));
}

export function freshSponsorState(roll = Math.random()): SponsorState {
  return {
    songsSinceLast: 0,
    nextAfterSongs: pickTarget(roll),
    lastAiredAt: null,
    lastReadId: null,
    bag: [],
  };
}

function pickTarget(roll: number) {
  return roll < 0.5 ? SPONSOR_EVERY_MIN_SONGS : SPONSOR_EVERY_MAX_SONGS;
}

// Whether a sponsor read should take the host-break slot that starts at `at`. The caller only asks
// for ordinary host breaks: listener call-ins and typed requests are decided before this.
export function sponsorDue(state: SponsorState, at: number, sponsors: Sponsor[] = SPONSORS): boolean {
  if (allReads(sponsors).length === 0) return false;
  if (state.songsSinceLast < state.nextAfterSongs) return false;
  if (state.lastAiredAt !== null && at - state.lastAiredAt < SPONSOR_MIN_GAP_MS) return false;
  return true;
}

function shuffled(ids: string[], random: () => number) {
  const out = [...ids];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// Next read from the shuffled bag. When the bag is empty it is refilled, and the first read of the
// new bag is never the one that just aired.
export function pickSponsorRead(
  state: SponsorState,
  random: () => number = Math.random,
  sponsors: Sponsor[] = SPONSORS,
): { sponsor: Sponsor; read: SponsorRead; bag: string[] } | null {
  const reads = allReads(sponsors);
  if (reads.length === 0) return null;
  const known = new Set(reads.map((item) => item.read.id));
  let bag = state.bag.filter((id) => known.has(id));
  if (bag.length === 0) {
    bag = shuffled([...known], random);
    if (bag.length > 1 && bag[0] === state.lastReadId) {
      const swap = 1 + Math.floor(random() * (bag.length - 1));
      [bag[0], bag[swap]] = [bag[swap]!, bag[0]!];
    }
  } else if (bag.length > 1 && bag[0] === state.lastReadId) {
    [bag[0], bag[1]] = [bag[1]!, bag[0]!];
  }
  const id = bag.shift()!;
  const found = reads.find((item) => item.read.id === id)!;
  return { ...found, bag };
}

// State after a read aired at `at`.
export function afterSponsorAired(
  state: SponsorState,
  readId: string,
  bag: string[],
  at: number,
  roll = Math.random(),
): SponsorState {
  return {
    songsSinceLast: 0,
    nextAfterSongs: pickTarget(roll),
    lastAiredAt: at,
    lastReadId: readId,
    bag,
  };
}

export function sponsorScript(read: SponsorRead, hostName: string, cohostName: string): string {
  if (read.turns.length === 1) return read.turns[0]!.text;
  return read.turns.map((t) => `${t.speaker === "host" ? hostName : cohostName}: ${t.text}`).join(" ");
}

export function sponsorWords(read: SponsorRead): number {
  return read.turns.map((t) => t.text).join(" ").split(/\s+/).filter(Boolean).length;
}

function statePath() {
  return path.join(path.dirname(libraryRoot()), "sponsors.json");
}

export function loadSponsorState(): SponsorState {
  const fresh = freshSponsorState();
  try {
    const file = statePath();
    if (!existsSync(file)) return fresh;
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<SponsorState>;
    return {
      songsSinceLast:
        typeof saved.songsSinceLast === "number" && saved.songsSinceLast >= 0 ? saved.songsSinceLast : 0,
      nextAfterSongs:
        saved.nextAfterSongs === SPONSOR_EVERY_MIN_SONGS || saved.nextAfterSongs === SPONSOR_EVERY_MAX_SONGS
          ? saved.nextAfterSongs
          : fresh.nextAfterSongs,
      lastAiredAt: typeof saved.lastAiredAt === "number" && Number.isFinite(saved.lastAiredAt) ? saved.lastAiredAt : null,
      lastReadId: typeof saved.lastReadId === "string" ? saved.lastReadId : null,
      bag: Array.isArray(saved.bag) ? saved.bag.filter((id): id is string => typeof id === "string") : [],
    };
  } catch {
    return fresh;
  }
}

let chain: Promise<void> = Promise.resolve();
export function saveSponsorState(state: SponsorState) {
  const file = statePath();
  const text = JSON.stringify(state);
  chain = chain.then(async () => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      await writeFile(file + ".tmp", text);
      await rename(file + ".tmp", file);
    } catch (error) {
      console.error("[radio] could not save sponsor state", error);
    }
  });
  return chain;
}
