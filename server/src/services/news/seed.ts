// 首批信源：18 个公开 AI 资讯 RSS（无需 API Key）。
// 其中 5 个原 AIHOT 示范源在当前网络下被阻断（DNS 污染 / SNI 阻断 / IP 封锁），
// 已替换为可直连的同类源；旧 slug 保留在 RETIRED_SOURCE_SLUGS 中，启动时停用但不删数据。
// 启动时 seedNewsSources() 导入；之后在后台或直接改表启停，已有源不会被覆盖用户可改字段。

import { prisma } from '../../db.js';

interface NewsSourceSeed {
  /** AIHOT 的 id，作为本项目 Source.slug */
  slug: string;
  name: string;
  feedUrl: string;
  tier: string;
  intervalMinutes: number;
}

/** 被替换的旧信源：保留历史条目，但不再抓取（网络不可达，且已换成可直连的同类源）。 */
export const RETIRED_SOURCE_SLUGS: readonly string[] = [
  'rss-google-research',
  'rss-hugging-face',
  'rss-nvidia-blog',
  'rss-mistral',
  'rss-import-ai',
];

export const NEWS_SOURCE_SEEDS: readonly NewsSourceSeed[] = [
  {
    slug: 'rss-openai-news',
    name: 'OpenAI News',
    feedUrl: 'https://openai.com/news/rss.xml',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-google-deepmind',
    name: 'Google DeepMind',
    feedUrl: 'https://deepmind.google/blog/rss.xml',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    // 替换原 Google Research（IP 级封锁）：Apple 官方研究博客，内容与体量接近
    slug: 'rss-apple-ml',
    name: 'Apple Machine Learning',
    feedUrl: 'https://machinelearning.apple.com/rss.xml',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    // 替换原 Hugging Face Blog（SNI 阻断）：The Gradient 的 AI 研究长文
    slug: 'rss-the-gradient',
    name: 'The Gradient',
    feedUrl: 'https://thegradient.pub/rss/',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-microsoft-research',
    name: 'Microsoft Research',
    feedUrl: 'https://www.microsoft.com/en-us/research/feed/',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    // 替换原 NVIDIA Blog（SNI 阻断）：IEEE Spectrum 的 AI 频道，覆盖硬件与产业
    slug: 'rss-ieee-spectrum-ai',
    name: 'IEEE Spectrum · AI',
    feedUrl: 'https://spectrum.ieee.org/feeds/topic/artificial-intelligence.rss',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-aws-ml',
    name: 'AWS Machine Learning Blog',
    feedUrl: 'https://aws.amazon.com/blogs/machine-learning/feed/',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-github-ai',
    name: 'GitHub Blog · AI & ML',
    feedUrl: 'https://github.blog/ai-and-ml/feed/',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    // 替换原 Mistral AI（DNS 污染 + TLS 超时）：Synced Review 的模型发布与研究新闻
    slug: 'rss-synced-review',
    name: 'Synced Review',
    feedUrl: 'https://syncedreview.com/feed/',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-bair',
    name: 'Berkeley AI Research',
    feedUrl: 'https://bair.berkeley.edu/blog/feed.xml',
    tier: 'T1',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-the-verge-ai',
    name: 'The Verge · AI',
    feedUrl: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-techcrunch-ai',
    name: 'TechCrunch · AI',
    feedUrl: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-ars-technica-ai',
    name: 'Ars Technica · AI',
    feedUrl: 'https://arstechnica.com/ai/feed/',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-mit-tech-review-ai',
    name: 'MIT Technology Review · AI',
    feedUrl: 'https://www.technologyreview.com/topic/artificial-intelligence/feed',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-the-decoder',
    name: 'The Decoder',
    feedUrl: 'https://the-decoder.com/feed/',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-simon-willison',
    name: 'Simon Willison',
    feedUrl: 'https://simonwillison.net/atom/everything/',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    // 替换原 Import AI（DNS 污染）：Interconnects 的 AI 政策与产业分析
    slug: 'rss-interconnects',
    name: 'Interconnects',
    feedUrl: 'https://www.interconnects.ai/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-latent-space',
    name: 'Latent Space',
    feedUrl: 'https://www.latent.space/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },
];

/**
 * 幂等导入首批信源，返回本次处理的信源数。
 * 已存在的源只同步 name/kind 等静态描述，不覆盖 enabled / intervalMinutes / tier / config 等用户可改字段。
 */
export async function seedNewsSources(): Promise<number> {
  let seeded = 0;

  for (const source of NEWS_SOURCE_SEEDS) {
    try {
      await prisma.source.upsert({
        where: { slug: source.slug },
        create: {
          slug: source.slug,
          name: source.name,
          kind: 'rss',
          config: JSON.stringify({ feedUrl: source.feedUrl }),
          tier: source.tier,
          participationMode: 'editorial',
          acquisition: 'feed',
          intervalMinutes: source.intervalMinutes,
          enabled: true,
        },
        update: {
          name: source.name,
          kind: 'rss',
        },
      });
      seeded += 1;
    } catch (error) {
      console.error(`[资讯] 导入信源失败 ${source.slug}:`, error);
    }
  }

  // 旧信源（被墙、已替换）停用但不删除：历史条目与日报引用仍可回溯，
  // 用户想恢复时可手动启用，或把 feedUrl 改成自己的镜像。
  try {
    const retired = await prisma.source.updateMany({
      where: { slug: { in: [...RETIRED_SOURCE_SLUGS] }, enabled: true },
      data: { enabled: false, nextFetchAt: null },
    });
    if (retired.count > 0) {
      console.log(`[资讯] 已停用 ${retired.count} 个被替换的旧信源（网络不可达）`);
    }
  } catch (error) {
    console.error('[资讯] 停用旧信源失败:', error);
  }

  console.log(`[资讯] 信源种子已就绪 ${seeded}/${NEWS_SOURCE_SEEDS.length}`);
  return seeded;
}
