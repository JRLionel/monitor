import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * 巡检配额回归测试
 *
 * 背景：热点雷达改为从「今日动态 + 公众号」候选池取数后，配额必须按“实际送 AI 的条数”计，
 * 避免今日候选过多时一次巡检把 AI 配额打满。
 */

const analyzed: string[] = [];

let keywords: Array<{ id: string; text: string }> = [];
let newsItems: any[] = [];
let wechatItems: any[] = [];

function makeNewsItems(count: number, prefix = 'news') {
  return Array.from({ length: count }, (_, i) => ({
    id: `${prefix}-${i}`,
    url: `https://example.com/${prefix}/${i}`,
    title: `${prefix}-${i}`,
    titleZh: null,
    summary: null,
    summaryZh: null,
    content: 'Claude content',
    author: null,
    publishedAt: new Date(),
    score: 50,
    source: { slug: 'rss-test', name: 'Test Feed', tier: 'T2' },
  }));
}

function makeWechatItems(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: `wechat-${i}`,
    url: `https://example.com/wechat/${i}`,
    title: `wechat-${i}`,
    digest: 'Claude content',
    author: null,
    publishedAt: new Date(),
    account: { id: 'acct-1', name: 'Test MP' },
  }));
}

vi.mock('../db.js', () => ({
  prisma: {
    keyword: { findMany: async () => keywords },
    sourceItem: { findMany: async () => newsItems },
    wechatArticle: { findMany: async () => wechatItems },
    hotspot: {
      findFirst: async () => null,
      // 本测试中所有内容都会被过滤，不应发生入库
      create: async () => {
        throw new Error('unexpected hotspot.create');
      },
    },
    notification: { create: async () => ({}) },
  },
}));

vi.mock('../services/ai.js', () => ({
  expandKeyword: async (keyword: string) => [keyword],
  preMatchKeyword: (text: string, expandedKeywords: string[]) => {
    const lower = text.toLowerCase();
    const matchedTerms = expandedKeywords.filter(keyword => lower.includes(keyword.toLowerCase()));
    return { matched: matchedTerms.length > 0, matchedTerms };
  },
  analyzeContent: async (text: string) => {
    analyzed.push(text);
    // 低相关性 → 全部被过滤，不触发入库
    return {
      isReal: true,
      relevance: 10,
      relevanceReason: 'low',
      keywordMentioned: false,
      importance: 'low',
      summary: '',
    };
  },
  summarizeScanDigest: async () => ({
    subject: 'test',
    overview: '',
    topics: [],
    watchlist: '',
    generatedBy: 'fallback',
  }),
}));

vi.mock('../services/email.js', () => ({ sendScanDigestEmail: async () => true }));

const { runHotspotCheck } = await import('../jobs/hotspotChecker.js');

const fakeServer = { to: () => ({ emit: () => {} }), emit: () => {} } as any;

describe('巡检配额（回归）', () => {
  beforeEach(() => {
    analyzed.length = 0;
    keywords = [{ id: 'k1', text: 'Claude' }];
    newsItems = [];
    wechatItems = [];
  });

  it('单关键词命中超过 20 条时，AI 分析次数不超过 20', async () => {
    newsItems = makeNewsItems(30);
    await runHotspotCheck(fakeServer);
    expect(analyzed).toHaveLength(20);
  }, 20000);

  it('动态与公众号候选共用同一关键词配额', async () => {
    newsItems = makeNewsItems(15, 'news');
    wechatItems = makeWechatItems(15);
    await runHotspotCheck(fakeServer);
    expect(analyzed).toHaveLength(20);
  }, 20000);

  it('多关键词共享单轮 80 条全局配额', async () => {
    keywords = Array.from({ length: 6 }, (_, i) => ({ id: `k${i}`, text: 'Claude' }));
    newsItems = makeNewsItems(30);
    await runHotspotCheck(fakeServer);
    expect(analyzed).toHaveLength(80);
  }, 20000);

  it('未命中关键词的候选不触发 AI', async () => {
    newsItems = [
      ...makeNewsItems(3, 'related'),
      {
        ...makeNewsItems(1, 'unrelated')[0],
        title: 'unrelated-title',
        content: 'completely different topic',
      },
    ];
    await runHotspotCheck(fakeServer);
    expect(analyzed).toHaveLength(3);
  }, 20000);
});
