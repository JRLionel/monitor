// AI 资讯「判定 / 热点榜 / 日报」共用的纯函数：事件热度、北京日窗口、数字冲突守门、
// 事件相似度、日报总述 grounded 校验。
//
// 这个模块刻意不接触数据库、不调用网络，方便被 src/__tests__/insight.test.ts 直接单测。

import { hybridSimilarity } from '../../utils/text.js';
import { HEAT_HALF_LIFE_HOURS } from '../news/types.js';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
/** 北京时间相对 UTC 的偏移（中国不实行夏令时，固定 +08:00）。 */
const BEIJING_OFFSET_MS = 8 * HOUR_MS;

/** 事件聚类：标题+摘要混合相似度达到该值才可能合并为同一事件。 */
export const EVENT_SIMILARITY_THRESHOLD = 0.55;

/**
 * 事件热度公式：
 * `(独立来源数 × 10 + min(条目数, 5) × 2) × 0.5^(距 lastSeenAt 的小时数 / 24)`
 *
 * - 独立来源数权重最高，跨源同题报道越多越热；
 * - 条目数封顶 5，避免单一来源重复堆积刷热度；
 * - 按 24 小时半衰，旧事件自然降温；
 * - lastSeenAt 在未来时按 0 小时处理（不打折，也不允许超过基准值）。
 */
