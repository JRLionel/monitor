// AI 日报「原文核验」：抓取原文页面 → cheerio 解析标题 / 日期 / 正文 → 与候选条目做三项校验，
// 产出 verified / partial / unverified。
//
// 判定（与 docs/AI资讯页面_接口契约.md 第 7 节、docs/AI日报流程设计_本项目版.md §五一致）：
// - 抓取失败 / 非 2xx / 标题相似度 < 0.6 → unverified；
// - 标题通过，但日期偏离 publishedAt > 48h 或关键数字命中 < 60% → partial；
// - 全部通过 → verified。
//
// 网络约束：10s 超时、复用 http 层浏览器 UA 池、响应体最多 200KB、最多 3 次重定向。
// verifyItem 对任何异常都返回 'unverified'，绝不向上抛——日报生成不能因核验失败而中断。
//
// 本模块不依赖数据库；纯函数（数字提取 / 命中率 / 日期差 / 标题匹配 / HTML 解析）全部导出供单测覆盖，
// 网络入口通过 VerifyItemOptions.fetchPage 注入，测试里可替换为假实现，不访问外网。

import { TextDecoder } from 'node:util';
import axios from 'axios';
import * as cheerio from 'cheerio';
import { browserHeaders } from '../http.js';
import { hybridSimilarity } from '../../utils/text.js';

export type VerificationStatus = 'verified' | 'partial' | 'unverified';

export interface VerifyItemInput {
  title: string;
  url: string;
  publishedAt: string | null;
}

/** 抓取结果的最小形态：状态码 + 已截断的响应体。 */
export interface FetchedPage {
  status: number;
  body: string;
}

/** 可注入的抓取实现（测试里替换为假实现）。 */
export type FetchPage = (url: string) => Promise<FetchedPage>;

export interface VerifyItemOptions {
  fetchPage?: FetchPage;
}

export interface ParsedPage {
  /** og:title → <title> → h1 的候选集合（已清洗、去重、保持优先级顺序）。 */
  titleCandidates: string[];
  /** article:published_time → JSON-LD datePublished → <time datetime>，取第一个可解析值。 */
  publishedAt: string | null;
  /** article / main / body 正文，空白已折叠，最多 5000 字。 */
  bodyText: string;
}

/** 网络参数（导出给测试引用，保证判定口径可核对）。 */
export const VERIFY_TIMEOUT_MS = 10_000;
export const VERIFY_MAX_BODY_BYTES = 200 * 1024;
export const VERIFY_MAX_REDIRECTS = 3;
export const VERIFY_MAX_TEXT_CHARS = 5_000;
/** 标题相似度门槛：低于该值视为「不是同一篇原文」。 */
export const TITLE_SIMILARITY_THRESHOLD = 0.6;
/** 发布日期容忍窗口：与条目 publishedAt 偏离超过 48 小时记 partial。 */
export const DATE_TOLERANCE_HOURS = 48;
/** 标题关键数字在正文中的最低命中率，低于该值记 partial。 */
export const NUMBER_HIT_THRESHOLD = 0.6;
/** 正文候选选择器的最小有效长度（article/main 太短时退回 body）。 */
const BODY_MIN_CHARS = 80;

// ---------------------------------------------------------------------------
// 纯函数：数字提取 / 命中率 / 日期差 / 标题匹配
// ---------------------------------------------------------------------------

const NUMBER_RE = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g;

/** 去掉千分位、前导零与小数末尾无意义的 0，保证「5.5 / 5.50 / 05.5」归一为同一个 token。 */
function normalizeNumberToken(raw: string): string {
  const cleaned = String(raw ?? '').replace(/,/g, '').trim();
  if (!cleaned) return '';
  const [integerPart = '', ...decimalParts] = cleaned.split('.');
  const decimalPart = decimalParts.join('');
  const normalizedInteger = integerPart.replace(/^0+(?=\d)/, '') || '0';
  const normalizedDecimal = decimalPart.replace(/0+$/, '');
  return normalizedDecimal ? `${normalizedInteger}.${normalizedDecimal}` : normalizedInteger;
}

