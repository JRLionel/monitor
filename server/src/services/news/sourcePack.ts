// 信源扩充包：在 seed.ts 的 18 个示范源之外，再导入 17 个「实测可达且能被解析器读出条目」的
// 公开 AI 资讯 RSS（无需任何 API Key）。全部由 server/scripts/check-news-feeds.ts 探测确认：
// HTTP 200、parseFeed 至少读出 10 条、链接可生成稳定 identityKey。
//
// 设计取舍：
// - 独立文件而非直接改 seed.ts：seed.ts 由并行开发维护，扩充包单列便于回滚，也不会覆盖用户改动；
// - upsert 语义与 seed.ts 一致：已存在的源只同步 name/kind，不覆盖 enabled / intervalMinutes / tier / config；
// - 分级沿用 T1 官方一手 / T2 媒体与个人；中文泛科技媒体（IT之家/36氪/钛媒体/雷峰网）按 T2 处理，
//   由 AI 精选门槛（T2 = 76）过滤非 AI 内容。

import { prisma } from '../../db.js';

interface ExtraSourceSeed {
  slug: string;
  name: string;
  feedUrl: string;
  tier: 'T1' | 'T2';
  intervalMinutes: number;
}

export const EXTRA_SOURCE_SEEDS: readonly ExtraSourceSeed[] = [
  // ---- T1 官方一手 / 实验室（AI 专属或强相关） ----
  {
    slug: 'rss-google-ai-blog',
    name: 'Google AI Blog',
    feedUrl: 'https://blog.google/technology/ai/rss/',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-qwen-blog',
    name: 'Qwen Blog',
    feedUrl: 'https://qwenlm.github.io/blog/index.xml',
    tier: 'T1',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-tensorflow-blog',
    name: 'TensorFlow Blog',
    feedUrl: 'https://blog.tensorflow.org/feeds/posts/default',
    tier: 'T1',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-microsoft-source-ai',
    name: 'Microsoft AI',
    feedUrl: 'https://news.microsoft.com/source/topics/ai/feed/',
    tier: 'T1',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-aws-news',
    name: 'AWS News Blog',
    feedUrl: 'https://aws.amazon.com/blogs/aws/feed/',
    tier: 'T1',
    intervalMinutes: 180,
  },

  // ---- T2 中文科技媒体（AI 内容由筛选模型挑出） ----
  {
    slug: 'rss-ithome',
    name: 'IT之家',
    feedUrl: 'https://www.ithome.com/rss/',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-36kr',
    name: '36氪',
    feedUrl: 'https://www.36kr.com/feed',
    tier: 'T2',
    intervalMinutes: 60,
  },
  {
    slug: 'rss-tmtpost',
    name: '钛媒体',
    feedUrl: 'https://www.tmtpost.com/rss',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-leiphone',
    name: '雷峰网',
    feedUrl: 'https://www.leiphone.com/feed',
    tier: 'T2',
    intervalMinutes: 120,
  },
  {
    slug: 'rss-sspai',
    name: '少数派',
    feedUrl: 'https://sspai.com/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },

  // ---- T2 深度 Newsletter / 独立分析 ----
  {
    slug: 'rss-one-useful-thing',
    name: 'One Useful Thing',
    feedUrl: 'https://www.oneusefulthing.org/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-ai-snake-oil',
    name: 'AI Snake Oil',
    feedUrl: 'https://www.aisnakeoil.com/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-ben-evans',
    name: 'Ben Evans',
    feedUrl: 'https://www.ben-evans.com/benedictevans?format=rss',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-semianalysis',
    name: 'SemiAnalysis',
    feedUrl: 'https://newsletter.semianalysis.com/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },
  {
    slug: 'rss-pragmatic-engineer',
    name: 'Pragmatic Engineer',
    feedUrl: 'https://newsletter.pragmaticengineer.com/feed',
    tier: 'T2',
    intervalMinutes: 180,
  },

  // ---- T2 社区高信号（HN 高分/精选，AI 比例高） ----
  {
    slug: 'rss-hn-frontpage',
    name: 'Hacker News 高分',
    feedUrl: 'https://hnrss.org/frontpage?points=100',
    tier: 'T2',
    intervalMinutes: 30,
  },
  {
    slug: 'rss-hn-best',
    name: 'Hacker News Best',
    feedUrl: 'https://hnrss.org/best',
    tier: 'T2',
    intervalMinutes: 60,
  },
];

/**
 * 幂等导入扩充包，返回本次处理的信源数。
 * 已存在的源只同步 name/kind，不覆盖用户改过的 enabled / intervalMinutes / tier / config。
 */
export async function seedExtraSources(): Promise<number> {
  let seeded = 0;

  for (const source of EXTRA_SOURCE_SEEDS) {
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
      console.error(`[资讯] 导入扩充信源失败 ${source.slug}:`, error);
    }
  }

  console.log(`[资讯] 扩充信源已就绪 ${seeded}/${EXTRA_SOURCE_SEEDS.length}`);
  return seeded;
}
