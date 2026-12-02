// AI 日报「原文核验」纯函数 + 注入式抓取单测。
// 不连数据库、不访问外网：网络入口 verifyItem({ fetchPage }) 全部替换为假实现。

import { describe, expect, it, vi } from 'vitest';
import {
  DATE_TOLERANCE_HOURS,
  NUMBER_HIT_THRESHOLD,
  TITLE_SIMILARITY_THRESHOLD,
  VERIFY_MAX_BODY_BYTES,
  VERIFY_MAX_REDIRECTS,
  VERIFY_MAX_TEXT_CHARS,
  VERIFY_TIMEOUT_MS,
  dateDeltaHours,
  extractKeyNumbers,
  numbersHitRate,
  parsePage,
  pickBestTitle,
  titleMatches,
  titleSimilarity,
  verifyItem,
  type FetchedPage,
  type FetchPage,
} from '../services/insight/verify.js';

interface PageFixture {
  ogTitle?: string;
  title?: string;
  h1?: string;
  metaDate?: string;
  jsonLdDate?: string;
  timeDatetime?: string;
  body?: string;
}

function buildHtml(options: PageFixture = {}): string {
  const head = [
    options.ogTitle ? `<meta property="og:title" content="${options.ogTitle}" />` : '',
    options.title ? `<title>${options.title}</title>` : '',
    options.metaDate
      ? `<meta property="article:published_time" content="${options.metaDate}" />`
      : '',
    options.jsonLdDate
      ? `<script type="application/ld+json">${JSON.stringify({
          '@context': 'https://schema.org',
          '@type': 'NewsArticle',
          datePublished: options.jsonLdDate,
        })}</script>`
      : '',
  ].join('');
  const body = [
    options.h1 ? `<h1>${options.h1}</h1>` : '',
    options.timeDatetime ? `<time datetime="${options.timeDatetime}">发布时间</time>` : '',
    `<article><p>${options.body ?? ''}</p></article>`,
  ].join('');
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function fakeFetch(status: number, body: string): FetchPage {
  return async () => ({ status, body });
}

function fetchReturning(page: FetchedPage): FetchPage {
  return async () => page;
}

const MATCHING_TITLE = 'OpenAI releases GPT-5.5 with 40% speed boost';
const MATCHING_BODY =
  'OpenAI releases GPT-5.5 with 40% speed boost, the company said on Monday. The new model is available now.';

describe('extractKeyNumbers 关键数字提取', () => {
  it('版本号 5.5 保留小数', () => {
    expect(extractKeyNumbers('OpenAI 发布 GPT-5.5')).toEqual(['5.5']);
  });

  it('百分号 40% 只保留数字本体', () => {
    expect(extractKeyNumbers('性能提升 40%')).toEqual(['40']);
  });

  it('货币 + 单位后缀 $300M 只保留数字本体', () => {
    expect(extractKeyNumbers('完成 $300M 融资')).toEqual(['300']);
  });

  it('中文数量单位「2 倍」', () => {
    expect(extractKeyNumbers('推理速度快 2 倍')).toEqual(['2']);
  });

  it('千分位归一为纯数字', () => {
    expect(extractKeyNumbers('1,000 万用户')).toEqual(['1000']);
  });

  it('小数末尾 0 与前导 0 归一，重复数字去重', () => {
    expect(extractKeyNumbers('版本 v2.0 与 2.00，共 05 家')).toEqual(['2', '5']);
    expect(extractKeyNumbers('4.5 和 4.50')).toEqual(['4.5']);
  });

  it('没有数字返回空数组', () => {
    expect(extractKeyNumbers('OpenAI 发布新模型')).toEqual([]);
    expect(extractKeyNumbers('')).toEqual([]);
  });
});

describe('numbersHitRate 关键数字命中率', () => {
  it('全部命中返回 1', () => {
    expect(numbersHitRate(['5.5', '40'], 'GPT-5.5 性能提升 40%')).toBe(1);
  });

  it('部分命中返回比例', () => {
    expect(numbersHitRate(['5.5', '40', '300'], 'GPT-5.5 性能提升 40%')).toBeCloseTo(2 / 3, 6);
    expect(numbersHitRate(['5.5', '40', '300'], 'GPT-5.5 发布')).toBeCloseTo(1 / 3, 6);
  });

  it('全不命中返回 0', () => {
    expect(numbersHitRate(['5.5', '40'], 'OpenAI 发布新模型')).toBe(0);
  });

  it('标题无数字时无需校验，返回 1', () => {
    expect(numbersHitRate([], '任意正文')).toBe(1);
  });

  it('千分位与纯数字等价命中', () => {
    expect(numbersHitRate(['1000'], '用户数达到 1,000 万')).toBe(1);
  });

  it('按 token 精确匹配，避免 40 被 400 误命中', () => {
    expect(numbersHitRate(['40'], '共 400 名员工')).toBe(0);
  });

  it('正文带百分号也能命中 40', () => {
    expect(numbersHitRate(['40'], '增长 40%')).toBe(1);
  });
});

describe('dateDeltaHours 日期偏离判定', () => {
  it('同一时刻偏离 0 小时', () => {
    expect(dateDeltaHours('2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')).toBe(0);
  });

  it('相差 48 小时（边界，不算超出）', () => {
    expect(dateDeltaHours('2026-12-01T00:00:00.000Z', '2026-12-03T00:00:00.000Z')).toBe(48);
  });

  it('超过 48 小时', () => {
    expect(dateDeltaHours('2026-12-01T00:00:00.000Z', '2026-12-03T05:00:00.000Z')).toBe(53);
  });

  it('方向无关，取绝对值', () => {
    expect(dateDeltaHours('2026-12-03T05:00:00.000Z', '2026-12-01T00:00:00.000Z')).toBe(53);
  });

  it('支持 YYYY-MM-DD 日期', () => {
    expect(dateDeltaHours('2026-12-01', '2026-12-03')).toBe(48);
  });

  it('任一侧缺失或非法返回 null（日期缺失不参与判定）', () => {
    expect(dateDeltaHours('2026-12-01', null)).toBeNull();
    expect(dateDeltaHours(null, '2026-12-01')).toBeNull();
    expect(dateDeltaHours(undefined, undefined)).toBeNull();
    expect(dateDeltaHours('not-a-date', '2026-12-01')).toBeNull();
  });
});

describe('titleSimilarity / titleMatches / pickBestTitle 标题匹配', () => {
  const candidate = 'OpenAI releases GPT-5.5 to all users';

  it('完全一致视为匹配', () => {
    expect(titleSimilarity(candidate, candidate)).toBe(1);
    expect(titleMatches(candidate, candidate)).toBe(true);
  });

  it('轻微改写仍视为匹配（≥ 0.6）', () => {
    expect(titleMatches(candidate, 'OpenAI releases GPT-5.5 for all users')).toBe(true);
  });

  it('无关标题不匹配', () => {
    expect(titleMatches(candidate, 'NASA launches new Mars rover')).toBe(false);
    expect(titleSimilarity(candidate, 'NASA launches new Mars rover')).toBeLessThan(
      TITLE_SIMILARITY_THRESHOLD
    );
  });

  it('空标题不匹配', () => {
    expect(titleSimilarity('', candidate)).toBe(0);
    expect(titleMatches('', candidate)).toBe(false);
    expect(titleMatches(candidate, '   ')).toBe(false);
  });

  it('从多个页面标题里挑最相似的一个', () => {
    const best = pickBestTitle('OpenAI releases GPT-5.5', [
      'TechCrunch - AI News',
      'OpenAI releases GPT-5.5 model',
    ]);
    expect(best?.title).toBe('OpenAI releases GPT-5.5 model');
    expect(best?.similarity).toBeGreaterThanOrEqual(TITLE_SIMILARITY_THRESHOLD);
  });

  it('空候选列表返回 null', () => {
    expect(pickBestTitle('OpenAI releases GPT-5.5', [])).toBeNull();
  });
});

describe('parsePage HTML 解析', () => {
  it('标题候选按 og:title → <title> → h1 排序并去重', () => {
    const parsed = parsePage(
      buildHtml({ ogTitle: 'OG 标题', title: 'Title 标题', h1: 'H1 标题', body: '正文' })
    );
    expect(parsed.titleCandidates).toEqual(['OG 标题', 'Title 标题', 'H1 标题']);

    const deduped = parsePage(
      buildHtml({ ogTitle: '同一个标题', title: '同一个标题', h1: '同一个标题', body: '正文' })
    );
    expect(deduped.titleCandidates).toEqual(['同一个标题']);
  });

  it('日期优先取 article:published_time', () => {
    const parsed = parsePage(
      buildHtml({
        metaDate: '2026-11-30T08:00:00+08:00',
        jsonLdDate: '2026-11-29T00:00:00.000Z',
        timeDatetime: '2026-11-28T00:00:00.000Z',
        body: '正文',
      })
    );
    expect(parsed.publishedAt).toBe('2026-11-30T08:00:00+08:00');
  });

  it('meta 日期非法时回退 JSON-LD datePublished', () => {
    const parsed = parsePage(
      buildHtml({
        metaDate: 'not-a-date',
        jsonLdDate: '2026-11-29T00:00:00.000Z',
        timeDatetime: '2026-11-28T00:00:00.000Z',
        body: '正文',
      })
    );
    expect(parsed.publishedAt).toBe('2026-11-29T00:00:00.000Z');
  });

  it('无 meta / JSON-LD 时回退 <time datetime>', () => {
    const parsed = parsePage(
      buildHtml({ timeDatetime: '2026-11-28T00:00:00.000Z', body: '正文' })
    );
    expect(parsed.publishedAt).toBe('2026-11-28T00:00:00.000Z');
  });

  it('JSON-LD 支持数组 / @graph 嵌套', () => {
    const jsonLd = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebPage' },
        { '@type': 'NewsArticle', datePublished: '2026-11-27T00:00:00.000Z' },
      ],
    });
    const parsed = parsePage(
      `<html><head><script type="application/ld+json">${jsonLd}</script></head><body><p>正文</p></body></html>`
    );
    expect(parsed.publishedAt).toBe('2026-11-27T00:00:00.000Z');
  });

  it('正文取 article 文本；过长时截断 5000 字', () => {
    const parsed = parsePage(buildHtml({ body: 'A'.repeat(6_000) }));
    expect(parsed.bodyText.length).toBe(VERIFY_MAX_TEXT_CHARS);
    expect(parsed.bodyText.startsWith('A')).toBe(true);
  });

  it('没有 article/main 时回退 body 文本', () => {
    const parsed = parsePage(
      '<html><body><div><p>OpenAI 发布 GPT-5.5，性能提升 40%。</p></div></body></html>'
    );
    expect(parsed.bodyText).toContain('GPT-5.5');
  });

  it('script/style 噪声不进入正文', () => {
    const parsed = parsePage(
      '<html><body><article><p>正文内容</p><script>window.secret = "噪音";</script></article></body></html>'
    );
    expect(parsed.bodyText).toContain('正文内容');
    expect(parsed.bodyText).not.toContain('window.secret');
  });
});