/**
 * 从候选标题里提取关键数字 / 版本号。
 *
 * 只保留数字本体（去掉货币符号、百分号、单位后缀），例如：
 * - `GPT-5.5` → `['5.5']`
 * - `提升 40%` → `['40']`
 * - `$300M` → `['300']`
 * - `快 2 倍` → `['2']`
 * - `1,000 万用户` → `['1000']`
 *
 * 去重且保持出现顺序；没有数字时返回空数组。
 */
export function extractKeyNumbers(title: string): string[] {
  const text = String(title ?? '');
  if (!text) return [];
  const numbers: string[] = [];
  const seen = new Set<string>();
  for (const match of text.matchAll(NUMBER_RE)) {
    const token = normalizeNumberToken(match[0]);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    numbers.push(token);
  }
  return numbers;
}

/** 正文中出现的数字 token 集合（与标题同一套归一规则）。 */
function bodyNumberTokens(body: string): Set<string> {
  const tokens = new Set<string>();
  const text = String(body ?? '');
  if (!text) return tokens;
  for (const match of text.matchAll(NUMBER_RE)) {
    const token = normalizeNumberToken(match[0]);
    if (token) tokens.add(token);
  }
  return tokens;
}

/**
 * 标题关键数字在正文中的命中率（0~1）。
 * 按 token 精确匹配，避免「40」被「400」误命中；标题没有数字时视为无需校验，返回 1。
 */
export function numbersHitRate(numbers: string[], body: string): number {
  const candidates = (numbers ?? [])
    .map(number => normalizeNumberToken(number))
    .filter((number): number is string => Boolean(number));
  if (candidates.length === 0) return 1;

  const tokens = bodyNumberTokens(body);
  const hits = candidates.filter(number => tokens.has(number)).length;
  return hits / candidates.length;
}

function parseDateTimestamp(value: string | null | undefined): number | null {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const timestamp = Date.parse(text);
  return Number.isNaN(timestamp) ? null : timestamp;
}

/**
 * 两个日期之间的绝对偏离小时数。
 * 任一侧缺失或无法解析时返回 null（「日期缺失」不参与偏离判定）；
 * 支持 ISO 时间与 `YYYY-MM-DD` 日期（按 UTC 解析）。
 */
export function dateDeltaHours(
  a: string | null | undefined,
  b: string | null | undefined
): number | null {
  const left = parseDateTimestamp(a);
  const right = parseDateTimestamp(b);
  if (left === null || right === null) return null;
  return Math.abs(left - right) / 3_600_000;
}

/** 候选标题与页面标题的相似度（0~1，复用 utils/text.ts 的 hybridSimilarity）。 */
export function titleSimilarity(candidate: string, pageTitle: string): number {
  const left = String(candidate ?? '').trim();
  const right = String(pageTitle ?? '').trim();
  if (!left || !right) return 0;
  return hybridSimilarity(left, right);
}

/** 标题是否足够相似（≥ TITLE_SIMILARITY_THRESHOLD）。 */
export function titleMatches(candidate: string, pageTitle: string): boolean {
  return titleSimilarity(candidate, pageTitle) >= TITLE_SIMILARITY_THRESHOLD;
}

/**
 * 从页面标题候选里挑与候选标题最相似的一个。
 * 相似度相同时保持传入顺序（调用方按 og:title → <title> → h1 排列，即优先级）。
 */
