// 信源管理纯函数测试：slug 生成/清洗、feedUrl 校验、interval 边界、SourceDTO 映射。
// 不连数据库、不访问网络：只调用 sourceAdmin 中导出的纯函数。
import { describe, expect, it } from 'vitest';
import {
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  SourceValidationError,
  generateSourceSlug,
  normalizeFeedUrl,
  slugifyHostname,
  sourceDto,
  validateIntervalMinutes,
} from '../services/news/sourceAdmin.js';

describe('slug 生成与主机名清洗', () => {
  it('去掉 www. 前缀并把非字母数字折叠为连字符', () => {
    expect(slugifyHostname('www.Example.COM')).toBe('example-com');
    expect(slugifyHostname('feeds.DeepMind.google')).toBe('feeds-deepmind-google');
    expect(slugifyHostname('www.microsoft.com')).toBe('microsoft-com');
  });

  it('清洗后为空时回落到 feed', () => {
    expect(slugifyHostname('---')).toBe('feed');
    expect(slugifyHostname('')).toBe('feed');
  });

  it('生成 rss-<主机名>-<4 位后缀>，后缀可注入且统一小写', () => {
    expect(generateSourceSlug('https://www.Example.com/feed.xml', 'AB12')).toBe(
      'rss-example-com-ab12'
    );
    expect(generateSourceSlug('https://feeds.bbci.co.uk/news/rss.xml', 'x9y8')).toBe(
      'rss-feeds-bbci-co-uk-x9y8'
    );
  });

  it('默认随机后缀为 4 位小写字母数字', () => {
    expect(generateSourceSlug('https://www.example.com/rss')).toMatch(
      /^rss-example-com-[a-z0-9]{4}$/
    );
  });

  it('无法解析的 URL 回落到 rss-feed- 前缀', () => {
    expect(generateSourceSlug('not a url', 'zzzz')).toBe('rss-feed-zzzz');
  });
});

describe('feedUrl 校验', () => {
  it('接受 http / https 并规范化', () => {
    expect(normalizeFeedUrl('https://example.com/rss.xml')).toBe('https://example.com/rss.xml');
    expect(normalizeFeedUrl('  http://example.com/feed  ')).toBe('http://example.com/feed');
    expect(normalizeFeedUrl('https://Example.com/feed?x=1')).toBe('https://example.com/feed?x=1');
  });

  it('拒绝非 http(s) 协议', () => {
    expect(() => normalizeFeedUrl('ftp://example.com/rss')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl('file:///tmp/rss.xml')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl('javascript:alert(1)')).toThrow(SourceValidationError);
  });

  it('拒绝无协议 / 非法 / 空值', () => {
    expect(() => normalizeFeedUrl('example.com/rss.xml')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl('not-a-url')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl('')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl('   ')).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl(undefined)).toThrow(SourceValidationError);
    expect(() => normalizeFeedUrl(123)).toThrow(SourceValidationError);
  });

  it('错误信息说明只支持 http/https', () => {
    expect(() => normalizeFeedUrl('ftp://example.com/rss')).toThrow(/http\/https/);
  });
});

describe('interval 边界', () => {
  it('下界 5 与上界 1440 合法', () => {
    expect(validateIntervalMinutes(MIN_INTERVAL_MINUTES)).toBe(5);
    expect(validateIntervalMinutes(MAX_INTERVAL_MINUTES)).toBe(1440);
    expect(validateIntervalMinutes(60)).toBe(60);
  });

  it('越界 4 / 1441 非法', () => {
    expect(() => validateIntervalMinutes(4)).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes(1441)).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes(0)).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes(-5)).toThrow(SourceValidationError);
  });

  it('非整数 / 非数字非法', () => {
    expect(() => validateIntervalMinutes(60.5)).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes('60')).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes(Number.NaN)).toThrow(SourceValidationError);
    expect(() => validateIntervalMinutes(undefined)).toThrow(SourceValidationError);
  });
});

describe('SourceDTO 映射', () => {
  const row = {
    id: 'src-1',
    slug: 'rss-openai-news',
    name: 'OpenAI News',
    kind: 'rss',
    tier: 'T1',
    enabled: true,
    intervalMinutes: 120,
    lastFetchAt: new Date('2026-12-02T00:30:00.000Z'),
    lastOkAt: new Date('2026-12-02T00:31:00.000Z'),
    nextFetchAt: new Date('2026-12-02T02:30:00.000Z'),
    failCount: 2,
    lastError: 'HTTP 503',
  };

  it('完整字段映射为契约结构，日期转 ISO 字符串', () => {
    expect(sourceDto(row, { itemCount: 12, selectedCount: 3 })).toEqual({
      id: 'src-1',
      slug: 'rss-openai-news',
      name: 'OpenAI News',
      kind: 'rss',
      tier: 'T1',
      enabled: true,
      intervalMinutes: 120,
      lastFetchAt: '2026-12-02T00:30:00.000Z',
      lastOkAt: '2026-12-02T00:31:00.000Z',
      nextFetchAt: '2026-12-02T02:30:00.000Z',
      failCount: 2,
      lastError: 'HTTP 503',
      itemCount: 12,
      selectedCount: 3,
    });
  });

  it('null 字段保持 null（新源 / 从未成功抓取）', () => {
    const dto = sourceDto(
      {
        ...row,
        enabled: false,
        lastFetchAt: null,
        lastOkAt: null,
        nextFetchAt: null,
        failCount: 0,
        lastError: null,
      },
      { itemCount: 0, selectedCount: 0 }
    );

    expect(dto.lastFetchAt).toBeNull();
    expect(dto.lastOkAt).toBeNull();
    expect(dto.nextFetchAt).toBeNull();
    expect(dto.lastError).toBeNull();
    expect(dto.failCount).toBe(0);
    expect(dto.itemCount).toBe(0);
    expect(dto.selectedCount).toBe(0);
    expect(dto.enabled).toBe(false);
  });
});
