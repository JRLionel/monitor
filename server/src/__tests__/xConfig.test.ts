import { describe, expect, it } from 'vitest';
import {
  normalizeAccounts,
  normalizeApiKey,
  X_ACCOUNTS_LIMIT,
  XConfigError,
} from '../services/x/config.js';

describe('X 账号规范化', () => {
  it('去掉 @、空白并保持首次出现的写法', () => {
    expect(normalizeAccounts([' @OpenAI ', '@AnthropicAI', 'openai'])).toEqual([
      'OpenAI',
      'AnthropicAI',
    ]);
  });

  it('大小写不敏感去重', () => {
    expect(normalizeAccounts(['SamAltman', 'samaltman', 'SAMALTMAN'])).toEqual(['SamAltman']);
  });

  it('忽略空字符串项', () => {
    expect(normalizeAccounts(['', '  ', '@', 'OpenAI'])).toEqual(['OpenAI']);
  });

  it('拒绝非法账号名（连字符 / 超长 / 特殊字符）', () => {
    expect(() => normalizeAccounts(['open-ai'])).toThrow(XConfigError);
    expect(() => normalizeAccounts(['a'.repeat(16)])).toThrow(XConfigError);
    expect(() => normalizeAccounts(['用户'])).toThrow(XConfigError);
  });

  it('拒绝非数组输入', () => {
    expect(() => normalizeAccounts('OpenAI')).toThrow(XConfigError);
    expect(() => normalizeAccounts([123])).toThrow(XConfigError);
  });

  it('超过上限时报错', () => {
    const many = Array.from({ length: X_ACCOUNTS_LIMIT + 1 }, (_, i) => `acct_${i}`);
    expect(() => normalizeAccounts(many)).toThrow(/最多订阅/);
  });

  it('允许空数组（清空订阅）', () => {
    expect(normalizeAccounts([])).toEqual([]);
  });
});

describe('X API Key 规范化', () => {
  it('undefined 表示不修改', () => {
    expect(normalizeApiKey(undefined)).toBeUndefined();
  });

  it('空字符串表示清除', () => {
    expect(normalizeApiKey('')).toBeNull();
    expect(normalizeApiKey('   ')).toBeNull();
  });

  it('正常 Key 去首尾空白后保留', () => {
    expect(normalizeApiKey('  tw_abcdefgh12345678  ')).toBe('tw_abcdefgh12345678');
  });

  it('过短或过长报错', () => {
    expect(() => normalizeApiKey('short')).toThrow(XConfigError);
    expect(() => normalizeApiKey('k'.repeat(201))).toThrow(XConfigError);
  });

  it('非字符串报错', () => {
    expect(() => normalizeApiKey(123)).toThrow(XConfigError);
  });
});
