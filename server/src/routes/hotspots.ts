import { Router } from 'express';
import { prisma } from '../db.js';
import { sortHotspots } from '../utils/sortHotspots.js';
import { getHotspotSchedule, saveHotspotSchedule } from '../services/hotspot/schedule.js';
import { beijingDateString, beijingDayWindow } from '../services/insight/heuristics.js';

const router = Router();

// 获取所有热点
router.get('/', async (req, res) => {
  try {
    const { 
      page = '1', 
      limit = '20', 
      source, 
      importance,
      keywordId,
      isReal,
      timeRange,
      timeFrom,
      timeTo,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const pageNum = parseInt(page as string);
    const limitNum = parseInt(limit as string);
    const skip = (pageNum - 1) * limitNum;

    const where: any = {};
    if (source) where.source = source;
    if (importance) where.importance = importance;
    if (keywordId) where.keywordId = keywordId;
    if (isReal !== undefined && isReal !== '') {
      where.isReal = isReal === 'true';
    }

    // 时间范围筛选
    if (timeRange) {
      const now = new Date();
      let dateFrom: Date | null = null;
      switch (timeRange) {
        case '1h':
          dateFrom = new Date(now.getTime() - 60 * 60 * 1000);
          break;
        case 'today':
          dateFrom = new Date(now);
          dateFrom.setHours(0, 0, 0, 0);
          break;
        case '7d':
          dateFrom = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
          break;
        case '30d':
          dateFrom = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
          break;
      }
      if (dateFrom) {
        where.createdAt = { gte: dateFrom };
      }
    } else if (timeFrom || timeTo) {
      where.createdAt = {};
      if (timeFrom) where.createdAt.gte = new Date(timeFrom as string);
      if (timeTo) where.createdAt.lte = new Date(timeTo as string);
    }

    // 排序处理
    let orderBy: any;
    const sort = sortBy as string;
    const order = (sortOrder as string) === 'asc' ? 'asc' : 'desc';

    // importance 和 hot 需要在内存中排序（Prisma 不支持自定义排序）
    const needsMemorySort = sort === 'importance' || sort === 'hot';

    switch (sort) {
      case 'publishedAt':
        orderBy = [{ publishedAt: order }, { createdAt: 'desc' }];
        break;
      case 'relevance':
        orderBy = { relevance: order };
        break;
      case 'importance':
      case 'hot':
        orderBy = { createdAt: 'desc' };
        break;
      default:
        orderBy = { createdAt: order };
        break;
    }

    const [rawHotspots, total] = await Promise.all([
      prisma.hotspot.findMany({
        where,
        orderBy,
        ...(needsMemorySort ? {} : { skip, take: limitNum }),
        include: {
          keyword: {
            select: { id: true, text: true, category: true }
          }
        }
      }),
      prisma.hotspot.count({ where })
    ]);

    let hotspots;
    if (needsMemorySort) {
      const sorted = sortHotspots(rawHotspots, sort, order as 'asc' | 'desc');
      hotspots = sorted.slice(skip, skip + limitNum);
    } else {
      hotspots = rawHotspots;
    }

    res.json({
      data: hotspots,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        totalPages: Math.ceil(total / limitNum)
      }
    });
  } catch (error) {
    console.error('Error fetching hotspots:', error);
    res.status(500).json({ error: 'Failed to fetch hotspots' });
  }
});

// 获取热点统计
router.get('/stats', async (req, res) => {
  try {
    const now = new Date();
    // 北京时间自然日窗口，与热点雷达候选池口径保持一致
    const { start: todayStart } = beijingDayWindow(beijingDateString(now));
    const todayWindow = {
      OR: [
        { publishedAt: { gte: todayStart, lte: now } },
        { publishedAt: null, createdAt: { gte: todayStart, lte: now } },
      ],
    };

    const [
      totalHotspots,
      todayHotspots,
      urgentHotspots,
      sourceStats,
      todaySourceStats,
      newsSources,
      wechatAccounts,
      todayNewsGroups,
      todayWechatGroups,
    ] = await Promise.all([
      prisma.hotspot.count(),
      prisma.hotspot.count({
        where: { createdAt: { gte: todayStart } }
      }),
      prisma.hotspot.count({
        where: { importance: 'urgent' }
      }),
      prisma.hotspot.groupBy({
        by: ['source'],
        _count: { source: true }
      }),
      prisma.hotspot.groupBy({
        by: ['source'],
        where: { createdAt: { gte: todayStart } },
        _count: { source: true }
      }),
      prisma.source.findMany({
        select: {
          id: true,
          slug: true,
          name: true,
          kind: true,
          enabled: true,
          lastOkAt: true,
          lastError: true,
        },
      }),
      prisma.wechatAccount.findMany({
        select: {
          id: true,
          name: true,
          isActive: true,
          lastCheckedAt: true,
          lastError: true,
        },
      }),
      prisma.sourceItem.groupBy({
        by: ['sourceId'],
        where: { status: 'scored', backfill: false, ...todayWindow },
        _count: { _all: true },
      }),
      prisma.wechatArticle.groupBy({
        by: ['accountId'],
        where: todayWindow,
        _count: { _all: true },
      }),
    ]);

    const todayBySource = new Map(todaySourceStats.map(item => [item.source, item._count.source]));
    const todayNewsBySourceId = new Map(todayNewsGroups.map(item => [item.sourceId, item._count._all]));
    const todayWechatByAccountId = new Map(todayWechatGroups.map(item => [item.accountId, item._count._all]));

    // 动态信源 + 公众号账号统一成「信息来源」列表，供数据来源弹窗与筛选使用
    const radarSources = [
      ...newsSources.map(source => ({
        key: `news:${source.slug}`,
        name: source.name,
        type: 'news' as const,
        kind: source.kind,
        enabled: source.enabled,
        candidateCount: todayNewsBySourceId.get(source.id) ?? 0,
        hotspotCount: todayBySource.get(`news:${source.slug}`) ?? 0,
        lastRunAt: source.lastOkAt?.toISOString() ?? null,
        error: source.lastError ?? null,
      })),
      ...wechatAccounts.map(account => ({
        key: `wechat:${account.id}`,
        name: account.name,
        type: 'wechat' as const,
        kind: 'mp_account',
        enabled: account.isActive,
        candidateCount: todayWechatByAccountId.get(account.id) ?? 0,
        hotspotCount: todayBySource.get(`wechat:${account.id}`) ?? 0,
        lastRunAt: account.lastCheckedAt?.toISOString() ?? null,
        error: account.lastError ?? null,
      })),
    ].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));

    res.json({
      total: totalHotspots,
      today: todayHotspots,
      urgent: urgentHotspots,
      bySource: sourceStats.reduce((acc: Record<string, number>, item: { source: string; _count: { source: number } }) => {
        acc[item.source] = item._count.source;
        return acc;
      }, {} as Record<string, number>),
      sources: radarSources,
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    res.status(500).json({ error: 'Failed to fetch stats' });
  }
});

