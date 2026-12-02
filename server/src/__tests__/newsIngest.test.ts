// 信源采集的纯单元测试：不访问网络、不连数据库，只用本地 RSS/Atom/RDF 字符串。
import { describe, expect, it } from 'vitest';
import { parseFeed } from '../services/news/rss.js';
import {
  identityKeyForGuid,
  identityKeyForUrl,
  normalizeUrl,
  sameOrigin,
} from '../services/news/url.js';

const RSS_2_0 = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:content="http://purl.org/rss/1.0/modules/content/"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel>
    <title>OpenAI News</title>
    <item>
      <title>OpenAI ships &amp; ships</title>
      <link>https://openai.com/news/foo/?utm_source=rss&amp;utm_medium=feed</link>
      <description><![CDATA[<p>Hello <b>world</b></p>]]></description>
      <content:encoded><![CDATA[<p>Full <i>story</i> text.</p>]]></content:encoded>
      <dc:creator>Jane Doe</dc:creator>
      <pubDate>Wed, 25 Nov 2025 09:00:00 GMT</pubDate>
      <guid isPermaLink="false">abc-123</guid>
    </item>
  </channel>
</rss>`;

const ATOM = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>Example Atom</title>
  <entry>
    <title>Atom 条目</title>
    <link rel="self" href="https://example.com/feed.xml"/>
    <link rel="alternate" href="https://example.com/posts/1"/>
    <summary type="html">&lt;p&gt;摘要 &amp;amp; 更多&lt;/p&gt;</summary>
    <content type="html">&lt;p&gt;正文&lt;/p&gt;</content>
    <author><name>Atom Author</name></author>
    <published>2025-11-26T08:00:00Z</published>
    <updated>2025-11-27T08:00:00Z</updated>
    <id>tag:example.com,2025:1</id>
  </entry>
</feed>`;

const RDF = `<?xml version="1.0"?>
<rdf:RDF
  xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
  xmlns="http://purl.org/rss/1.0/"
  xmlns:dc="http://purl.org/dc/elements/1.1/">
  <channel rdf:about="https://example.com/feed">
    <title>RDF Feed</title>
    <link>https://example.com</link>
  </channel>
  <item rdf:about="https://example.com/rdf/1">
    <title>RDF 条目</title>
    <link>https://example.com/rdf/1</link>
    <description>RDF 摘要</description>
    <dc:date>2025-11-24T10:00:00+08:00</dc:date>
  </item>
</rdf:RDF>`;

function rssWithItem(itemBody: string): string {
  return `<rss version="2.0"><channel><item>${itemBody}</item></channel></rss>`;
}

describe('normalizeUrl', () => {
  it('小写主机、去 www、http→https、去追踪参数/片段/尾斜杠并排序参数', () => {
    expect(
      normalizeUrl(
        'HTTP://WWW.Example.COM:80/Path/Article/?utm_source=x&b=2&a=1&fbclid=abc&spm=1.2#section'
      )
    ).toBe('https://example.com/Path/Article?a=1&b=2');
  });

  it('根路径与重复尾斜杠归一', () => {
    expect(normalizeUrl('https://example.com/')).toBe('https://example.com');
    expect(normalizeUrl('https://example.com/news//')).toBe('https://example.com/news');
  });

  it('非法或非 http(s) 链接返回 null', () => {
    expect(normalizeUrl('')).toBeNull();
    expect(normalizeUrl('not a url')).toBeNull();
    expect(normalizeUrl('mailto:someone@example.com')).toBeNull();
    expect(normalizeUrl('/relative/path')).toBeNull();
  });
});

describe('identityKeyForUrl / identityKeyForGuid', () => {
  it('同一文章的不同追踪参数得到同一个身份键', () => {
    const key = identityKeyForUrl('https://www.example.com/posts/1/?utm_source=rss');
    expect(key).toMatch(/^url:[0-9a-f]{32}$/);
    expect(identityKeyForUrl('http://example.com/posts/1')).toBe(key);
  });

  it('不同路径得到不同身份键', () => {
    expect(identityKeyForUrl('https://example.com/posts/1')).not.toBe(
      identityKeyForUrl('https://example.com/posts/2')
    );
  });

  it('非法链接没有身份键；guid 键不截断且带 guid: 前缀', () => {
    expect(identityKeyForUrl('not a url')).toBeNull();
    expect(identityKeyForGuid('abc-123')).toMatch(/^guid:[0-9a-f]{64}$/);
    expect(identityKeyForGuid('abc-123')).not.toBe(identityKeyForGuid('abc-124'));
    expect(identityKeyForGuid('')).toBeNull();
  });
});

describe('sameOrigin', () => {
  it('忽略 www / 协议差异，比较 host', () => {
    expect(sameOrigin('https://www.example.com/a', 'http://example.com/b?utm_source=x')).toBe(true);
    expect(sameOrigin('https://example.com/a', 'https://blog.example.com/a')).toBe(false);
    expect(sameOrigin('not a url', 'https://example.com')).toBe(false);
  });
});

