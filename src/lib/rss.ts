import { XMLParser } from "fast-xml-parser";

export type FeedItem = {
  title: string;
  url: string;
  publishedAt: number | null;
  summary: string;
};

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  isArray: (name) => name === "item" || name === "entry",
});

export function decodeEntities(value: string) {
  return value
    .replace(/<!\[CDATA\[|\]\]>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#0?39;/g, "'")
    .replace(/&#8217;|&rsquo;/g, "'")
    .replace(/&#8216;|&lsquo;/g, "'")
    .replace(/&#8220;|&ldquo;/g, '"')
    .replace(/&#8221;|&rdquo;/g, '"')
    .replace(/&#8211;|&ndash;/g, "-")
    .replace(/&#8212;|&mdash;/g, "-")
    .replace(/&#(\d+);/g, (_, digits: string) => {
      const code = Number(digits);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function asText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return decodeEntities(String(value));
  if (Array.isArray(value)) return asText(value[0]);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record["#text"] === "string" || typeof record["#text"] === "number") {
      return decodeEntities(String(record["#text"]));
    }
    if (typeof record["@_href"] === "string") return record["@_href"];
  }
  return "";
}

function published(value: unknown) {
  const text = asText(value);
  if (!text) return null;
  const stamp = Date.parse(text);
  return Number.isFinite(stamp) ? stamp : null;
}

function itemsFrom(parsed: unknown): unknown[] {
  if (!parsed || typeof parsed !== "object") return [];
  const root = parsed as Record<string, unknown>;
  const rss = root.rss as Record<string, unknown> | undefined;
  const channel = (rss?.channel ?? root.channel) as Record<string, unknown> | undefined;
  if (channel?.item) return Array.isArray(channel.item) ? channel.item : [channel.item];
  const feed = (root.feed ?? root) as Record<string, unknown>;
  if (feed.entry) return Array.isArray(feed.entry) ? feed.entry : [feed.entry];
  return [];
}

export function parseFeedXml(xml: string): FeedItem[] {
  const parsed = parser.parse(xml);
  const items: FeedItem[] = [];
  for (const node of itemsFrom(parsed)) {
    if (!node || typeof node !== "object") continue;
    const record = node as Record<string, unknown>;
    const title = asText(record.title);
    const url = asText(record.link) || asText(record.guid);
    if (!title || title.length < 8) continue;
    const summary = asText(record.description) || asText(record.summary) || asText(record["content:encoded"]);
    items.push({
      title,
      url,
      publishedAt: published(record.pubDate ?? record.published ?? record.updated),
      summary: summary.slice(0, 280),
    });
  }
  return items;
}
