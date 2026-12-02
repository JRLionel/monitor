import { describe, expect, it } from 'vitest';
import {
  EVENT_BRIDGE_MAX_HOURS,
  hasCjk,
  isCrossLanguageSameEvent,
  isSameEventText,
  strongLatinTokens,
} from '../services/insight/heuristics.js';

describe('跨语言事件桥接：strongLatinTokens', () => {
  it('提取公司名与版本号，过滤常见虚词', () => {
    const tokens = strongLatinTokens('OpenAI releases GPT-5.5 with 2x reasoning speed');
    expect(tokens).toContain('openai');
    expect(tokens).toContain('gpt-5.5');
    expect(tokens).not.toContain('releases');
    expect(tokens).not.toContain('with');
    expect(tokens).not.toContain('speed');
  });

  it('中文标题里的拉丁专名同样能提取（大小写归一）', () => {
    const tokens = strongLatinTokens('OpenAI 发布 GPT-5.5，推理速度提升 2 倍');
    expect(tokens).toContain('openai');
    expect(tokens).toContain('gpt-5.5');
  });

  it('纯小写普通词不算强 token', () => {
    expect(strongLatinTokens('a new model release today')).toEqual([]);
  });
});

describe('跨语言事件桥接：hasCjk / isCrossLanguageSameEvent', () => {
  const en = 'OpenAI releases GPT-5.5 with 2x reasoning speed';
  const zh = 'OpenAI 发布 GPT-5.5，推理速度提升 2 倍、API 价格下降 40%';

  it('书写系统判定', () => {
    expect(hasCjk(zh)).toBe(true);
    expect(hasCjk(en)).toBe(false);
  });

  it('共享版本号 + 48 小时内 → 同一事件', () => {
    expect(isCrossLanguageSameEvent(en, zh, 1)).toBe(true);
    expect(isCrossLanguageSameEvent(zh, en, EVENT_BRIDGE_MAX_HOURS)).toBe(true);
  });

  it('超出时间窗 → 不合并', () => {
    expect(isCrossLanguageSameEvent(en, zh, EVENT_BRIDGE_MAX_HOURS + 1)).toBe(false);
  });

  it('版本号冲突（5.5 vs 5.6）→ 不合并', () => {
    const other = 'OpenAI 发布 GPT-5.6，推理速度提升 2 倍';
    expect(isCrossLanguageSameEvent(en, other, 1)).toBe(false);
  });

  it('同一书写系统不触发跨语言桥接', () => {
    const zh2 = 'OpenAI 推出 GPT-5.5，API 降价 40%';
    expect(isCrossLanguageSameEvent(zh, zh2, 1)).toBe(false);
  });

  it('没有共享专名 → 不合并', () => {
    const unrelated = 'Anthropic 发布 Claude Opus 5，代码能力提升';
    expect(isCrossLanguageSameEvent(en, unrelated, 1)).toBe(false);
  });

  it('共享 ≥2 个专名（无版本号）也能桥接', () => {
    const a = 'Google DeepMind open-sources a new robotics model';
    const b = 'Google DeepMind 开源新的机器人模型，采用 Apache 2.0 许可';
    expect(isCrossLanguageSameEvent(a, b, 2)).toBe(true);
  });

  it('只按标题判断：摘要里顺带提到别家产品不应造成误连', () => {
    // 英文条目的摘要提到 "code and weights on Hugging Face"，但标题与 Hugging Face 条目无关；
    // 聚类只用标题做桥接，所以这里必须是 false。
    const a = 'Google DeepMind open-sources a new robotics model';
    const b = 'Hugging Face 上线模型排行榜新版本';
    expect(isCrossLanguageSameEvent(a, b, 1)).toBe(false);
  });

  it('时间未知（NaN/Infinity）→ 保守不合并', () => {
    expect(isCrossLanguageSameEvent(en, zh, Number.NaN)).toBe(false);
    expect(isCrossLanguageSameEvent(en, zh, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

describe('同语言聚类不受桥接影响', () => {
  it('同一个英文标题的不同改写仍然按字面相似度合并', () => {
    const a = 'Google DeepMind open-sources a new robotics model';
    const b = 'Google DeepMind open-sources a new robotics model for manipulation';
    expect(isSameEventText(a, b)).toBe(true);
  });

  it('不同事件（数字冲突）不合并', () => {
    const a = 'Model X 4.5 released with 40% price cut';
    const b = 'Model X 4.6 released with 40% price cut';
    expect(isSameEventText(a, b)).toBe(false);
  });
});