describe('verifyItem 判定（注入式抓取，不联网）', () => {
  const item = {
    title: MATCHING_TITLE,
    url: 'https://example.com/openai-gpt-55',
    publishedAt: '2026-12-01T00:00:00.000Z',
  };

  it('标题、日期、关键数字全部对上 → verified', async () => {
    const page = buildHtml({
      ogTitle: MATCHING_TITLE,
      metaDate: '2026-12-01T07:00:00.000Z',
      body: MATCHING_BODY,
    });
    await expect(verifyItem(item, { fetchPage: fakeFetch(200, page) })).resolves.toBe('verified');
  });

  it('抓取返回非 2xx → unverified', async () => {
    const page = buildHtml({ ogTitle: MATCHING_TITLE, body: MATCHING_BODY });
    await expect(verifyItem(item, { fetchPage: fakeFetch(404, page) })).resolves.toBe('unverified');
    await expect(verifyItem(item, { fetchPage: fakeFetch(500, page) })).resolves.toBe('unverified');
  });

  it('抓取抛异常（超时 / DNS / TLS）→ unverified，且不向上抛', async () => {
    const failing: FetchPage = async () => {
      throw new Error('ETIMEDOUT');
    };
    await expect(verifyItem(item, { fetchPage: failing })).resolves.toBe('unverified');
  });

  it('抓取实现返回异常对象 → unverified', async () => {
    const weird: FetchPage = async () => undefined as unknown as FetchedPage;
    await expect(verifyItem(item, { fetchPage: weird })).resolves.toBe('unverified');
  });

  it('标题相似度 < 0.6 → unverified（不是同一篇原文）', async () => {
    const page = buildHtml({
      ogTitle: 'NASA launches new Mars rover mission',
      metaDate: '2026-12-01T00:00:00.000Z',
      body: 'NASA launches new Mars rover mission to study the red planet.',
    });
    await expect(verifyItem(item, { fetchPage: fakeFetch(200, page) })).resolves.toBe('unverified');
  });

  it('页面完全没有标题 → unverified', async () => {
    await expect(
      verifyItem(item, { fetchPage: fakeFetch(200, '<html><body></body></html>') })
    ).resolves.toBe('unverified');
  });

  it('日期偏离 publishedAt 超过 48h → partial', async () => {
    const page = buildHtml({
      ogTitle: MATCHING_TITLE,
      metaDate: '2026-12-10T00:00:00.000Z',
      body: MATCHING_BODY,
    });
    await expect(verifyItem(item, { fetchPage: fakeFetch(200, page) })).resolves.toBe('partial');
  });

  it('日期偏离恰好 48h（边界）→ verified', async () => {
    const page = buildHtml({
      ogTitle: MATCHING_TITLE,
      metaDate: '2026-12-03T00:00:00.000Z',
      body: MATCHING_BODY,
    });
    await expect(verifyItem(item, { fetchPage: fakeFetch(200, page) })).resolves.toBe('verified');
  });

  it('页面无发布日期、条目有 publishedAt → 不做日期判定 → verified', async () => {
    const page = buildHtml({ ogTitle: MATCHING_TITLE, body: MATCHING_BODY });
    await expect(verifyItem(item, { fetchPage: fakeFetch(200, page) })).resolves.toBe('verified');
  });

  it('条目 publishedAt 为 null → 不做日期判定 → verified', async () => {
    const page = buildHtml({
      ogTitle: MATCHING_TITLE,
      metaDate: '2026-12-10T00:00:00.000Z',
      body: MATCHING_BODY,
    });
    await expect(
      verifyItem({ ...item, publishedAt: null }, { fetchPage: fakeFetch(200, page) })
    ).resolves.toBe('verified');
  });

  it('关键数字命中不足（< 60%）→ partial', async () => {
    const page = buildHtml({
      ogTitle: MATCHING_TITLE,
      body: 'OpenAI announced a new model today, with no figures disclosed in this article.',
    });
    const noDateItem = { ...item, publishedAt: null };
    await expect(verifyItem(noDateItem, { fetchPage: fakeFetch(200, page) })).resolves.toBe(
      'partial'
    );
  });

  it('标题无关键数字、日期缺失 → verified（无数字约束）', async () => {
    const noNumberItem = {
      title: 'OpenAI releases a new model',
      url: 'https://example.com/openai-new-model',
      publishedAt: null,
    };
    const page = buildHtml({
      ogTitle: 'OpenAI releases a new model',
      body: 'OpenAI releases a new model for developers.',
    });
    await expect(verifyItem(noNumberItem, { fetchPage: fakeFetch(200, page) })).resolves.toBe(
      'verified'
    );
  });

  it('无 og:title / <title> 时用 h1 匹配 → verified', async () => {
    const page = '<html><body><h1>OpenAI releases GPT-5.5 with 40% speed boost</h1><p>OpenAI releases GPT-5.5 with 40% speed boost.</p></body></html>';
    await expect(verifyItem({ ...item, publishedAt: null }, { fetchPage: fakeFetch(200, page) }))
      .resolves.toBe('verified');
  });

  it('非法 URL / 空标题 → unverified，且不调用抓取', async () => {
    const spy = vi.fn(async () => ({ status: 200, body: buildHtml({ body: '正文' }) }));
    await expect(
      verifyItem({ ...item, url: 'not-a-url' }, { fetchPage: spy })
    ).resolves.toBe('unverified');
    await expect(
      verifyItem({ ...item, title: '   ' }, { fetchPage: spy })
    ).resolves.toBe('unverified');
    expect(spy).not.toHaveBeenCalled();
  });

  it('非法 HTML 不抛异常，按缺标题判 unverified', async () => {
    await expect(
      verifyItem(item, { fetchPage: fetchReturning({ status: 200, body: '<<<>>>' }) })
    ).resolves.toBe('unverified');
  });
});

describe('核验参数常量与契约一致', () => {
  it('10s 超时 / 200KB 截断 / 3 次重定向 / 5000 字正文', () => {
    expect(VERIFY_TIMEOUT_MS).toBe(10_000);
    expect(VERIFY_MAX_BODY_BYTES).toBe(200 * 1024);
    expect(VERIFY_MAX_REDIRECTS).toBe(3);
    expect(VERIFY_MAX_TEXT_CHARS).toBe(5_000);
  });

  it('判定阈值：标题 0.6、日期 48h、数字命中 0.6', () => {
    expect(TITLE_SIMILARITY_THRESHOLD).toBe(0.6);
    expect(DATE_TOLERANCE_HOURS).toBe(48);
    expect(NUMBER_HIT_THRESHOLD).toBe(0.6);
  });
});
