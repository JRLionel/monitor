// AI 资讯接口：精选 / 全部动态 / 详情 / 统计 / 手动刷新 / 热点榜 / 事件详情 / 信源管理。
// 返回严格对齐 docs/AI资讯页面_接口契约.md 的 NewsItemDTO / HotEventDTO / SourceDTO。

import { Router, type Response } from 'express';
import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { ingestDueSources, ingestSource } from '../services/news/ingest.js';
import {
  SourceConflictError,
  SourceValidationError,
  createSource,
  deleteSource,
  listSources,
  updateSource,
} from '../services/news/sourceAdmin.js';
import type { NewsItemDTO, Tier } from '../services/news/types.js';
import {
  NewsAnalyzeConfigError,
  getNewsAnalyzeConfig,
  saveNewsAnalyzeConfig,
} from '../services/news/analyzeConfig.js';
import { getHotEventById, getHotEvents } from '../services/insight/hot.js';

const router = Router();

const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

const SOURCE_SELECT = { slug: true, name: true, tier: true, kind: true } as const;
const EVENT_SELECT = { id: true, title: true, sourceCount: true } as const;

const ITEM_SELECT = {
  id: true,
  title: true,
  titleZh: true,
  summary: true,
  summaryZh: true,
  reason: true,
  url: true,
  author: true,
  publishedAt: true,
  publicationTime: true,
  category: true,
  tagsJson: true,
  score: true,
  importance: true,
  isSelected: true,
  source: { select: SOURCE_SELECT },
  event: { select: EVENT_SELECT },
} satisfies Prisma.SourceItemSelect;

interface NewsItemRow {
  id: string;
  title: string;
  titleZh: string | null;
  summary: string | null;
  summaryZh: string | null;
  reason: string | null;
  url: string;
  author: string | null;
  publishedAt: Date | null;
  publicationTime: string | null;
  category: string | null;
  tagsJson: string | null;
  score: number | null;
  importance: string | null;
  isSelected: boolean;
  source: { slug: string; name: string; tier: string; kind: string };
  event: { id: string; title: string; sourceCount: number } | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '服务内部错误';
}

function parseInteger(value: unknown, fallback: number): number {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' && typeof raw !== 'number') return fallback;
  const parsed = typeof raw === 'number' ? raw : Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parsePage(value: unknown): number {
  return Math.max(1, parseInteger(value, DEFAULT_PAGE));
}

function parseLimit(value: unknown, max = MAX_LIMIT): number {
  return Math.min(max, Math.max(1, parseInteger(value, DEFAULT_LIMIT)));
}

function parseDays(value: unknown, fallback: number): number {
  const days = parseInteger(value, fallback);
  return days > 0 ? days : fallback;
}

function parseString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0].trim();
  return '';
}

function parseTags(tagsJson: string | null): string[] {
  if (!tagsJson) return [];
  try {
    const parsed: unknown = JSON.parse(tagsJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0);
  } catch {
    return [];
  }
}

function toDto(row: NewsItemRow): NewsItemDTO {
  return {
    id: row.id,
    title: row.title,
    titleZh: row.titleZh,
    summary: row.summary,
    summaryZh: row.summaryZh,
    reason: row.reason,
    url: row.url,
    author: row.author,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    publicationTime: row.publicationTime,
    category: row.category,
    tags: parseTags(row.tagsJson),
    score: row.score,
    importance: row.importance,
    isSelected: row.isSelected,
    source: { slug: row.source.slug, name: row.source.name, tier: row.source.tier as Tier },
    event: row.event
      ? { id: row.event.id, title: row.event.title, sourceCount: row.event.sourceCount }
      : null,
  };
}

/** 发布时间窗口：publishedAt 命中，或没有 publishedAt 时回落到 createdAt；days<=0 表示不限。 */
function timeWindowWhere(days: number): Prisma.SourceItemWhereInput | null {
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return {
    OR: [{ publishedAt: { gte: since } }, { publishedAt: null, createdAt: { gte: since } }],
  };
}

/**
 * 分类筛选：与 AIHOT 的 feed filter 同一套语义——一个筛选位，同一时刻只能选一个。
 * - `firstParty` 是信源属性（仅 T1 官方一手），不是内容分类；
 * - 其余是 AI 结构化判定输出的展示分类；`product` 含工具/提示词发布（tool_or_prompt）；
 * - `other` 不属于任何展示分类，只在「全部」里出现。
 */
export const NEWS_FILTER_KEYS = [
  'all',
  'firstParty',
  'model',
  'product',
  'industry',
  'paper',
  'tutorial',
  'opinion',
] as const;
export type NewsFilterKey = (typeof NEWS_FILTER_KEYS)[number];

const CATEGORY_FILTER_MAP: Record<string, string[]> = {
  model: ['model_release'],
  product: ['product_launch', 'tool_or_prompt'],
  industry: ['industry_event'],
  paper: ['research_paper'],
  tutorial: ['tutorial_explainer'],
  opinion: ['opinion_analysis'],
};

