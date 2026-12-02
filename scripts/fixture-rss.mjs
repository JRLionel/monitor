// 本地 RSS 夹具服务器：供端到端验证 AI 资讯采集通道（不访问外网）。
// 用法：node scripts/fixture-rss.mjs [port]
import http from "node:http";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const port = Number(process.argv[2] || 8791);
const dir = path.dirname(fileURLToPath(import.meta.url));

const routes = {
  "/news.xml": ["application/rss+xml; charset=utf-8", path.join(dir, "fixtures/news.xml")],
  "/news2.xml": ["application/rss+xml; charset=utf-8", path.join(dir, "fixtures/news2.xml")],
  "/atom.xml": ["application/atom+xml; charset=utf-8", path.join(dir, "fixtures/atom.xml")],
  "/news-local.xml": ["application/rss+xml; charset=utf-8", path.join(dir, "fixtures/news-local.xml")],
};

// 文章页夹具：用于验证「原文核验」（标题/日期/关键数字三件套）。
const TODAY = new Date().toISOString();
const THIRTY_DAYS_AGO = new Date(Date.now() - 30 * 86400000).toISOString();

function articlePage({ title, publishedDate, body }) {
  return `<!doctype html><html><head>
<meta property="og:title" content="${title}" />
<meta property="article:published_time" content="${publishedDate}" />
<title>${title}</title></head>
<body><article><h1>${title}</h1><p>${body}</p></article></body></html>`;
}

const pages = {
  "/post-verified": [
    "text/html; charset=utf-8",
    articlePage({
      title: "Fixture verification article A",
      publishedDate: TODAY,
      body: "This is the article body for verification. It contains the numbers 5.5 and 40% to match the headline.",
    }),
  ],
  "/post-date-drift": [
    "text/html; charset=utf-8",
    articlePage({
      title: "Fixture verification article B",
      publishedDate: THIRTY_DAYS_AGO,
      body: "Body text for the second fixture article with 40% mentioned.",
    }),
  ],
};

http
  .createServer((req, res) => {
    const pathname = (req.url || "").split("?")[0];
    const page = pages[pathname];
    if (page) {
      res.writeHead(200, { "content-type": page[0] });
      res.end(page[1]);
      return;
    }
    const route = routes[pathname];
    if (!route) {
      res.writeHead(404, { "content-type": "text/plain" });
      res.end("not found");
      return;
    }
    const body = readFileSync(route[1]);
    res.writeHead(200, {
      "content-type": route[0],
      etag: `"fixture-${body.length}"`,
      "last-modified": new Date(Date.UTC(2026, 11, 2, 3, 0, 0)).toUTCString(),
    });
    res.end(body);
  })
  .listen(port, "127.0.0.1", () => {
    console.log(`fixture rss server: http://127.0.0.1:${port}/news.xml (atom: /atom.xml)`);
  });
