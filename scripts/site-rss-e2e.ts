import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { COMPARE_COLLECTION } from "../apps/auth-api/src/lib/compare";
import { contentRssResponse } from "../apps/auth-api/src/server/content-feed";

const collection = {
  ...COMPARE_COLLECTION,
  articles: [
    {
      slug: "new-comparison",
      title: "New comparison",
      description: "A newer article.",
      publishedAt: "2026-10-23",
      author: "OpenBot",
    },
    {
      slug: "edited-comparison",
      title: "Edited comparison",
      description: "An older article with new information.",
      publishedAt: "2026-10-22",
      updatedAt: "2026-11-29",
      author: "OpenBot",
    },
  ],
};
const published = "Fri, 23 Oct 2026 00:00:00 GMT";
const edited = "Sun, 29 Nov 2026 00:00:00 GMT";
const output = join(import.meta.dirname, "../.openbot-build/site-rss-e2e");
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const path = new URL(request.url).pathname;
    if (path !== "/compare/rss.xml") return new Response(null, { status: 404 });
    return contentRssResponse(collection);
  },
});

try {
  const response = await fetch(new URL("/compare/rss.xml", server.url));
  const feed = await response.text();
  const report = {
    status: response.status,
    contentType: response.headers.get("Content-Type"),
    lastBuildDate: feed.match(/<lastBuildDate>([^<]+)<\/lastBuildDate>/u)?.[1],
    firstItemPubDate: feed.match(/<pubDate>([^<]+)<\/pubDate>/u)?.[1],
  };
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
  assert.equal(report.status, 200);
  assert.equal(report.contentType, "application/rss+xml; charset=utf-8");
  assert.equal(report.lastBuildDate, edited, "Editing an article updates the feed build date.");
  assert.equal(report.firstItemPubDate, published, "The original publication date stays unchanged.");
} finally {
  server.stop(true);
}
