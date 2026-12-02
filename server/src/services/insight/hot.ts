// 热点榜：把近 7 天已判定条目按「同一事件」跨源聚类，写入 SourceEvent 并计算热度。
//
// 聚类规则（快路径 → 跨语言桥接 → 粗召回 + AI 复核）：
// 1. 快路径：两两 title+summary 的 hybridSimilarity ≥ 0.55 且无数字冲突 → 直接 union（不调模型）；
// 2. 跨语言（中/英）同题：共享版本号/专名 + 48h 内桥接；
// 3. 其余候选：粗召回（标题相似度 ≥0.30 或共享强 token）挑出可能同题的对，
//    批量送 AI 复核（relations.judgeEventPairs），确认 same 才 union。真实同题报道的
//    字面相似度只有 0.14–0.36，单靠阈值会漏掉绝大多数跨源事件。
// 簇内至少 2 条、且来自至少 2 个不同信源才算一个事件。
// 热度 = (独立来源数 × 10 + min(条目数, 5) × 2) × 24h 半衰（见 heuristics.computeHeat）。
// 重跑幂等：优先复用成员已有的 eventId，避免每次都重建事件；本轮没有命中的旧事件会被清理。

import { prisma } from '../../db.js';
import type { HotEventDTO } from '../news/types.js';
import {
  EVENT_SIMILARITY_THRESHOLD,
  computeHeat,
  eventRecallScore,
  isCrossLanguageSameEvent,
  hasDistinctiveSharedToken,
  isEventRecallCandidate,
  shouldAcceptSameDecision,
  isSameEventText,
} from './heuristics.js';
import {
  EVENT_REVIEW_MAX_PAIRS,
  judgeEventPairs,
  pairKeyFor,
  type EventPair,
} from './relations.js';

const DAY_MS = 86_400_000;
/** 聚类窗口（天）。 */
const CLUSTER_WINDOW_DAYS = 7;
/** 单次聚类最多取多少条目，避免 O(n²) 相似度计算把一次任务拖太久。 */
const MAX_CLUSTER_ITEMS = 500;

export interface ClusterEventsResult {
  events: number;
  items: number;
}

function memberTime(item: { publishedAt: Date | null; createdAt: Date }): Date {
  return item.publishedAt ?? item.createdAt;
}

function clusterText(item: { title: string; summary: string | null }): string {
  return `${item.title} ${item.summary ?? ''}`.trim();
}

interface UnionFind {
  find(index: number): number;
  union(a: number, b: number): void;
}

function createUnionFind(size: number): UnionFind {
  const parent = Array.from({ length: size }, (_, index) => index);

  const find = (index: number): number => {
    let root = index;
    while (parent[root] !== root) root = parent[root];
    let cursor = index;
    while (parent[cursor] !== cursor) {
      const next = parent[cursor];
      parent[cursor] = root;
      cursor = next;
    }
    return root;
  };

  const union = (a: number, b: number): void => {
    const rootA = find(a);
    const rootB = find(b);
    if (rootA !== rootB) parent[rootB] = rootA;
  };

  return { find, union };
}

/** 事件代表条目：分数最高优先，同分取发布/创建时间最早的一条。 */
function pickRepresentative<T extends { score: number | null; publishedAt: Date | null; createdAt: Date }>(
  members: T[]
): T {
  return [...members].sort((a, b) => {
    const scoreDiff = (b.score ?? 0) - (a.score ?? 0);
    if (scoreDiff !== 0) return scoreDiff;
    return memberTime(a).getTime() - memberTime(b).getTime();
  })[0];
}

/** 代表标题优先用中文标题，缺失时退回原文标题。 */
function representativeTitle(item: {
  title: string;
  titleZh: string | null;
}): string {
  const titleZh = (item.titleZh ?? '').trim();
  return titleZh || item.title;
}

/**
 * 对近 7 天已判定条目做事件聚类，创建/更新 SourceEvent 并回填 item.eventId。
 * 返回本轮落库的事件数与命中的条目数。
 */
