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
});