export function filterWhere(filter: string | null | undefined): Prisma.SourceItemWhereInput | null {
  if (!filter || filter === 'all') return null;
  if (filter === 'firstParty') return { source: { tier: 'T1' } };
  const categories = CATEGORY_FILTER_MAP[filter];
  if (!categories) return null;
  return { category: { in: categories } };
}

function pagination(page: number, limit: number, total: number) {
  return { page, limit, total, totalPages: Math.ceil(total / limit) };
}

// GET /api/news/analyze-config —— 读取当前 AI 判定配额（数据库 > 环境变量 > 默认值）
router.get('/analyze-config', async (_req, res) => {
  try {
    res.json({ data: await getNewsAnalyzeConfig() });
  } catch (error) {
    console.error('[资讯] 读取判定配额失败:', error);
    res.status(500).json({ error: '读取判定配额失败' });
  }
});

// PUT /api/news/analyze-config —— 保存判定配额，下一轮判定立即生效（无需重启）
router.put('/analyze-config', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { perRun?: unknown; dailyLimit?: unknown };
    res.json({ data: await saveNewsAnalyzeConfig(body) });
  } catch (error) {
    if (error instanceof NewsAnalyzeConfigError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('[资讯] 保存判定配额失败:', error);
    res.status(500).json({ error: '保存判定配额失败' });
  }
});

