export function songFamily(title: string) {
  let text = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['’]/g, "");

  const suffixes = [
    /\s*[(\[]\s*v(?:er(?:sion)?)?\.?\s*\d+\s*[)\]]\s*$/i,
    /\s*[(\[]\s*(?:alt(?:ernate)?|remix|rmx|acoustic|radio\s*edit|remaster(?:ed)?|extended(?:\s*mix)?)\s*[)\]]\s*$/i,
    /\s*[(\[]\s*\d+\s*[)\]]\s*$/i,
    /\s*[-–—:,]\s*v(?:er(?:sion)?)?\.?\s*\d+\s*$/i,
    /\s+v(?:er(?:sion)?)?\.?\s*\d+\s*$/i,
    /\s+remix(?:\s*\d+)?\s*$/i,
    /\s+(?:alt(?:ernate)?(?:\s*version)?|acoustic|radio\s*edit|remaster(?:ed)?)\s*$/i,
  ];

  let previous = "";
  while (text !== previous) {
    previous = text;
    for (const pattern of suffixes) text = text.replace(pattern, "");
  }

  return text.replace(/[^a-z0-9]+/g, " ").trim();
}

export function familySpacing(trackCount: number, familyCount: number) {
  if (trackCount <= 1 || familyCount <= 1) return 0;
  const half = Math.max(2, Math.ceil(trackCount / 2));
  return Math.min(half, familyCount - 1, trackCount - 1);
}

export function chooseTrackIndex(
  tracks: { title: string }[],
  startIndex: number,
  recentFamilies: string[],
) {
  if (!tracks.length) return 0;
  const families = tracks.map((track) => songFamily(track.title));
  const unique = new Set(families).size;
  const spacing = familySpacing(tracks.length, unique);
  const blocked = new Set(recentFamilies.slice(-spacing));
  const count = tracks.length;
  const start = ((startIndex % count) + count) % count;

  for (let step = 0; step < count; step += 1) {
    const index = (start + step) % count;
    if (!blocked.has(families[index]!)) return index;
  }

  const last = recentFamilies.at(-1);
  for (let step = 0; step < count; step += 1) {
    const index = (start + step) % count;
    if (families[index] !== last) return index;
  }

  return start;
}