export async function clusterEvents(): Promise<ClusterEventsResult> {
  const now = new Date();
  const since = new Date(now.getTime() - CLUSTER_WINDOW_DAYS * DAY_MS);

  const items = await prisma.sourceItem.findMany({
    where: {
      status: 'scored',
      backfill: false,
      source: { participationMode: { in: ['editorial', 'hot_signal'] } },
      OR: [
        { publishedAt: { gte: since } },
        { publishedAt: null, createdAt: { gte: since } },
      ],
    },
    orderBy: { createdAt: 'desc' },
    take: MAX_CLUSTER_ITEMS,
    select: {
      id: true,
      sourceId: true,
      title: true,
      titleZh: true,
      summary: true,
      score: true,
      publishedAt: true,
      createdAt: true,
      eventId: true,
    },
  });

  if (items.length <= 1) {
    // 没有可成簇的条目：清掉旧事件，保证重跑后热榜与当前数据一致
    await prisma.sourceEvent.deleteMany({});
    return { events: 0, items: 0 };
  }

  const texts = items.map(clusterText);
  // 跨语言桥接只用原始标题：摘要里顺带提到别的公司/产品（"代码已上传到 Hugging Face"）
  // 会造成误连；标题才是事件的强信号。
  const bridgeTexts = items.map(item => item.title);
  const unionFind = createUnionFind(items.length);
  // 粗召回得到、但还没被快路径/桥接合并的候选对；循环结束后统一送 AI 复核。
  const recallCandidates: Array<{ a: number; b: number; score: number }> = [];

  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      if (unionFind.find(i) === unionFind.find(j)) continue;
      const sameLanguage = isSameEventText(texts[i], texts[j], EVENT_SIMILARITY_THRESHOLD);
      // 跨语言补充：中英文报道同一件事时字面相似度失效，用共享专名/版本号桥接。
      const hoursApart =
        Math.abs(memberTime(items[i]).getTime() - memberTime(items[j]).getTime()) / 3_600_000;
      const crossLanguage =
        !sameLanguage && isCrossLanguageSameEvent(bridgeTexts[i], bridgeTexts[j], hoursApart);
      if (sameLanguage || crossLanguage) {
        unionFind.union(i, j);
        continue;
      }

      // 粗召回：字面相似度低但可能同题，收集起来让模型复核（数字冲突不在这里否决）。
      if (
        isEventRecallCandidate(
          bridgeTexts[i],
          bridgeTexts[j],
          items[i].titleZh,
          items[j].titleZh,
          hoursApart
        )
      ) {
        recallCandidates.push({
          a: i,
          b: j,
          score: eventRecallScore(bridgeTexts[i], bridgeTexts[j], items[i].titleZh, items[j].titleZh),
        });
      }
    }
  }

  // 按相似度从高到低取前 N 对送 AI 复核，控制单轮成本；已经连通的跳过。
  recallCandidates.sort((left, right) => right.score - left.score);
  const reviewPairs: Array<{ a: number; b: number; pair: EventPair }> = [];
  for (const candidate of recallCandidates) {
    if (reviewPairs.length >= EVENT_REVIEW_MAX_PAIRS) break;
    if (unionFind.find(candidate.a) === unionFind.find(candidate.b)) continue;
    const left = items[candidate.a];
    const right = items[candidate.b];
    reviewPairs.push({
      a: candidate.a,
      b: candidate.b,
      pair: {
        pairKey: pairKeyFor(left.id, right.id),
        a: {
          title: left.title,
          titleZh: left.titleZh,
          summary: left.summary,
          publishedAt: left.publishedAt,
        },
        b: {
          title: right.title,
          titleZh: right.titleZh,
          summary: right.summary,
          publishedAt: right.publishedAt,
        },
      },
    });
  }

  let confirmedSamePairs = 0;
  if (reviewPairs.length > 0) {
    const decisions = await judgeEventPairs(reviewPairs.map(review => review.pair));
    for (const review of reviewPairs) {
      const decision = decisions.get(review.pair.pairKey);
      if (decision?.decision !== 'same') continue;

      // 双重保险：低置信度的 same 必须有独立词法证据（共享有辨识度的专名/版本号），
      // 否则不合并——模型会误把「同公司同话题的不同新闻」判成 same（实测置信度可达 0.8）。
      const leftItem = items[review.a];
      const rightItem = items[review.b];
      const hasEvidence = hasDistinctiveSharedToken(
        leftItem.title,
        rightItem.title,
        leftItem.titleZh,
        rightItem.titleZh
      );
      if (!shouldAcceptSameDecision(decision.confidence, hasEvidence)) {
        console.log(
          `[insight] 拒绝低置信无证据的合对：${leftItem.title.slice(0, 30)} <> ${rightItem.title.slice(0, 30)}（confidence=${decision.confidence.toFixed(2)}）`
        );
        continue;
      }

      unionFind.union(review.a, review.b);
      confirmedSamePairs += 1;
    }
  }

  const groups = new Map<number, number[]>();
  for (let index = 0; index < items.length; index += 1) {
    const root = unionFind.find(index);
    const group = groups.get(root) ?? [];
    group.push(index);
    groups.set(root, group);
  }

  const keptEventIds = new Set<string>();
  let clusteredItemCount = 0;

  const clusters = [...groups.values()]
    .map(indexes => indexes.map(index => items[index]))
    .filter(members => {
      if (members.length < 2) return false;
      const sourceIds = new Set(members.map(member => member.sourceId));
      return sourceIds.size >= 2;
    })
    .sort((a, b) => b.length - a.length);

  for (const members of clusters) {
    const sourceIds = new Set(members.map(member => member.sourceId));
    const sourceCount = sourceIds.size;
    const itemCount = members.length;
    const latestSeenAt = members.reduce(
      (latest, member) => (memberTime(member).getTime() > latest.getTime() ? memberTime(member) : latest),
      memberTime(members[0])
    );
    const earliestSeenAt = members.reduce(
      (earliest, member) => (memberTime(member).getTime() < earliest.getTime() ? memberTime(member) : earliest),
      memberTime(members[0])
    );
    const representative = pickRepresentative(members);
    const title = representativeTitle(representative);
    const heat = computeHeat(sourceCount, itemCount, latestSeenAt, now);

    // 幂等：成员里已有 eventId 就复用（优先第一条），否则新建
    const existingEventIds = [
      ...new Set(members.map(member => member.eventId).filter((id): id is string => Boolean(id))),
    ];
    let eventId = existingEventIds[0];

    if (eventId) {
      await prisma.sourceEvent.update({
        where: { id: eventId },
        data: { title, sourceCount, itemCount, heat, lastSeenAt: latestSeenAt },
      });
    } else {
      const created = await prisma.sourceEvent.create({
        data: {
          title,
          sourceCount,
          itemCount,
          heat,
          firstSeenAt: earliestSeenAt,
          lastSeenAt: latestSeenAt,
        },
      });
      eventId = created.id;
    }

    await prisma.sourceItem.updateMany({
      where: { id: { in: members.map(member => member.id) } },
      data: { eventId },
    });

    keptEventIds.add(eventId);
    clusteredItemCount += itemCount;
  }

  // 清理：本轮没有被任何簇命中的旧事件。SourceItem.eventId 由 onDelete: SetNull 自动解绑，
  // 这些条目下一轮仍会重新参与聚类。
  if (keptEventIds.size > 0) {
    await prisma.sourceEvent.deleteMany({ where: { id: { notIn: [...keptEventIds] } } });
  } else {
    await prisma.sourceEvent.deleteMany({});
  }

  console.log(
    `[insight] 事件聚类完成：events=${clusters.length} items=${clusteredItemCount}（候选 ${items.length} 条，AI 复核 pairs=${reviewPairs.length}，确认 same=${confirmedSamePairs}）`
  );

  return { events: clusters.length, items: clusteredItemCount };
}

