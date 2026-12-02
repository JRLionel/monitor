// 事件「粗召回 + AI 同题复核」纯函数单测。
// 不连数据库、不调网络：覆盖 heuristics 的粗召回规则、relations 的输出解析与 pairKey 稳定性。
// 缓存读写（prisma）不在单测范围内。

import { describe, expect, it } from 'vitest';
import {
  EVENT_RECALL_MAX_HOURS,
  EVENT_RECALL_SIMILARITY_THRESHOLD,
  eventRecallScore,
  hasConflictingNumbers,
  isEventRecallCandidate,
} from '../services/insight/heuristics.js';
import {
  EVENT_REVIEW_BATCH_SIZE,
  EVENT_REVIEW_MAX_PAIRS,
  buildReviewUserContent,
  pairKeyFor,
  parseEventPairDecisions,
  type EventPair,
} from '../services/insight/relations.js';

describe('粗召回：时间窗', () => {
  const a = 'OpenAI releases GPT-5.5 with faster reasoning';
  const b = 'OpenAI 发布 GPT-5.5，推理速度提升';

  it('72 小时内允许召回，边界值也算在窗口内', () => {
    expect(EVENT_RECALL_MAX_HOURS).toBe(72);
    expect(isEventRecallCandidate(a, b, null, null, 1)).toBe(true);
    expect(isEventRecallCandidate(a, b, null, null, EVENT_RECALL_MAX_HOURS)).toBe(true);
  });

  it('超过 72 小时不召回（旧新闻不反复并进同题）', () => {
    expect(isEventRecallCandidate(a, b, null, null, EVENT_RECALL_MAX_HOURS + 1)).toBe(false);
  });

  it('时间未知（NaN / Infinity）保守不召回', () => {
    expect(isEventRecallCandidate(a, b, null, null, Number.NaN)).toBe(false);
    expect(isEventRecallCandidate(a, b, null, null, Number.POSITIVE_INFINITY)).toBe(false);
  });

  it('空标题不召回', () => {
    expect(isEventRecallCandidate('', b, null, null, 1)).toBe(false);
  });
});

describe('粗召回：标题相似度信号', () => {
  it('原文标题相似度 ≥ 0.30 即召回（Amazon Ergo 同题报道）', () => {
    const ergoNews = 'Amazon releases its first open-weight model, Ergo, to protect enterprise exhaust';
    const ergoPitch = "Amazon pitches open-weight model Ergo against China's top AI, but restricts resellers";
    const ergoDigest = '[AINews] Amazon Ergo 1.1T-A55B: new US Open Weights Leader... beating Thinky?';

    expect(
      isEventRecallCandidate(
        ergoNews,
        ergoPitch,
        '亚马逊发布首个开放权重模型 Ergo，主打企业数据保护',
        'Amazon 推出开放权重模型 Ergo，对标中国头部模型但限制商用',
        6
      )
    ).toBe(true);

    // 原文标题相似度不足，但中文标题相似度（AI 改写）达标
    expect(
      isEventRecallCandidate(
        ergoDigest,
        ergoPitch,
        'Amazon 发布 Ergo 开放权重模型：1.1T 参数、55B 激活',
        'Amazon 推出开放权重模型 Ergo，对标中国头部模型但限制商用',
        6
      )
    ).toBe(true);
  });

  it('中文标题相似度单独达标也召回（原文标题完全不同）', () => {
    const a = 'Company ships product update for developers';
    const b = 'Firm launches new developer hardware';
    const sharedZh = '同一家公司发布新一代产品，面向开发者';
    expect(eventRecallScore(a, b, sharedZh, sharedZh)).toBe(1);
    expect(isEventRecallCandidate(a, b, sharedZh, sharedZh, 10)).toBe(true);
  });

  it('Google 用 AI 重构搜索：三家报道的三对都召回（粗筛宁可多召回）', () => {
    const shift = {
      title: 'Google reportedly plans to ‘fundamentally shift’ Search with AI',
      titleZh: '报道称 Google 计划用 AI 彻底改造搜索',
    };
    const agent = {
      title:
        'Google reportedly plans to turn Search into a personal AI agent that emails, shops, and calls businesses',
      titleZh: 'Google据称计划2027年将搜索变为个人AI代理',
    };
    const traffic = {
      title:
        'Google is finally showing website owners how much traffic AI-powered search actually sends them',
      titleZh: 'Google Search Console 新增 AI 搜索流量追踪功能',
    };

    expect(
      isEventRecallCandidate(shift.title, agent.title, shift.titleZh, agent.titleZh, 3)
    ).toBe(true);
    expect(
      isEventRecallCandidate(shift.title, traffic.title, shift.titleZh, traffic.titleZh, 12)
    ).toBe(true);
    expect(
      isEventRecallCandidate(agent.title, traffic.title, agent.titleZh, traffic.titleZh, 5)
    ).toBe(true);
  });

  it('阈值常量是 0.30（低于严格合并阈值 0.55）', () => {
    expect(EVENT_RECALL_SIMILARITY_THRESHOLD).toBeCloseTo(0.3, 10);
  });
});