export function pickBestTitle(
  candidate: string,
  pageTitles: string[]
): { title: string; similarity: number } | null {
  let best: { title: string; similarity: number } | null = null;
  for (const raw of pageTitles ?? []) {
    const title = normalizeText(raw);
    if (!title) continue;
    const similarity = titleSimilarity(candidate, title);
    if (!best || similarity > best.similarity) {
      best = { title, similarity };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 纯函数：HTML 解析（cheerio，不联网）
// ---------------------------------------------------------------------------

function normalizeText(value: string | null | undefined): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

type CheerioRoot = ReturnType<typeof cheerio.load>;

function firstMetaContent($: CheerioRoot, selectors: string[]): string | null {
  for (const selector of selectors) {
    const value = normalizeText($(selector).first().attr('content'));
    if (value) return value;
  }
  return null;
}

/** 取第一个能解析为合法日期的 meta，脏日期自动跳过、继续看下一个候选。 */
function firstMetaDate($: CheerioRoot, selectors: string[]): string | null {
  for (const selector of selectors) {
    const value = normalizeText($(selector).first().attr('content'));
    if (value && parseDateTimestamp(value) !== null) return value;
  }
  return null;
}

function extractTitleCandidates($: CheerioRoot): string[] {
  const raw: Array<string | null | undefined> = [
    firstMetaContent($, ['meta[property="og:title"]', 'meta[name="og:title"]']),
    $('title').first().text(),
    ...$('h1')
      .toArray()
      .map(element => $(element).text()),
  ];

  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const value of raw) {
    const title = normalizeText(value);
    if (!title || seen.has(title)) continue;
    seen.add(title);
    candidates.push(title);
  }
  return candidates;
}

/** 在 JSON-LD 里递归找 datePublished（兼容数组与 @graph 嵌套）。 */
function findJsonLdDate($: CheerioRoot): string | null {
  let found: string | null = null;
  $('script[type="application/ld+json"]').each((_, element) => {
    if (found) return;
    const raw = $(element).text().trim();
    if (!raw) return;
    try {
      found = findDatePublished(JSON.parse(raw));
    } catch {
      // 非法 JSON-LD 直接忽略，继续找下一个
    }
  });
  return found;
}

function findDatePublished(node: unknown): string | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const entry of node) {
      const found = findDatePublished(entry);
      if (found) return found;
    }
    return null;
  }

  const record = node as Record<string, unknown>;
  const direct = record.datePublished;
  if (typeof direct === 'string' && parseDateTimestamp(direct) !== null) {
    return direct.trim();
  }
  for (const nested of Object.values(record)) {
    const found = findDatePublished(nested);
    if (found) return found;
  }
  return null;
}

function firstTimeDatetime($: CheerioRoot): string | null {
  for (const element of $('time[datetime]').toArray()) {
    const value = normalizeText($(element).attr('datetime'));
    if (value && parseDateTimestamp(value) !== null) return value;
  }
  return null;
}

function extractBodyText($: CheerioRoot): string {
  for (const selector of ['article', 'main']) {
    const text = normalizeText($(selector).first().text());
    if (text.length >= BODY_MIN_CHARS) {
      return text.slice(0, VERIFY_MAX_TEXT_CHARS);
    }
  }
  return normalizeText($('body').text()).slice(0, VERIFY_MAX_TEXT_CHARS);
}

/**
 * 解析原文页面：标题候选（og:title / <title> / h1）、发布日期、正文。
 * 解析失败不抛异常，只会返回空字段，由 verifyItem 判为 unverified。
 */
export function parsePage(html: string): ParsedPage {
  const $ = cheerio.load(String(html ?? ''));

  // 先取 JSON-LD（在清理 script 之前），再移除脚本 / 样式等噪声节点。
  const jsonLdDate = findJsonLdDate($);
  $('script, style, noscript, template').remove();

  const titleCandidates = extractTitleCandidates($);
  const publishedAt =
    firstMetaDate($, [
      'meta[property="article:published_time"]',
      'meta[name="article:published_time"]',
    ]) ??
    jsonLdDate ??
    firstTimeDatetime($);

  return {
    titleCandidates,
    publishedAt,
    bodyText: extractBodyText($),
  };
}

// ---------------------------------------------------------------------------
// 网络抓取（默认实现，测试通过 options.fetchPage 注入替身）
// ---------------------------------------------------------------------------

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function charsetFromContentType(contentType: unknown): string {
  const header = Array.isArray(contentType) ? contentType[0] : contentType;
  if (typeof header !== 'string') return 'utf-8';
  const match = header.match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return match?.[1] ? match[1].toLowerCase() : 'utf-8';
}