type HotEventRow = {
  id: string;
  title: string;
  digest: string | null;
  heat: number;
  sourceCount: number;
  itemCount: number;
  lastSeenAt: Date;
  items: Array<{
    id: string;
    title: string;
    titleZh: string | null;
    url: string;
    publishedAt: Date | null;
    source: { name: string };
  }>;
};

function toHotEventDTO(event: HotEventRow): HotEventDTO {
  return {
    id: event.id,
    title: event.title,
    digest: event.digest,
    heat: event.heat,
    sourceCount: event.sourceCount,
    itemCount: event.itemCount,
    lastSeenAt: event.lastSeenAt.toISOString(),
    items: event.items.map(item => ({
      id: item.id,
      title: item.title,
      titleZh: item.titleZh,
      url: item.url,
      sourceName: item.source.name,
      publishedAt: item.publishedAt ? item.publishedAt.toISOString() : null,
    })),
  };
}

function clampInt(value: number, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

const EVENT_INCLUDE = {
  items: {
    take: 5,
    orderBy: [{ score: 'desc' as const }, { publishedAt: 'desc' as const }],
    select: {
      id: true,
      title: true,
      titleZh: true,
      url: true,
      publishedAt: true,
      source: { select: { name: true } },
    },
  },
};

/** 热点榜：按热度倒序返回事件，每个事件附带最多 5 条成员条目。 */
export async function getHotEvents(limit = 10, days = 7): Promise<HotEventDTO[]> {
  const take = clampInt(limit, 10, 1, 30);
  const windowDays = clampInt(days, 7, 1, 30);
  const since = new Date(Date.now() - windowDays * DAY_MS);

  const events = await prisma.sourceEvent.findMany({
    where: { lastSeenAt: { gte: since } },
    orderBy: [{ heat: 'desc' }, { lastSeenAt: 'desc' }],
    take,
    include: EVENT_INCLUDE,
  });

  return events.map(toHotEventDTO);
}

/** 事件详情；不存在返回 null（路由层转 404）。 */
export async function getHotEventById(id: string): Promise<HotEventDTO | null> {
  if (!id) return null;
  const event = await prisma.sourceEvent.findUnique({
    where: { id },
    include: EVENT_INCLUDE,
  });
  return event ? toHotEventDTO(event) : null;
}
