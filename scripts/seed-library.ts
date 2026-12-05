import { readdir, readFile } from "fs/promises";
import path from "path";
import { addTrack } from "../src/lib/library";

const CREDIT = "Original song made with Suno for Okanagan Radio";
const ARTIST = "Jeff Lynch";

const CATALOG: { file: string; title: string; description: string; role: "song" | "id" }[] = [
  {
    file: "Lake Okanagan Summer v1.mp3",
    title: "Lake Okanagan Summer",
    description: "Upbeat summer folk-pop about boat days and sunsets on Lake Okanagan.",
    role: "song",
  },
  {
    file: "Ogopogo, There You Go v1.mp3",
    title: "Ogopogo, There You Go",
    description: "Playful rockabilly and surf rock about the legendary lake monster.",
    role: "song",
  },
  {
    file: "Vineyard Road v1.mp3",
    title: "Vineyard Road",
    description: "Mellow country, driving the West Kelowna and Naramata Bench wineries at golden hour.",
    role: "song",
  },
  {
    file: "Big White Morning v1.mp3",
    title: "Big White Morning",
    description: "Energetic indie rock about a powder day at Big White.",
    role: "song",
  },
  {
    file: "Lake Okanagan Summer v2.mp3",
    title: "Lake Okanagan Summer",
    description: "Upbeat summer folk-pop about boat days and sunsets on Lake Okanagan.",
    role: "song",
  },
  {
    file: "Ogopogo, There You Go v2.mp3",
    title: "Ogopogo, There You Go",
    description: "Playful rockabilly and surf rock about the legendary lake monster.",
    role: "song",
  },
  {
    file: "Vineyard Road v2.mp3",
    title: "Vineyard Road",
    description: "Mellow country, driving the West Kelowna and Naramata Bench wineries at golden hour.",
    role: "song",
  },
  {
    file: "Big White Morning v2.mp3",
    title: "Big White Morning",
    description: "Energetic indie rock about a powder day at Big White.",
    role: "song",
  },
  {
    file: "Okanagan Radio v1.mp3",
    title: "Okanagan Radio",
    description: "The station theme. It plays between segments, not in the regular song rotation.",
    role: "id",
  },
  {
    file: "Okanagan Radio v2.mp3",
    title: "Okanagan Radio",
    description: "The station theme. It plays between segments, not in the regular song rotation.",
    role: "id",
  },
];

async function walk(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else files.push(full);
  }
  return files;
}

async function main() {
  const root = process.argv[2];
  if (!root) {
    console.error("Usage: npm run seed:library -- /path/to/folder");
    process.exit(1);
  }
  const files = await walk(path.resolve(root));
  const byName = new Map(files.map((file) => [path.basename(file), file]));
  let added = 0;
  let skipped = 0;
  for (const item of CATALOG) {
    const source = byName.get(item.file);
    if (!source) {
      console.error(`Missing ${item.file}`);
      process.exitCode = 1;
      continue;
    }
    const bytes = await readFile(source);
    const result = await addTrack({
      title: item.title,
      artist: ARTIST,
      credit: CREDIT,
      description: item.description,
      bytes,
      role: item.role,
      sourceName: item.file,
    });
    if (!result.ok) {
      console.error(`${item.file}: ${result.error}`);
      process.exitCode = 1;
      continue;
    }
    if ("skipped" in result && result.skipped) {
      skipped += 1;
      console.log(`skip  ${item.file}`);
    } else {
      added += 1;
      console.log(`add   ${item.file}  ${Math.round(result.track.durationMs / 1000)}s  ${result.track.role}`);
    }
  }
  console.log(`Done. Added ${added}, already present ${skipped}.`);
}

void main();
