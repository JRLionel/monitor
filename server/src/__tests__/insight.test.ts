// AI 资讯「判定 / 热点榜 / 日报」纯函数单测。
// 不连数据库、不调网络：只覆盖 heuristics.ts 里的公式与守门逻辑。

import { describe, it, expect } from 'vitest';
import {
  EVENT_SIMILARITY_THRESHOLD,
  beijingDateString,
  beijingDayWindow,
  computeHeat,
  hasConflictingNumbers,
  isOverviewGrounded,
  isSameEventText,
  reportTitle,
} from '../services/insight/heuristics.js';

const HOUR_MS = 3_600_000;

describe('computeHeat 热度公式', () => {
  const base = new Date('2026-12-02T00:00:00.000Z');
  const now = new Date(base.getTime());

  it('刚更新的事件：来源数 × 10 + 条目数封顶 5 后 × 2', () => {
    expect(computeHeat(3, 2, base, now)).toBe(34);
    expect(computeHeat(1, 1, base, now)).toBe(12);
  });

  it('条目数超过 5 按 5 封顶，避免同源刷量', () => {
    expect(computeHeat(2, 5, base, now)).toBe(30);
    expect(computeHeat(2, 9, base, now)).toBe(30);
  });

  it('24 小时半衰：每过一天热度减半', () => {
    const oneDayAgo = new Date(base.getTime() - 24 * HOUR_MS);
    const twoDaysAgo = new Date(base.getTime() - 48 * HOUR_MS);

    expect(computeHeat(3, 2, oneDayAgo, now)).toBeCloseTo(17, 6);
    expect(computeHeat(3, 2, twoDaysAgo, now)).toBeCloseTo(8.5, 6);
  });

  it('非整数半衰：12 小时衰减为 1/√2', () => {
    const halfDayAgo = new Date(base.getTime() - 12 * HOUR_MS);
    expect(computeHeat(3, 2, halfDayAgo, now)).toBeCloseTo(34 / Math.SQRT2, 6);
  });

  it('边界：lastSeenAt 在未来按 0 小时处理，不做放大', () => {
    const future = new Date(base.getTime() + 6 * HOUR_MS);
    expect(computeHeat(3, 2, future, now)).toBe(34);
  });

  it('边界：负数 / 空来源数与条目数归零', () => {
    expect(computeHeat(-3, -2, base, now)).toBe(0);
    expect(computeHeat(0, 0, base, now)).toBe(0);
  });
});

describe('beijingDayWindow 北京日窗口（UTC+8）', () => {
  it('普通日期：窗口为前一天 16:00Z 到当天 16:00Z', () => {
    const { start, end } = beijingDayWindow('2026-12-02');
    expect(start.toISOString()).toBe('2026-12-01T16:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-02T16:00:00.000Z');
    expect(end.getTime() - start.getTime()).toBe(24 * HOUR_MS);
  });

  it('跨月：2026-03-01 的窗口从 2 月最后一天开始', () => {
    const { start, end } = beijingDayWindow('2026-03-01');
    expect(start.toISOString()).toBe('2026-02-28T16:00:00.000Z');
    expect(end.toISOString()).toBe('2026-03-01T16:00:00.000Z');
  });

  it('跨年：2026-01-01 的窗口落在 2025-12-31', () => {
    const { start, end } = beijingDayWindow('2026-01-01');
    expect(start.toISOString()).toBe('2025-12-31T16:00:00.000Z');
    expect(end.toISOString()).toBe('2026-01-01T16:00:00.000Z');
  });

  it('闰年 2 月 29 日可正常取窗口', () => {
    const { start, end } = beijingDayWindow('2028-02-29');
    expect(start.toISOString()).toBe('2028-02-28T16:00:00.000Z');
    expect(end.toISOString()).toBe('2028-02-29T16:00:00.000Z');
  });

  it('非法日期抛错', () => {
    expect(() => beijingDayWindow('2026-02-30')).toThrow();
    expect(() => beijingDayWindow('2026/12/02')).toThrow();
    expect(() => beijingDayWindow('')).toThrow();
  });
});

describe('beijingDateString / reportTitle', () => {
  it('UTC 16:00 之后属于北京次日', () => {
    expect(beijingDateString(new Date('2026-12-01T16:30:00.000Z'))).toBe('2026-12-02');
    expect(beijingDateString(new Date('2026-12-01T15:59:59.000Z'))).toBe('2026-12-01');
  });

  it('日报标题去掉前导零', () => {
    expect(reportTitle('2026-12-02')).toBe('AI 日报 · 12月2日');
    expect(reportTitle('2026-01-09')).toBe('AI 日报 · 1月9日');
  });
});