// GET /api/news/selected —— 精选流：isSelected=true 且已判定，按发布时间倒序
router.get('/selected', async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const limit = parseLimit(req.query.limit);
    const days = parseDays(req.query.days, 30);
    const category = parseString(req.query.category);

    const and: Prisma.SourceItemWhereInput[] = [];
    const window = timeWindowWhere(days);
    if (window) and.push(window);
    if (category) and.push({ category });
    const feedFilter = filterWhere(parseString(req.query.filter));
    if (feedFilter) and.push(feedFilter);

    const where: Prisma.SourceItemWhereInput = {
      status: 'scored',
      isSelected: true,
      backfill: false,
      ...(and.length ? { AND: and } : {}),
    };

    const [rows, total] = await Promise.all([
      prisma.sourceItem.findMany({
        where,
        orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: ITEM_SELECT,
      }),
      prisma.sourceItem.count({ where }),
    ]);

    res.json({
      data: (rows as NewsItemRow[]).map(toDto),
      pagination: pagination(page, limit, total),
    });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// GET /api/news/all —— 全部动态：status='scored'，支持搜索 / 信源 / 排序
router.get('/all', async (req, res) => {
  try {
    const page = parsePage(req.query.page);
    const limit = parseLimit(req.query.limit);
    const days = parseDays(req.query.days, 7);
    const q = parseString(req.query.q);
    const sourceSlug = parseString(req.query.source);
    const category = parseString(req.query.category);
    const sort = parseString(req.query.sort) === 'score' ? 'score' : 'latest';

    const and: Prisma.SourceItemWhereInput[] = [];
    const window = timeWindowWhere(days);
    if (window) and.push(window);
    if (sourceSlug) and.push({ source: { slug: sourceSlug } });
    if (category) and.push({ category });
    const feedFilter = filterWhere(parseString(req.query.filter));
    if (feedFilter) and.push(feedFilter);
    if (q) {
      and.push({
        OR: [
          { title: { contains: q } },
          { titleZh: { contains: q } },
          { summary: { contains: q } },
          { summaryZh: { contains: q } },
        ],
      });
    }

    const where: Prisma.SourceItemWhereInput = {
      status: 'scored',
      backfill: false,
      ...(and.length ? { AND: and } : {}),
    };

    const orderBy: Prisma.SourceItemOrderByWithRelationInput[] =
      sort === 'score'
        ? [{ score: 'desc' }, { publishedAt: 'desc' }, { createdAt: 'desc' }]
        : [{ publishedAt: 'desc' }, { createdAt: 'desc' }];

    const [rows, total] = await Promise.all([
      prisma.sourceItem.findMany({
        where,
        orderBy,
        skip: (page - 1) * limit,
        take: limit,
        select: ITEM_SELECT,
      }),
      prisma.sourceItem.count({ where }),
    ]);

    res.json({
      data: (rows as NewsItemRow[]).map(toDto),
      pagination: pagination(page, limit, total),
    });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// GET /api/news/items/:id —— 单条详情：DTO + content + source.kind
router.get('/items/:id', async (req, res) => {
  try {
    const row = (await prisma.sourceItem.findUnique({
      where: { id: req.params.id },
      select: { ...ITEM_SELECT, content: true },
    })) as (NewsItemRow & { content: string | null }) | null;

    if (!row) {
      res.status(404).json({ error: '资讯不存在' });
      return;
    }

    const dto = toDto(row);
    res.json({
      data: {
        ...dto,
        content: row.content,
        source: { ...dto.source, kind: row.source.kind },
      },
    });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// GET /api/news/stats —— 顶部统计条
router.get('/stats', async (_req, res) => {
  try {
    const now = new Date();
    const beijingNow = new Date(now.getTime() + BEIJING_OFFSET_MS);
    const startOfBeijingDay = new Date(
      Date.UTC(beijingNow.getUTCFullYear(), beijingNow.getUTCMonth(), beijingNow.getUTCDate()) -
        BEIJING_OFFSET_MS
    );

    const [total, todaySelected, sourceCount, latest, pending] = await Promise.all([
      prisma.sourceItem.count({ where: { status: { not: 'pending' }, backfill: false } }),
      prisma.sourceItem.count({
        where: { isSelected: true, backfill: false, createdAt: { gte: startOfBeijingDay } },
      }),
      prisma.source.count({ where: { enabled: true } }),
      prisma.source.aggregate({ _max: { lastOkAt: true } }),
      prisma.sourceItem.count({ where: { status: 'pending', backfill: false } }),
    ]);

    res.json({
      data: {
        total,
        todaySelected,
        sourceCount,
        pending,
        lastFetchAt: latest._max.lastOkAt?.toISOString() ?? null,
      },
    });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// POST /api/news/refresh —— 手动触发一次全量抓取，立即返回，由前端轮询查看结果
router.post('/refresh', (_req, res) => {
  void ingestDueSources({ force: true, limit: 50 })
    .then(result => {
      console.log(`[资讯] 手动刷新完成: ${JSON.stringify(result)}`);
    })
    .catch(error => {
      console.error('[资讯] 手动刷新失败:', error);
    });

  res.json({ ok: true });
});

// GET /api/news/hot —— 热点榜（事件维度），数据由 insight/hot.ts 提供
router.get('/hot', async (req, res) => {
  try {
    const limit = parseLimit(req.query.limit, 30);
    const days = parseDays(req.query.days, 7);
    const data = await getHotEvents(limit, days);

    // 兜底：还没有形成跨源事件时，返回近 7 天单条热门（按评分），让页面有内容可看。
    let fallback: NewsItemDTO[] = [];
    if (data.length === 0) {
      const window = timeWindowWhere(days);
      const rows = await prisma.sourceItem.findMany({
        where: {
          status: 'scored',
          backfill: false,
          ...(window ? { OR: window.OR } : {}),
        },
        orderBy: [{ score: 'desc' }, { publishedAt: 'desc' }],
        take: 10,
        select: ITEM_SELECT,
      });
      fallback = rows.map(row => toDto(row as NewsItemRow));
    }

    res.json({ data, updatedAt: new Date().toISOString(), fallback });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// GET /api/news/events/:id —— 事件详情
router.get('/events/:id', async (req, res) => {
  try {
    const event = await getHotEventById(req.params.id);
    if (!event) {
      res.status(404).json({ error: '事件不存在' });
      return;
    }
    res.json({ data: event });
  } catch (error) {
    res.status(500).json({ error: errorMessage(error) });
  }
});

// ========== 信源管理（契约第 7 节） ==========

/** 信源管理接口统一错误出口：400 参数非法 / 409 slug 冲突 / 500 其它。 */
function sendSourceError(res: Response, error: unknown): void {
  if (error instanceof SourceValidationError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof SourceConflictError) {
    res.status(409).json({ error: error.message });
    return;
  }
  res.status(500).json({ error: errorMessage(error) });
}

// GET /api/news/sources —— 信源列表（含健康字段与条目计数）
router.get('/sources', async (_req, res) => {
  try {
    res.json({ data: await listSources() });
  } catch (error) {
    sendSourceError(res, error);
  }
});

// PATCH /api/news/sources/:id —— 启停 / 调整抓取间隔
router.patch('/sources/:id', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dto = await updateSource(req.params.id, {
      enabled: body.enabled,
      intervalMinutes: body.intervalMinutes,
    });
    if (!dto) {
      res.status(404).json({ error: '信源不存在' });
      return;
    }
    res.json({ data: dto });
  } catch (error) {
    sendSourceError(res, error);
  }
});

// POST /api/news/sources/:id/check —— 手动抓取单个信源（异步、忽略到期时间），立即返回
router.post('/sources/:id/check', async (req, res) => {
  try {
    const sourceId = req.params.id;
    const exists = await prisma.source.findUnique({ where: { id: sourceId }, select: { id: true } });
    if (!exists) {
      res.status(404).json({ error: '信源不存在' });
      return;
    }

    void ingestSource(sourceId)
      .then(result => {
        console.log(`[资讯] 单源手动抓取完成 ${sourceId}: ${JSON.stringify(result)}`);
      })
      .catch(error => {
        console.error(`[资讯] 单源手动抓取失败 ${sourceId}:`, error);
      });

    res.json({ ok: true });
  } catch (error) {
    sendSourceError(res, error);
  }
});

// POST /api/news/sources —— 新增 RSS 信源
router.post('/sources', async (req, res) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const dto = await createSource({
      name: body.name,
      feedUrl: body.feedUrl,
      tier: body.tier,
      slug: body.slug,
    });
    res.status(201).json({ data: dto });
  } catch (error) {
    sendSourceError(res, error);
  }
});

// DELETE /api/news/sources/:id —— 删除信源（条目级联删除）
router.delete('/sources/:id', async (req, res) => {
  try {
    const deleted = await deleteSource(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: '信源不存在' });
      return;
    }
    res.json({ ok: true });
  } catch (error) {
    sendSourceError(res, error);
  }
});

export default router;
