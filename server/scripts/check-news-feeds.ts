// 候选 RSS 源探测：验证「可达 + 能被项目解析器读出条目」，供扩充信源时挑源。
// 用法：cd server && npx tsx scripts/check-news-feeds.ts [--json]
import { parseFeed } from '../src/services/news/rss.js';
import { identityKeyForUrl } from '../src/services/news/url.js';

interface Candidate {
  name: string;
  feedUrl: string;
  tier: 'T1' | 'T2';
  note?: string;
}

export const CANDIDATES: Candidate[] = [
  // 官方一手 / 实验室
  { name: 'Google AI Blog', feedUrl: 'https://blog.google/technology/ai/rss/', tier: 'T1' },
  { name: 'OpenAI Blog', feedUrl: 'https://openai.com/blog/rss.xml', tier: 'T1' },
  { name: 'Qwen Blog', feedUrl: 'https://qwenlm.github.io/blog/index.xml', tier: 'T1' },
  { name: 'Google Developers Blog', feedUrl: 'https://developers.googleblog.com/feeds/posts/default', tier: 'T1' },
  { name: 'TensorFlow Blog', feedUrl: 'https://blog.tensorflow.org/feeds/posts/default', tier: 'T1' },
  { name: 'PyTorch Blog', feedUrl: 'https://pytorch.org/feed.xml', tier: 'T1' },
  { name: 'Microsoft Source AI', feedUrl: 'https://news.microsoft.com/source/topics/ai/feed/', tier: 'T1' },
  { name: 'AWS News Blog', feedUrl: 'https://aws.amazon.com/blogs/aws/feed/', tier: 'T1' },
  { name: 'Hugging Face Blog', feedUrl: 'https://huggingface.co/blog/feed.xml', tier: 'T1' },
  { name: 'NVIDIA Blog', feedUrl: 'https://blogs.nvidia.com/feed/', tier: 'T1' },
  { name: 'Mistral AI', feedUrl: 'https://mistral.ai/news/rss', tier: 'T1' },
  { name: 'LMSYS Blog', feedUrl: 'https://lmsys.org/blog/index.xml', tier: 'T1' },
  { name: 'vLLM Blog', feedUrl: 'https://blog.vllm.ai/index.xml', tier: 'T1' },

  // 中文科技媒体
  { name: 'IT之家', feedUrl: 'https://www.ithome.com/rss/', tier: 'T2' },
  { name: '少数派', feedUrl: 'https://sspai.com/feed', tier: 'T2' },
  { name: '36氪', feedUrl: 'https://www.36kr.com/feed', tier: 'T2' },
  { name: '机器之心', feedUrl: 'https://www.jiqizhixin.com/rss', tier: 'T2' },
  { name: '钛媒体', feedUrl: 'https://www.tmtpost.com/rss', tier: 'T2' },
  { name: '品玩', feedUrl: 'https://www.pingwest.com/feed', tier: 'T2' },
  { name: '雷峰网', feedUrl: 'https://www.leiphone.com/feed', tier: 'T2' },

  // Newsletter / 独立分析
  { name: 'One Useful Thing', feedUrl: 'https://www.oneusefulthing.org/feed', tier: 'T2' },
  { name: 'Ahead of AI', feedUrl: 'https://magazine.sebastianraschka.com/feed', tier: 'T2' },
  { name: 'AI Snake Oil', feedUrl: 'https://www.aisnakeoil.com/feed', tier: 'T2' },
  { name: 'Ben Evans', feedUrl: 'https://www.ben-evans.com/benedictevans?format=rss', tier: 'T2' },
  { name: 'SemiAnalysis', feedUrl: 'https://newsletter.semianalysis.com/feed', tier: 'T2' },
  { name: 'ChinaTalk', feedUrl: 'https://www.chinatalk.media/feed', tier: 'T2' },
  { name: 'Pragmatic Engineer', feedUrl: 'https://newsletter.pragmaticengineer.com/feed', tier: 'T2' },

  // 社区 / 聚合
  { name: 'Hacker News 高分', feedUrl: 'https://hnrss.org/frontpage?points=100', tier: 'T2' },
  { name: 'Hacker News Best', feedUrl: 'https://hnrss.org/best', tier: 'T2' },
  { name: 'Reddit LocalLLaMA', feedUrl: 'https://www.reddit.com/r/LocalLLaMA/.rss', tier: 'T2' },
  { name: 'OpenRouter Announcements', feedUrl: 'https://openrouter.ai/announcements/rss.xml', tier: 'T2' },
];

async function probe(c: Candidate): Promise<{ ok: boolean; items: number; latest: string; sample: string; reason?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch(c.feedUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
        accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, items: 0, latest: '-', sample: '-', reason: `HTTP ${response.status}` };
    const items = parseFeed(text);
    const dated = items
      .map(item => item.publishedAt?.toISOString() ?? '')
      .filter(Boolean)
      .sort();
    const keyed = items.filter(item => identityKeyForUrl(item.url || '') !== null || item.url.startsWith('guid:'));
    return {
      ok: items.length > 0,
      items: items.length,
      latest: dated.at(-1)?.slice(0, 10) ?? '无日期',
      sample: items[0]?.title.slice(0, 42) ?? '-',
      reason: keyed.length < items.length ? `${items.length - keyed.length} 条无可用链接` : undefined,
    };
  } catch (error) {
    return { ok: false, items: 0, latest: '-', sample: '-', reason: error instanceof Error ? error.message.slice(0, 40) : 'error' };
  } finally {
    clearTimeout(timer);
  }
}

const results = [];
for (const candidate of CANDIDATES) {
  const result = await probe(candidate);
  results.push({ ...candidate, ...result });
  const mark = result.ok ? '✅' : '❌';
  console.log(`${mark} ${String(result.items).padStart(3)} 条  ${candidate.tier}  ${candidate.name.padEnd(22)} ${candidate.feedUrl}${result.reason ? `  (${result.reason})` : ''}`);
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(results.filter(r => r.ok), null, 2));
}
