// 端到端验证脚本（仅用于本地验证 AI 资讯四页链路，不参与生产构建）。
// 用法（server 目录，需指定临时 DATABASE_URL）：
//   DATABASE_URL="file:/tmp/hotpulse-e2e.db" npx tsx scripts/e2e-news.ts prep
//   DATABASE_URL="file:/tmp/hotpulse-e2e.db" npx tsx scripts/e2e-news.ts ingest
//   DATABASE_URL="file:/tmp/hotpulse-e2e.db" npx tsx scripts/e2e-news.ts enrich
//   DATABASE_URL="file:/tmp/hotpulse-e2e.db" npx tsx scripts/e2e-news.ts daily
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const phase = process.argv[2] ?? 'prep';

const FIXTURE_SOURCES = [
  {
    slug: 'fixture-local-news',
    name: 'Fixture AI News',
    config: JSON.stringify({ feedUrl: 'http://127.0.0.1:8791/news.xml' }),
    tier: 'T1',
    intervalMinutes: 60,
  },
  {
    slug: 'fixture-local-news-2',
    name: 'Fixture AI News 2',
    config: JSON.stringify({ feedUrl: 'http://127.0.0.1:8791/news2.xml' }),
    tier: 'T2',
    intervalMinutes: 60,
  },
];

async function prep() {
  // 不调用 seedNewsSources（避免 18 个外网源），直接禁用已有源并插入本地夹具源
  await prisma.source.updateMany({ data: { enabled: false } });
  await prisma.sourceItem.deleteMany({});
  await prisma.sourceEvent.deleteMany({});
  await prisma.dailyReport.deleteMany({});
  await prisma.setting.deleteMany({ where: { key: { startsWith: 'ai.' } } });

  for (const s of FIXTURE_SOURCES) {
    await prisma.source.upsert({
      where: { slug: s.slug },
      update: { enabled: true, config: s.config, tier: s.tier, nextFetchAt: null },
      create: {
        slug: s.slug,
        name: s.name,
        kind: 'rss',
        config: s.config,
        tier: s.tier,
        participationMode: 'editorial',
        acquisition: 'feed',
        intervalMinutes: s.intervalMinutes,
        enabled: true,
      },
    });
  }
  const enabled = await prisma.source.count({ where: { enabled: true } });
  console.log(`[prep] enabled sources = ${enabled}`);
}

async function ingest() {
  const { ingestDueSources } = await import('../src/services/news/ingest.js');
  const r = await ingestDueSources({ force: true, limit: 50 });
  const items = await prisma.sourceItem.findMany({ include: { source: true } });
  console.log('[ingest]', JSON.stringify(r));
  console.log(
    '[ingest] items:',
    items.map(i => `${i.source.slug} | ${i.title.slice(0, 28)} | ${i.status} | ${i.publishedAt?.toISOString() ?? 'null'}`),
  );
}

async function enrich() {
  // 模拟 AI 判定结果（真实环境下由 analyzePendingItems 调用模型产生）
  const items = await prisma.sourceItem.findMany({ orderBy: { createdAt: 'asc' }, include: { source: true } });
  const scored: Array<[number, number, string]> = [
    [82, 90, 'high'],
    [78, 85, 'high'],
    [65, 70, 'medium'],
    [58, 55, 'low'],
    [49, 45, 'low'],
    [88, 92, 'urgent'],
    [83, 88, 'high'],
  ];
  for (const [index, item] of items.entries()) {
    const [score, relevance, importance] = scored[index % scored.length];
    const threshold = item.source.tier === 'T1' ? 60 : item.source.tier === 'T1_5' ? 65 : 76;
    await prisma.sourceItem.update({
      where: { id: item.id },
      data: {
        status: 'scored',
        isReal: true,
        score,
        relevance,
        importance,
        titleZh: item.title,
        summaryZh: `要点：${item.summary ?? item.title}`.slice(0, 120),
        reason: `与 AI 行业关键进展相关，来源分级 ${item.source.tier}。`,
        category: index % 2 === 0 ? '模型发布' : '行业动态',
        tagsJson: JSON.stringify(['AI', index % 2 === 0 ? '模型' : '产业']),
        analyzedAt: new Date(),
        promptHash: 'e2e-fixture',
        isSelected: score >= threshold,
      },
    });
  }
  const { clusterEvents } = await import('../src/services/insight/hot.js');
  const c = await clusterEvents();
  const selected = await prisma.sourceItem.count({ where: { isSelected: true } });
  const events = await prisma.sourceEvent.findMany({ include: { items: true } });
  console.log('[enrich] selected =', selected, 'cluster =', JSON.stringify(c));
  console.log(
    '[enrich] events:',
    events.map(e => `${e.title.slice(0, 30)} | sources=${e.sourceCount} | items=${e.itemCount} | heat=${e.heat.toFixed(2)}`),
  );
}

async function daily() {
  const { generateDailyReport } = await import('../src/services/insight/daily.js');
  const bj = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  const r = await generateDailyReport({ date: bj, trigger: 'manual' });
  const report = await prisma.dailyReport.findUnique({ where: { date: bj } });
  console.log('[daily]', JSON.stringify(r), 'generatedBy =', report?.generatedBy, 'status =', report?.status);
  console.log('[daily] sections =', report?.sectionsJson?.slice(0, 400));
}

async function seedOff() {
  // 预置 18 个种子源但全部禁用，避免启动后的 cron 访问外网；只保留本地夹具源
  const { seedNewsSources } = await import('../src/services/news/seed.js');
  await seedNewsSources();
  await prisma.source.updateMany({
    where: { slug: { notIn: FIXTURE_SOURCES.map(s => s.slug) } },
    data: { enabled: false },
  });
  await prisma.source.updateMany({
    where: { slug: { in: FIXTURE_SOURCES.map(s => s.slug) } },
    data: { enabled: true },
  });
  console.log('[seed-off] total =', await prisma.source.count(), 'enabled =', await prisma.source.count({ where: { enabled: true } }));
}

const phases: Record<string, () => Promise<void>> = { prep, ingest, enrich, daily, 'seed-off': seedOff };
await (phases[phase] ?? prep)();
await prisma.$disconnect();