export function computeHeat(
  sourceCount: number,
  itemCount: number,
  lastSeenAt: Date,
  now: Date = new Date()
): number {
  const sources = Number.isFinite(sourceCount) ? Math.max(0, Math.floor(sourceCount)) : 0;
  const items = Number.isFinite(itemCount) ? Math.min(5, Math.max(0, Math.floor(itemCount))) : 0;

  const elapsed = now.getTime() - lastSeenAt.getTime();
  const hoursSinceLastSeen = Number.isFinite(elapsed) ? Math.max(0, elapsed / HOUR_MS) : 0;
  const decay = Math.pow(0.5, hoursSinceLastSeen / HEAT_HALF_LIFE_HOURS);

  return (sources * 10 + items * 2) * decay;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * 北京时区（UTC+8）某一自然日的窗口 [start, end)，日期字符串为 `YYYY-MM-DD`。
 * 例：`2026-12-02` → `[2026-12-01T16:00:00.000Z, 2026-12-02T16:00:00.000Z)`。
 *
 * 日期非法（格式不对或 2 月 30 日这种不存在日期）时抛错，由调用方转成 failed 状态。
 */
export function beijingDayWindow(date: string): { start: Date; end: Date } {
  const matched = DATE_RE.exec(String(date ?? '').trim());
  if (!matched) {
    throw new Error(`无效日期：${date}（应为 YYYY-MM-DD）`);
  }

  const year = Number(matched[1]);
  const month = Number(matched[2]);
  const day = Number(matched[3]);
  const utcMidnight = Date.UTC(year, month - 1, day);
  const probe = new Date(utcMidnight);
  if (
    probe.getUTCFullYear() !== year ||
    probe.getUTCMonth() !== month - 1 ||
    probe.getUTCDate() !== day
  ) {
    throw new Error(`无效日期：${date}（该日期不存在）`);
  }

  const start = new Date(utcMidnight - BEIJING_OFFSET_MS);
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/** 把某个时刻换算成北京时区的 `YYYY-MM-DD`。 */
export function beijingDateString(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() + BEIJING_OFFSET_MS);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())}`;
}

/** `2026-12-02` → `AI 日报 · 12月2日`。 */
export function reportTitle(date: string): string {
  const matched = DATE_RE.exec(String(date ?? '').trim());
  if (!matched) return 'AI 日报';
  return `AI 日报 · ${Number(matched[2])}月${Number(matched[3])}日`;
}

/**
 * 数字 token：把 1,000 / 1.000 这类千分位归一，同时保留 4.5 这种版本号，
 * 这样 iPhone 17 / iPhone 18、GPT-4.5 / GPT-4.6 会被识别为不同事件。
 */
function numericTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const matched of text.match(/\d+(?:[.,]\d+)*/g) ?? []) {
    let value = matched.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '');
    // 少数场景用逗号当小数点（中文不常见），统一成点号
    value = value.replace(/,/g, '.');
    if (value) tokens.add(value);
  }
  return tokens;
}

/**
 * 双方都带数字、但数字集合零交集时，即使文本高度相似也应视为不同事件。
 * 与 services/dedupe.ts 内的守门同型，但额外区分了版本号（4.5 vs 4.6）。
 */
export function hasConflictingNumbers(a: string, b: string): boolean {
  const left = numericTokens(a);
  const right = numericTokens(b);
  if (!left.size || !right.size) return false;

  // 版本号（带小数点）是身份判据：GPT-4.5 vs GPT-4.6 即使共享 40% 这类数字，
  // 也必须是不同事件——所以先要求两侧的小数 token 有交集。
  const decimals = (text: string) => new Set(text.match(/\d+\.\d+/g) ?? []);
  const leftDecimals = decimals(a);
  const rightDecimals = decimals(b);
  if (leftDecimals.size > 0 && rightDecimals.size > 0) {
    let sharedDecimal = false;
    for (const value of leftDecimals) {
      if (rightDecimals.has(value)) {
        sharedDecimal = true;
        break;
      }
    }
    if (!sharedDecimal) return true;
  }

  for (const value of left) {
    if (right.has(value)) return false;
  }
  return true;
}

/**
 * 两条资讯是否可能属于同一事件：无数字冲突且混合相似度达到阈值。
 * 热点榜聚类与测试都走这个纯函数。
 */
export function isSameEventText(a: string, b: string, threshold = EVENT_SIMILARITY_THRESHOLD): boolean {
  const left = String(a ?? '').trim();
  const right = String(b ?? '').trim();
  if (!left || !right) return false;
  if (hasConflictingNumbers(left, right)) return false;
  return hybridSimilarity(left, right) >= threshold;
}

// ---------------------------------------------------------------------------
// 跨语言事件桥接
//
// hybridSimilarity 是字面相似度：中文报道与英文报道同一件事（例如
// "OpenAI releases GPT-5.5" 与「OpenAI 发布 GPT-5.5」）字面几乎不重合。
// 这里用「共享的强拉丁 token」桥接：产品名 / 公司名 / 版本号在两种语言里
// 通常原样保留，只要它们重合且时间接近，就判为同一事件候选。
// ---------------------------------------------------------------------------

/** 跨语言桥接只比较发布/发现时间相近的条目，避免把同一产品的旧新闻反复并进来。 */
export const EVENT_BRIDGE_MAX_HOURS = 48;

const LATIN_TOKEN_RE = /[A-Za-z][A-Za-z0-9.+#-]{1,}/g;
const CJK_RE = /[\u3400-\u9fff]/;

/** 常见英文功能词与泛化词：即使出现也不能作为「同一事件」的证据。 */
const BRIDGE_STOP_WORDS = new Set([
  'about', 'after', 'again', 'against', 'all', 'also', 'announce', 'announced', 'announces',
  'and', 'any', 'api', 'are', 'around', 'back', 'been', 'before', 'best', 'big', 'but', 'by',
  'can', 'could', 'day', 'days', 'first', 'for', 'from', 'get', 'gets', 'has', 'have', 'here',
  'how', 'into', 'its', 'just', 'launch', 'launched', 'launches', 'less', 'like', 'low', 'make',
  'makes', 'may', 'model', 'models', 'month', 'more', 'most', 'new', 'next', 'not', 'now',
  'of', 'off', 'on', 'one', 'only', 'open', 'opens', 'opened', 'or', 'our', 'out', 'over',
  'release', 'released', 'releases', 'report', 'reports', 'roll', 'rolls', 'say', 'says',
  'second', 'she', 'should', 'small', 'some', 'sources', 'still', 'than', 'that', 'the',
  'their', 'then', 'there', 'these', 'they', 'third', 'this', 'those', 'three', 'today', 'top',
  'two', 'update', 'updated', 'updates', 'very', 'via', 'was', 'way', 'we', 'week', 'were',
  'what', 'when', 'where', 'which', 'while', 'who', 'why', 'will', 'with', 'would', 'year',
  'you', 'your',
]);

/** 文本是否含中日韩文字（用于判断两条标题是否分属不同书写系统）。 */
export function hasCjk(text: string): boolean {
  return CJK_RE.test(String(text ?? ''));
}

/**
 * 提取「强拉丁 token」：长度 ≥2、不是常见英文虚词、且满足其一——
 * 含数字（5.5 / gpt-4 / 40%）或原本含大写字母（OpenAI / Claude / DeepMind）。
 * 返回小写形式，便于跨大小写比对。
 */
export function strongLatinTokens(text: string): string[] {
  const tokens = new Set<string>();
  for (const raw of String(text ?? '').match(LATIN_TOKEN_RE) ?? []) {
    const token = raw.replace(/[.+#-]+$/, '');
    if (token.length < 2) continue;
    const lower = token.toLowerCase();
    if (BRIDGE_STOP_WORDS.has(lower)) continue;
    const hasDigit = /\d/.test(token);
    const hasUpper = /[A-Z]/.test(token);
    if (!hasDigit && !hasUpper) continue;
    tokens.add(lower);
  }
  return [...tokens];
}

/**
 * 跨语言同题判断：两条文本分属不同书写系统（一条含中文、另一条不含），
 * 但共享「版本号 token」或「≥2 个强专名 token」，且发布时间接近（默认 48 小时）、数字不冲突。
 * 用于补足 hybridSimilarity 在跨语言场景的失效。
 */
export function isCrossLanguageSameEvent(
  a: string,
  b: string,
  hoursApart: number,
  maxHours = EVENT_BRIDGE_MAX_HOURS
): boolean {
  const left = String(a ?? '').trim();
  const right = String(b ?? '').trim();
  if (!left || !right) return false;
  if (!Number.isFinite(hoursApart) || hoursApart > maxHours) return false;
  if (hasCjk(left) === hasCjk(right)) return false;
  if (hasConflictingNumbers(left, right)) return false;

  const rightTokens = new Set(strongLatinTokens(right));
  const shared = strongLatinTokens(left).filter(token => rightTokens.has(token));
  if (shared.length === 0) return false;

  const hasVersioned = shared.some(token => /\d/.test(token));
  return hasVersioned || shared.length >= 2;
}

// ---------------------------------------------------------------------------
// 事件粗召回（AI 复核前置）
//
// 真实同题报道的字面相似度只有 0.14–0.36，严格阈值 0.55 会漏掉绝大多数跨源事件。
// 这里做「宁可多召回」的粗筛：候选对交给 relations.judgeEventPairs 让模型复核，
// 模型确认 same 才合并。粗召回本身不因数字冲突否决（数字冲突只用于快路径自动合并），
// 因为同一事件的不同报道经常只报出其中一部分数字（例如 1.1T 总参数 vs 55B 激活参数）。
// ---------------------------------------------------------------------------

/** 粗召回只比较发布时间相近的条目：真实同题报道通常落在同一新闻周期内。 */
export const EVENT_RECALL_MAX_HOURS = 72;

/** 粗召回的标题相似度下限。低于严格阈值 0.55，交给 AI 复核兜底。 */
export const EVENT_RECALL_SIMILARITY_THRESHOLD = 0.3;

/**
 * 常见 AI 公司 / 机构名：只共享这些名字不足以证明同一事件——
 * 同一家公司每周都有互不相关的新闻。这类 token 只有在配合其它专名/版本号时才算证据。
 */
const RECALL_COMPANY_NAMES = new Set([
  'openai', 'google', 'alphabet', 'deepmind', 'amazon', 'aws', 'meta', 'microsoft', 'azure',
  'nvidia', 'anthropic', 'apple', 'mistral', 'baidu', 'aliyun', 'alibaba', 'tencent',
  'bytedance', 'deepseek', 'xai', 'cohere', 'stability', 'huggingface', 'hugging', 'databricks',
  'scale', 'perplexity', 'midjourney', 'runway', 'figure', 'tesla', 'spacex', 'intel', 'amd',
  'qualcomm', 'samsung', 'huawei', 'moonshot', 'minimax', 'zhipu', 'baichuan', 'stepfun',
  'sensetime', 'salesforce', 'oracle', 'canva', 'cisco', 'github', 'gitlab', 'atlassian',
  'notion', 'figma', 'vercel', 'cloudflare', 'stripe', 'uber', 'netflix', 'spotify', 'disney',
  'sony', 'ibm', 'sap', 'adobe', 'reddit', 'linkedin', 'tiktok', 'x', 'twitter', 'valve',
]);

/**
 * 粗召回打分：原文标题相似度与（双方都有中文标题时的）中文标题相似度取较大者。
 * 中文标题是模型对同一条资讯的改写，跨语言同题在中文标题上往往比原文标题更接近。
 */
export function eventRecallScore(
  aText: string,
  bText: string,
  aTitleZh: string | null,
  bTitleZh: string | null
): number {
  const left = String(aText ?? '').trim();
  const right = String(bText ?? '').trim();
  let score = left && right ? hybridSimilarity(left, right) : 0;

  const leftZh = String(aTitleZh ?? '').trim();
  const rightZh = String(bTitleZh ?? '').trim();
  if (leftZh && rightZh) {
    score = Math.max(score, hybridSimilarity(leftZh, rightZh));
  }
  return score;
}

/**
 * AI 复核的「same」决定需要的最低置信度。低于它的决定还必须有独立词法证据，
 * 因为实测模型会把「同一公司同一话题的不同新闻」（例：Google 撤回 AI 训练政策 vs
 * Google Search Console 新增 AI 流量追踪）误判成 same，且置信度可达 0.8。
 */
export const EVENT_CONFIRM_MIN_CONFIDENCE = 0.85;

/** 泛化技术缩写：即使共享也不构成「同一事件」的证据。 */
const GENERIC_TECH_TOKENS = new Set([
  'ai', 'agi', 'api', 'app', 'llm', 'llms', 'ml', 'model', 'models', 'gpu', 'gpus', 'cpu',
  'sdk', 'saas', 'ui', 'ux', 'rag', 'nlp', 'os', 'pc', 'it', 'dev', 'tool', 'tools',
]);

/**
 * 独立词法证据：两条标题（含中文标题）共享至少一个「有辨识度」的强 token——
 * 既不是纯公司名（RECALL_COMPANY_NAMES），也不是泛化技术缩写/AI 通用词。
 * 例：Amazon + Ergo（ergo 有辨识度）、Valve + Steam、Google + Search Console（search/console）。
 */
export function hasDistinctiveSharedToken(
  aText: string,
  bText: string,
  aTitleZh: string | null,
  bTitleZh: string | null
): boolean {
  const left = new Set([...strongLatinTokens(aText), ...strongLatinTokens(aTitleZh ?? '')]);
  const right = new Set([...strongLatinTokens(bText), ...strongLatinTokens(bTitleZh ?? '')]);
  for (const token of left) {
    if (!right.has(token)) continue;
    if (RECALL_COMPANY_NAMES.has(token)) continue;
    if (GENERIC_TECH_TOKENS.has(token)) continue;
    return true;
  }
  return false;
}

/**
 * 是否接受 AI 复核的 same 决定：高置信度直接接受；否则要求独立词法证据。
 * 抽成纯函数便于单测覆盖「误合并」回归。
 */
export function shouldAcceptSameDecision(confidence: number, hasEvidence: boolean): boolean {
  if (!Number.isFinite(confidence)) return hasEvidence;
  return confidence >= EVENT_CONFIRM_MIN_CONFIDENCE || hasEvidence;
}

/**
 * 事件粗召回：两条标题（可附中文标题）是否是「可能同题」的候选，需要 AI 复核。
 *
 * 满足任一信号即召回（宁可多召回）：
 * 1. 标题相似度 `eventRecallScore` ≥ 0.30；
 * 2. 标题（含中文标题）共享 ≥2 个强拉丁 token，且其中至少 1 个不是纯公司名，
 *    或其中含版本号 / 数字 token（如 GPT-5.5、1.1T-A55B）；
 *
 * 时间超过 `EVENT_RECALL_MAX_HOURS` 或时间未知 → 不召回。
 * 数字冲突**不**在这里否决：它只用于快路径自动合并，同题报道可能各报一部分数字。
 */
export function isEventRecallCandidate(
  aText: string,
  bText: string,
  aTitleZh: string | null,
  bTitleZh: string | null,
  hoursApart: number
): boolean {
  const left = String(aText ?? '').trim();
  const right = String(bText ?? '').trim();
  if (!left || !right) return false;
  if (!Number.isFinite(hoursApart) || hoursApart > EVENT_RECALL_MAX_HOURS) return false;

  if (eventRecallScore(left, right, aTitleZh, bTitleZh) >= EVENT_RECALL_SIMILARITY_THRESHOLD) {
    return true;
  }

  // 跨语言同题在原文标题上字面重合很少，但产品名/版本号通常原样保留；
  // 中文标题里也可能保留英文专名，所以把标题与中文标题拼起来提 token（不用摘要）。
  const rightTokens = new Set(strongLatinTokens(`${right} ${String(bTitleZh ?? '').trim()}`));
  const shared = strongLatinTokens(`${left} ${String(aTitleZh ?? '').trim()}`).filter(token =>
    rightTokens.has(token)
  );
  if (shared.length < 2) return false;

  const hasVersioned = shared.some(token => /\d/.test(token));
  if (hasVersioned) return true;

  return shared.some(token => !RECALL_COMPANY_NAMES.has(token));
}

/** 稀疏技术缩写不算「公司 / 产品专名」，避免总述里写 AI、API 时误伤。 */
const GENERIC_ACRONYMS = new Set([
  'AI', 'AGI', 'API', 'APP', 'AR', 'B2B', 'B2C', 'CEO', 'CFO', 'CPU', 'CRM', 'CTO',
  'ETF', 'GPU', 'HTTP', 'HTTPS', 'IPO', 'IT', 'JSON', 'LLM', 'ML', 'NLP', 'OS', 'PC',
  'PR', 'RAG', 'SaaS', 'SDK', 'SEO', 'SQL', 'SSO', 'UI', 'UX', 'VR', 'XR',
]);

/** 常见英文功能词：即使首字母大写也不算专名。 */
const GENERIC_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'been', 'best', 'big', 'but', 'by', 'can',
  'closed', 'could', 'daily', 'first', 'for', 'from', 'had', 'has', 'have', 'he', 'her',
  'high', 'his', 'in', 'is', 'it', 'its', 'just', 'launch', 'less', 'low', 'may', 'might',
  'model', 'month', 'more', 'most', 'new', 'no', 'not', 'of', 'on', 'one', 'only', 'open',
  'or', 'our', 'report', 'release', 'second', 'she', 'should', 'small', 'some', 'than',
  'that', 'the', 'their', 'then', 'these', 'they', 'third', 'this', 'those', 'three',
  'to', 'today', 'top', 'two', 'update', 'very', 'was', 'we', 'week', 'were', 'will',
  'with', 'would', 'yes', 'you', 'your', 'year',
]);

/** 去掉千分位逗号，便于数字比对（1,000,000 → 1000000）。 */
function stripThousands(text: string): string {
  return text.replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '');
}

/** 做 grounded 比对前的归一化：去千分位、小写、标点折叠为空格。 */
function normalizeForGrounding(text: string): string {
  return stripThousands(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * 日报总述的 grounded 校验：总述里出现的
 * 1. 3 位以上数字；
 * 2. 连续大写拉丁词（≥2 个）；
 * 3. 单个全大写技术缩写（排除泛化词）；
 * 4. 拉丁公司 / 产品 / 人名专名；
 * 都必须能在条目文字（title + what + why 拼接）中找到，否则整段弃用、改用模板句。
 *
 * 这是保守的「宁可模板兜底，也不让模型凭空造数字/专名」策略。
 */
export function isOverviewGrounded(overview: string, itemTexts: string[]): boolean {
  const text = String(overview ?? '').trim();
  if (!text || itemTexts.length === 0) return false;

  const corpus = normalizeForGrounding(itemTexts.join('\n'));
  if (!corpus) return false;

  // 1) 3 位以上数字（含千分位写法）
  for (const token of stripThousands(text).match(/\d{3,}/g) ?? []) {
    if (!corpus.includes(token)) return false;
  }

  // 2) 连续大写拉丁词（≥2 个），按归一化后的短语整体比对
  const upperRuns = text.match(/\b[A-Z][A-Z0-9]{1,}(?:[\s-]+[A-Z][A-Z0-9]{1,})+\b/g) ?? [];
  for (const run of upperRuns) {
    const normalized = normalizeForGrounding(run);
    if (!normalized || !corpus.includes(normalized)) return false;
  }

  // 3) 单个全大写缩写
  for (const token of text.match(/\b[A-Z][A-Z0-9]{1,}\b/g) ?? []) {
    if (GENERIC_ACRONYMS.has(token)) continue;
    const normalized = normalizeForGrounding(token);
    if (!normalized || !corpus.includes(normalized)) return false;
  }

  // 4) 拉丁专名（首字母大写，如 OpenAI / Claude / Gemini）
  for (const token of text.match(/[A-Za-z][A-Za-z0-9]*(?:[.'-][A-Za-z0-9]+)*/g) ?? []) {
    if (!/[A-Z]/.test(token)) continue;
    if (GENERIC_ACRONYMS.has(token.toUpperCase())) continue;
    const normalized = normalizeForGrounding(token);
    if (!normalized || GENERIC_WORDS.has(normalized)) continue;
    if (!corpus.includes(normalized)) return false;
  }

  return true;
}