// 获取巡检计划设置
router.get('/schedule', async (_req, res) => {
  try {
    res.json(await getHotspotSchedule());
  } catch (error) {
    console.error('Error fetching hotspot schedule:', error);
    res.status(500).json({ error: '获取巡检设置失败' });
  }
});

// 保存巡检计划设置
router.put('/schedule', async (req, res) => {
  try {
    res.json(await saveHotspotSchedule(req.body ?? {}));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '保存巡检设置失败' });
  }
});

// 获取单个热点
router.get('/:id', async (req, res) => {
  try {
    const hotspot = await prisma.hotspot.findUnique({
      where: { id: req.params.id },
      include: {
        keyword: true
      }
    });

    if (!hotspot) {
      return res.status(404).json({ error: 'Hotspot not found' });
    }

    res.json(hotspot);
  } catch (error) {
    console.error('Error fetching hotspot:', error);
    res.status(500).json({ error: 'Failed to fetch hotspot' });
  }
});

// 手动搜索热点（与定时巡检共用同一套技术源）
router.post('/search', async (req, res) => {
  try {
    const { query, sources } = req.body;

    if (!query) {
      return res.status(400).json({ error: 'Query is required' });
    }

    const { searchTwitter } = await import('../services/twitter.js');
    const { searchHackerNews } = await import('../services/search.js');
    const { searchJuejin } = await import('../services/juejin.js');
    const { searchGitHub, searchCSDN } = await import('../services/techSearch.js');
    const { analyzeContent } = await import('../services/ai.js');

    const allSources = [
      { id: 'hackernews', fn: () => searchHackerNews(query) },
      { id: 'juejin', fn: () => searchJuejin(query) },
      { id: 'github', fn: () => searchGitHub(query) },
      { id: 'csdn', fn: () => searchCSDN(query) },
      // Twitter 占位：未配置 API Key 时服务内部返回空，不影响其他源
      { id: 'twitter', fn: () => searchTwitter(query) },
    ];
    const selected = Array.isArray(sources) && sources.length > 0
      ? allSources.filter(def => sources.includes(def.id))
      : allSources;

    const outcomes = await Promise.allSettled(selected.map(def => def.fn()));
    const results: any[] = [];
    for (const outcome of outcomes) {
      if (outcome.status === 'fulfilled' && Array.isArray(outcome.value)) {
        results.push(...outcome.value);
      }
    }

    // URL 去重，按发布时间倒序
    const seen = new Set<string>();
    const unique = results.filter(item => {
      const key = item.url || item.title;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    unique.sort((a, b) =>
      new Date(b.publishedAt ?? 0).getTime() - new Date(a.publishedAt ?? 0).getTime()
    );

    // AI 分析前 20 条
    const analyzedResults = await Promise.all(
      unique.slice(0, 20).map(async (item) => {
        try {
          const analysis = await analyzeContent(item.title + ' ' + (item.content ?? ''), query);
          return { ...item, analysis };
        } catch {
          return { ...item, analysis: null };
        }
      })
    );

    res.json({ results: analyzedResults });
  } catch (error) {
    console.error('Error searching hotspots:', error);
    res.status(500).json({ error: 'Failed to search hotspots' });
  }
});

// 批量删除热点
router.post('/batch-delete', async (req, res) => {
  const rawIds = req.body?.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return res.status(400).json({ error: 'ids is required' });
  }

  const ids = [...new Set(rawIds.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0))];
  if (!ids.length) {
    return res.status(400).json({ error: 'ids is required' });
  }

  try {
    const result = await prisma.hotspot.deleteMany({
      where: { id: { in: ids } }
    });
    res.json({ deleted: result.count });
  } catch (error) {
    console.error('Error batch deleting hotspots:', error);
    res.status(500).json({ error: 'Failed to delete hotspots' });
  }
});

// 删除热点
router.delete('/:id', async (req, res) => {
  try {
    await prisma.hotspot.delete({
      where: { id: req.params.id }
    });

    res.status(204).send();
  } catch (error: any) {
    if (error.code === 'P2025') {
      return res.status(404).json({ error: 'Hotspot not found' });
    }
    console.error('Error deleting hotspot:', error);
    res.status(500).json({ error: 'Failed to delete hotspot' });
  }
});

export default router;