describe('粗召回：强拉丁 token 信号', () => {
  it('Amazon Ergo 中英标题对：共享 amazon + ergo 两个专名 → 召回', () => {
    const en = "Amazon releases its first open-weight model, Ergo, to protect enterprise 'exhaust'";
    const zh = 'Amazon 推出开放权重模型 Ergo，对标中国头部模型但限制商用';
    expect(isEventRecallCandidate(en, zh, null, null, 6)).toBe(true);
  });

  it('完全无关的两条资讯不召回', () => {
    const a = 'Valve cancels indie game showcase amid a deluge of AI slop';
    const b = 'Small robot startup raises seed round to build warehouse arms';
    expect(isEventRecallCandidate(a, b, null, null, 2)).toBe(false);
  });

  it('仅共享公司名（同一家公司的不同新闻）不召回', () => {
    const a = 'Google launches Gemini 5 for enterprise customers';
    const b = 'Google cuts 500 jobs in its cloud unit';
    expect(isEventRecallCandidate(a, b, null, null, 3)).toBe(false);
  });

  it('数字冲突不在粗召回阶段否决（交给 AI 复核）', () => {
    const a = 'Amazon Ergo 1.1T open weights model released';
    const b = 'Amazon Ergo 2.5T open weights model revealed';
    // 数字集合无交集 → 严格守门会判冲突
    expect(hasConflictingNumbers(a, b)).toBe(true);
    // 但粗召回仍然放行：同题报道可能只报一部分参数，由 AI 判断是否同一事件
    expect(isEventRecallCandidate(a, b, null, null, 1)).toBe(true);
  });
});

describe('AI 判定解析：parseEventPairDecisions', () => {
  it('same / different 正确映射', () => {
    const raw = JSON.stringify({
      decisions: [
        { index: 0, relation: 'same', confidence: 0.92 },
        { index: 1, relation: 'different', confidence: 0.61 },
      ],
    });
    expect(parseEventPairDecisions(raw)).toEqual([
      { index: 0, decision: 'same', confidence: 0.92 },
      { index: 1, decision: 'different', confidence: 0.61 },
    ]);
  });

  it('兼容 ```json 围栏与前后解释文字', () => {
    const raw = '复核结果如下：\n```json\n{"decisions":[{"index":3,"relation":"same","confidence":0.8}]}\n```\n以上。';
    expect(parseEventPairDecisions(raw)).toEqual([
      { index: 3, decision: 'same', confidence: 0.8 },
    ]);
  });

  it('非法 JSON / 缺 decisions / 空输出 → 空数组（视为没有决定）', () => {
    expect(parseEventPairDecisions('对不起，我无法判断这些配对。')).toEqual([]);
    expect(parseEventPairDecisions('')).toEqual([]);
    expect(parseEventPairDecisions('{"decisions": "same"}')).toEqual([]);
    expect(parseEventPairDecisions('{"answer":[]}')).toEqual([]);
    expect(parseEventPairDecisions('{not json')).toEqual([]);
  });

  it('confidence 缺失/越界/非法时兜底', () => {
    const raw = JSON.stringify({
      decisions: [
        { index: 0, relation: 'same' },
        { index: 1, relation: 'different', confidence: 5 },
        { index: 2, relation: 'same', confidence: -1 },
        { index: 3, relation: 'same', confidence: 'abc' },
      ],
    });
    expect(parseEventPairDecisions(raw)).toEqual([
      { index: 0, decision: 'same', confidence: 0.5 },
      { index: 1, decision: 'different', confidence: 1 },
      { index: 2, decision: 'same', confidence: 0 },
      { index: 3, decision: 'same', confidence: 0.5 },
    ]);
  });

  it('非法 relation / 非法 index / 重复 index 的条目被跳过', () => {
    const raw = JSON.stringify({
      decisions: [
        { index: 0, relation: 'maybe', confidence: 0.9 },
        { index: -1, relation: 'same', confidence: 0.9 },
        { index: 'x', relation: 'same', confidence: 0.9 },
        { index: 2, relation: 'same', confidence: 0.9 },
        { index: 2, relation: 'different', confidence: 0.1 },
      ],
    });
    expect(parseEventPairDecisions(raw)).toEqual([
      { index: 2, decision: 'same', confidence: 0.9 },
    ]);
  });
});

describe('pairKeyFor：配对键稳定性', () => {
  it('同一对交换顺序得到同一个 key', () => {
    const key = pairKeyFor('item-a', 'item-b');
    expect(pairKeyFor('item-b', 'item-a')).toBe(key);
    expect(key).toMatch(/^[0-9a-f]{40}$/);
  });

  it('不同配对得到不同 key', () => {
    expect(pairKeyFor('item-a', 'item-b')).not.toBe(pairKeyFor('item-a', 'item-c'));
  });
});

describe('复核批次与成本护栏常量', () => {
  it('每批 ≤10 对、每轮最多 40 对', () => {
    expect(EVENT_REVIEW_BATCH_SIZE).toBe(10);
    expect(EVENT_REVIEW_MAX_PAIRS).toBe(40);
    expect(EVENT_REVIEW_MAX_PAIRS % EVENT_REVIEW_BATCH_SIZE).toBe(0);
  });

  it('buildReviewUserContent 按编号拼装材料', () => {
    const pair: EventPair = {
      pairKey: 'k',
      a: {
        title: 'Amazon releases Ergo',
        titleZh: '亚马逊发布 Ergo',
        summary: 'open weights',
        publishedAt: new Date('2026-12-02T00:00:00.000Z'),
      },
      b: {
        title: 'Amazon pitches Ergo',
        titleZh: null,
        summary: null,
        publishedAt: null,
      },
    };
    const content = buildReviewUserContent([pair]);
    expect(content).toContain('【配对 0】');
    expect(content).toContain('A-标题：Amazon releases Ergo');
    expect(content).toContain('B-标题：Amazon pitches Ergo');
    expect(content).toContain('（无）');
  });
});