describe('parseFeed：RSS 2.0', () => {
  it('解析标题、链接、摘要、正文、作者与 GMT 时间', () => {
    const items = parseFeed(RSS_2_0);
    expect(items).toHaveLength(1);

    const [item] = items;
    expect(item.title).toBe('OpenAI ships & ships');
    expect(item.url).toBe('https://openai.com/news/foo/?utm_source=rss&utm_medium=feed');
    expect(item.identityKey).toBe(
      identityKeyForUrl('https://openai.com/news/foo/?utm_source=rss&utm_medium=feed')
    );
    expect(item.summary).toBe('Hello world');
    expect(item.content).toBe('Full story text.');
    expect(item.author).toBe('Jane Doe');
    expect(item.publicationTime).toBe('datetime');
    expect(item.publishedAt?.toISOString()).toBe('2025-11-25T09:00:00.000Z');
  });

  it('缺标题或链接（也没有 guid）的条目跳过', () => {
    const xml = `<rss version="2.0"><channel>
      <item><title>只有标题</title></item>
      <item><link>https://example.com/no-title</link></item>
      <item><title>有效</title><link>https://example.com/ok</link></item>
    </channel></rss>`;
    const items = parseFeed(xml);
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe('https://example.com/ok');
  });

  it('没有 link 时退回 guid 派生身份键', () => {
    const items = parseFeed(rssWithItem('<title>无链接</title><guid>abc-123</guid>'));
    expect(items).toHaveLength(1);
    expect(items[0].url).toBe('abc-123');
    expect(items[0].identityKey).toBe(identityKeyForGuid('abc-123'));
  });

  it('同一文档内归一化后重复的条目只保留一条', () => {
    const xml = `<rss version="2.0"><channel>
      <item><title>A</title><link>https://example.com/p/1?utm_source=a</link></item>
      <item><title>A again</title><link>http://www.example.com/p/1/</link></item>
    </channel></rss>`;
    expect(parseFeed(xml)).toHaveLength(1);
  });

  it('空内容返回空数组', () => {
    expect(parseFeed('')).toEqual([]);
    expect(parseFeed('<rss></rss>')).toEqual([]);
  });
});

describe('parseFeed：Atom', () => {
  it('取 link[rel=alternate]，解析 summary/published/author', () => {
    const items = parseFeed(ATOM);
    expect(items).toHaveLength(1);

    const [item] = items;
    expect(item.title).toBe('Atom 条目');
    expect(item.url).toBe('https://example.com/posts/1');
    expect(item.identityKey).toBe(identityKeyForUrl('https://example.com/posts/1'));
    expect(item.summary).toBe('摘要 & 更多');
    expect(item.content).toBe('正文');
    expect(item.author).toBe('Atom Author');
    // published 优先于 updated
    expect(item.publishedAt?.toISOString()).toBe('2025-11-26T08:00:00.000Z');
    expect(item.publicationTime).toBe('datetime');
  });
});

describe('parseFeed：RDF (RSS 1.0)', () => {
  it('解析带偏移的 dc:date', () => {
    const items = parseFeed(RDF);
    expect(items).toHaveLength(1);

    const [item] = items;
    expect(item.title).toBe('RDF 条目');
    expect(item.url).toBe('https://example.com/rdf/1');
    expect(item.summary).toBe('RDF 摘要');
    expect(item.publishedAt?.toISOString()).toBe('2025-11-24T02:00:00.000Z');
    expect(item.publicationTime).toBe('datetime');
  });
});

describe('parseFeed：日期时区', () => {
  it('显式 GMT 时区按 Date.parse 读，不受运行机器时区影响', () => {
    const items = parseFeed(
      rssWithItem(
        '<title>GMT</title><link>https://example.com/gmt</link><pubDate>Wed, 25 Nov 2025 09:00:00 GMT</pubDate>'
      )
    );
    expect(items[0].publishedAt?.toISOString()).toBe('2025-11-25T09:00:00.000Z');
  });

  it('无时区的日期+时间按源偏移 +08:00 读', () => {
    const items = parseFeed(
      rssWithItem(
        '<title>无时区</title><link>https://example.com/no-zone</link><pubDate>2025-11-25 09:00:00</pubDate>'
      )
    );
    expect(items[0].publishedAt?.toISOString()).toBe('2025-11-25T01:00:00.000Z');
    expect(items[0].publicationTime).toBe('datetime');
  });

  it('纯日期按源偏移的 0 点落成时刻，publicationTime=date', () => {
    const items = parseFeed(
      rssWithItem('<title>纯日期</title><link>https://example.com/day</link><pubDate>2025-11-25</pubDate>')
    );
    expect(items[0].publishedAt?.toISOString()).toBe('2025-11-24T16:00:00.000Z');
    expect(items[0].publicationTime).toBe('date');
  });

  it('可配置 publishedAtUtcOffset（-05:00）', () => {
    const items = parseFeed(
      rssWithItem(
        '<title>纽约时间</title><link>https://example.com/ny</link><pubDate>2025-11-25 09:30:00</pubDate>'
      ),
      { publishedAtUtcOffset: '-05:00' }
    );
    expect(items[0].publishedAt?.toISOString()).toBe('2025-11-25T14:30:00.000Z');
  });

  it('无法解析的时间不猜测，publishedAt 为 null', () => {
    const items = parseFeed(
      rssWithItem('<title>坏时间</title><link>https://example.com/bad</link><pubDate>昨天下午</pubDate>')
    );
    expect(items[0].publishedAt).toBeNull();
    expect(items[0].publicationTime).toBeUndefined();
  });
});
