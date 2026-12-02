// 热点雷达候选池：只读「今日动态（SourceItem）」与「今日公众号文章（WechatArticle）」，
// 产出统一候选供巡检按关键词做预匹配与 AI 分析。本模块不调用 AI、不写库。

import { prisma } from '../../db.js';
import { beijingDateString, beijingDayWindow } from '../insight/heuristics.js';
import { identityKeyForUrl } from '../news/url.js';

export interface RadarCandidate {
  /** 稳定来源标识：news:<slug> | wechat:<accountId> */
  sourceKey: string;
  /** 来源可读名称，用于简报与前端展示 */
  sourceName: string;
  sourceType: 'news' | 'wechat';
  /** 原始条目 ID：SourceItem.id | WechatArticle.id */
  sourceId: string;
  /** 来源分级（动态有，公众号无） */
  tier: string | null;
  title: string;
  /** 供 AI 分析的完整文本 */
  content: string;
  /** 落库到 Hotspot.content 的正文片段 */
  snippet: string;
  url: string;
  publishedAt: Date | null;
  author: string | null;
  score: number | null;
}

export interface TodayCandidatePool {
  items: RadarCandidate[];
  stats: { news: number; wechat: number; deduped: number };
}

function joinText(parts: Array<string | null | undefined>): string {
  return parts
    .map(part => String(part ?? '').trim())
    .filter(Boolean)
    .join('\n');
}

/**
 * 加载北京时间「今日」已更新的动态与公众号条目。
 * 时间窗口为 [今日 00:00, now]；publishedAt 为空时回落到 createdAt。
 */
export async function loadTodayCandidatePool(now: Date = new Date()): Promise<TodayCandidatePool> {
  const { start } = beijingDayWindow(beijingDateString(now));
  const window = {
    OR: [
      { publishedAt: { gte: start, lte: now } },
      { publishedAt: null, createdAt: { gte: start, lte: now } },
    ],
  };

  const [newsRows, wechatRows] = await Promise.all([
    prisma.sourceItem.findMany({
      where: {
        status: 'scored',
        backfill: false,
        ...window,
      },
      include: { source: { select: { slug: true, name: true, tier: true } } },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.wechatArticle.findMany({
      where: window,
      include: { account: { select: { id: true, name: true } } },
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    }),
  ]);

  const items: RadarCandidate[] = [];
  const seen = new Set<string>();
  let deduped = 0;

  // 先放动态：动态已有 AI 判定与更完整正文，同 URL 时优先保留动态。
  for (const row of newsRows) {
    const identity = identityKeyForUrl(row.url) ?? row.url;
    if (seen.has(identity)) {
      deduped += 1;
      continue;
    }
    seen.add(identity);

    const aiText = joinText([row.title, row.titleZh, row.summary, row.summaryZh, row.content]);
    const snippet = row.content || row.summaryZh || row.summary || row.title;
    items.push({
      sourceKey: `news:${row.source.slug}`,
      sourceName: row.source.name,
      sourceType: 'news',
      sourceId: row.id,
      tier: row.source.tier,
      title: row.title,
      content: aiText || row.title,
      snippet,
      url: row.url,
      publishedAt: row.publishedAt,
      author: row.author,
      score: row.score,
    });
  }

  for (const row of wechatRows) {
    const identity = identityKeyForUrl(row.url) ?? row.url;
    if (seen.has(identity)) {
      deduped += 1;
      continue;
    }
    seen.add(identity);

    const aiText = joinText([row.title, row.digest]);
    items.push({
      sourceKey: `wechat:${row.account.id}`,
      sourceName: row.account.name,
      sourceType: 'wechat',
      sourceId: row.id,
      tier: null,
      title: row.title,
      content: aiText || row.title,
      snippet: row.digest || row.title,
      url: row.url,
      publishedAt: row.publishedAt,
      author: row.author,
      score: null,
    });
  }

  return {
    items,
    stats: { news: newsRows.length, wechat: wechatRows.length, deduped },
  };
}