function decodeBody(buffer: Buffer, contentType: unknown): string {
  const charset = charsetFromContentType(contentType);
  try {
    return new TextDecoder(charset).decode(buffer);
  } catch {
    // Node 未启用完整 ICU 时不支持非 UTF-8 编码，退回 UTF-8
    return buffer.toString('utf8');
  }
}

/** 只读取前 maxBytes 字节后断开，避免大页面把内存和解析时间拖垮。 */
async function readBodyLimited(
  stream: AsyncIterable<Buffer>,
  contentType: unknown,
  maxBytes: number
): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
    const remaining = maxBytes - total;
    if (remaining <= 0) break;
    if (buffer.length >= remaining) {
      chunks.push(buffer.subarray(0, remaining));
      total = maxBytes;
      break;
    }
    chunks.push(buffer);
    total += buffer.length;
  }
  return decodeBody(Buffer.concat(chunks, total), contentType);
}

function destroyStream(stream: unknown): void {
  (stream as { destroy?: () => void } | null | undefined)?.destroy?.();
}

/**
 * 默认抓取实现：axios（Node 环境，非裸 fetch）。
 * 复用 server/src/services/http.ts 的浏览器 UA 池；10s 超时；最多 3 次重定向；响应体截断 200KB。
 * 4xx/5xx 不抛异常，直接返回状态码，由 verifyItem 判为 unverified。
 */
async function defaultFetchPage(url: string): Promise<FetchedPage> {
  const response = await axios.request<unknown>({
    method: 'GET',
    url,
    headers: browserHeaders('desktop'),
    timeout: VERIFY_TIMEOUT_MS,
    maxRedirects: VERIFY_MAX_REDIRECTS,
    responseType: 'stream',
    validateStatus: () => true,
  });

  const status = Number(response.status) || 0;
  const stream = response.data as AsyncIterable<Buffer> | null;
  if (status < 200 || status >= 300) {
    destroyStream(stream);
    return { status, body: '' };
  }
  if (!stream) return { status, body: '' };

  const body = await readBodyLimited(
    stream,
    response.headers?.['content-type'],
    VERIFY_MAX_BODY_BYTES
  );
  return { status, body };
}

// ---------------------------------------------------------------------------
// 对外主函数
// ---------------------------------------------------------------------------

/**
 * 核验一条日报条目是否与原文一致。
 *
 * @param item 候选条目（标题 / 原文 URL / 条目发布时间，ISO 或 YYYY-MM-DD）
 * @param options fetchPage：可注入的抓取实现（测试用）；不传则走默认 axios 抓取
 * @returns 'verified' | 'partial' | 'unverified'；任何异常一律 'unverified'，不会抛
 */
export async function verifyItem(
  item: VerifyItemInput,
  options: VerifyItemOptions = {}
): Promise<VerificationStatus> {
  try {
    const title = String(item?.title ?? '').trim();
    const url = String(item?.url ?? '').trim();
    if (!title || !isHttpUrl(url)) return 'unverified';

    const fetchPage = options.fetchPage ?? defaultFetchPage;
    const page = await fetchPage(url);
    if (!page || !Number.isFinite(page.status) || page.status < 200 || page.status >= 300) {
      return 'unverified';
    }

    const parsed = parsePage(page.body ?? '');
    const best = pickBestTitle(title, parsed.titleCandidates);
    if (!best || best.similarity < TITLE_SIMILARITY_THRESHOLD) {
      // 抓到了页面但不是同一篇原文（或页面没有可识别标题）
      return 'unverified';
    }

    if (item.publishedAt && parsed.publishedAt) {
      const delta = dateDeltaHours(item.publishedAt, parsed.publishedAt);
      if (delta !== null && delta > DATE_TOLERANCE_HOURS) return 'partial';
    }

    const numbers = extractKeyNumbers(title);
    if (numbersHitRate(numbers, parsed.bodyText) < NUMBER_HIT_THRESHOLD) return 'partial';

    return 'verified';
  } catch {
    // 抓取超时、TLS 错误、DNS 失败、解析异常等：保留条目但标注未核验
    return 'unverified';
  }
}