describe('hasConflictingNumbers 数字冲突守门', () => {
  it('双方都有数字且零交集 → 冲突（不同事件）', () => {
    expect(hasConflictingNumbers('iPhone 17 发布', 'iPhone 18 发布')).toBe(true);
    expect(hasConflictingNumbers('GPT-4.5 上线', 'GPT-4.6 上线')).toBe(true);
    expect(hasConflictingNumbers('上下文 200000 tokens', '上下文 300000 tokens')).toBe(true);
  });

  it('数字有交集 → 不冲突', () => {
    expect(hasConflictingNumbers('iPhone 17 发布', 'Apple iPhone 17 Pro 发布')).toBe(false);
    expect(hasConflictingNumbers('1,000 亿美元融资', '融资 1000 亿美元')).toBe(false);
  });

  it('只有一方有数字（或都没数字）→ 不冲突', () => {
    expect(hasConflictingNumbers('OpenAI 发布新模型', 'OpenAI 发布 GPT-5')).toBe(false);
    expect(hasConflictingNumbers('OpenAI 发布新模型', 'OpenAI 推出新模型')).toBe(false);
  });
});

describe('isSameEventText 聚类相似度守门', () => {
  it('同题不同措辞 + 数字一致 → 合并', () => {
    expect(
      isSameEventText(
        'OpenAI releases GPT-5.2 model for all users',
        'OpenAI releases GPT-5.2 model to all users'
      )
    ).toBe(true);
  });

  it('文本相近但数字冲突 → 不合并（守门优先）', () => {
    expect(
      hasConflictingNumbers(
        'OpenAI releases GPT-5.2 model for all users',
        'OpenAI releases GPT-6 model for all users'
      )
    ).toBe(true);
    expect(
      isSameEventText(
        'OpenAI releases GPT-5.2 model for all users',
        'OpenAI releases GPT-6 model for all users'
      )
    ).toBe(false);
  });

  it('无关内容 → 不合并', () => {
    expect(isSameEventText('OpenAI releases new model', 'NASA launches rocket to Mars')).toBe(false);
  });

  it('阈值可调：默认 0.55，抬高阈值后边界样本被拒绝', () => {
    const a = 'Anthropic releases Claude Opus 4.5';
    const b = 'Anthropic releases Claude Opus 4.5 for everyone';
    expect(EVENT_SIMILARITY_THRESHOLD).toBe(0.55);
    expect(isSameEventText(a, b, 0.75)).toBe(true);
    expect(isSameEventText(a, b, 0.85)).toBe(false);
  });

  it('空文本不合并', () => {
    expect(isSameEventText('', 'OpenAI releases GPT-5')).toBe(false);
    expect(isSameEventText('  ', '')).toBe(false);
  });
});

describe('isOverviewGrounded 日报总述 grounded 校验', () => {
  const itemTexts = [
    'Anthropic 发布 Claude，上下文提升到 200000 tokens',
    'OpenAI 推出新模型，支持 GPT 5.2',
  ];

  it('数字在条目文字中 → 通过', () => {
    expect(isOverviewGrounded('今日上下文提升到 200000 tokens，OpenAI 与 Anthropic 均有动作', itemTexts)).toBe(true);
  });

  it('数字不在条目文字中 → 否决', () => {
    expect(isOverviewGrounded('上下文提升到 300000 tokens', itemTexts)).toBe(false);
    expect(isOverviewGrounded('本轮融资 100000 美元', itemTexts)).toBe(false);
  });

  it('模型编造条目里没有的公司 / 产品名 → 否决', () => {
    expect(isOverviewGrounded('Meta 发布新模型', itemTexts)).toBe(false);
    expect(isOverviewGrounded('谷歌发布 Gemini 4 Pro', itemTexts)).toBe(false);
  });

  it('连续大写拉丁词必须能在条目中找到', () => {
    expect(isOverviewGrounded('发布 OPENAI GPT 新版', ['OpenAI GPT 新版发布'])).toBe(true);
    expect(isOverviewGrounded('发布 OPENAI GPT 新版', ['微软发布新模型'])).toBe(false);
  });

  it('泛化技术缩写（AI/API/GPU）不算编造', () => {
    expect(isOverviewGrounded('AI 领域今日有新进展', ['Anthropic 发布 Claude 新版本'])).toBe(true);
  });

  it('空总述或空条目 → 不通过', () => {
    expect(isOverviewGrounded('', itemTexts)).toBe(false);
    expect(isOverviewGrounded('今日有重要更新', [])).toBe(false);
  });

  it('千分位数字会归一后比对', () => {
    expect(isOverviewGrounded('上下文达到 1,000,000 tokens', ['上下文 1000000 tokens'])).toBe(true);
  });
});
