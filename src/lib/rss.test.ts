import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseFeedXml } from "./rss";

describe("rss", () => {
  it("reads a Castanet-style item", () => {
    const items = parseFeedXml(`<?xml version="1.0"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[New Year's at Revelry in Kelowna]]></title>
          <link>https://www.castanet.net/news/example</link>
          <pubDate>Fri, 04 Dec 2026 19:00:00 PDT</pubDate>
          <description>Planning is underway &amp; the night runs late.</description>
        </item>
      </channel></rss>`);
    assert.equal(items.length, 1);
    assert.equal(items[0]?.title, "New Year's at Revelry in Kelowna");
    assert.equal(items[0]?.url, "https://www.castanet.net/news/example");
    assert.match(items[0]?.summary ?? "", /Planning is underway & the night/);
    assert.ok(items[0]?.publishedAt);
  });

  it("reads an RSS 1.0 Bank of Canada item", () => {
    const items = parseFeedXml(`<?xml version="1.0"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <channel rdf:about="https://www.bankofcanada.ca/content_type/press-releases/feed/">
          <title>Press Releases - Bank of Canada</title>
        </channel>
        <item rdf:about="https://www.bankofcanada.ca/2026/10/fad-press-release-2026-10-28/">
          <title>Bank of Canada raises the policy rate by 25 basis points to 2½%</title>
          <link>https://www.bankofcanada.ca/2026/10/fad-press-release-2026-10-28/</link>
          <description>The Bank raised its target for the overnight rate to 2.5 percent.</description>
          <dc:date>2026-11-05T16:00:19+00:00</dc:date>
        </item>
      </rdf:RDF>`);
    assert.equal(items.length, 1);
    assert.match(items[0]?.title ?? "", /policy rate/);
    assert.equal(items[0]?.url, "https://www.bankofcanada.ca/2026/10/fad-press-release-2026-10-28/");
    assert.ok(items[0]?.publishedAt);
    assert.match(items[0]?.summary ?? "", /2.5 percent/);
  });
});
