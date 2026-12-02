// RSS 2.0 / Atom / RDF(RSS 1.0) 解析：把订阅 XML 转成统一的 FeedCandidate。
// 只做解析，不抓网络；日期按「显式时区直接用、无时区按信源偏移读」的规则，保证结果不依赖运行机器时区。

import * as cheerio from 'cheerio';
import { identityKeyForGuid, identityKeyForUrl } from './url.js';
import type { FeedCandidate } from './types.js';

const DEFAULT_UTC_OFFSET = '+08:00';
const TITLE_MAX = 400;
const SUMMARY_MAX = 1000;
const CONTENT_MAX = 6000;
const AUTHOR_MAX = 200;
const GUID_MAX = 1000;

/** 无时区时间默认按哪个偏移读；纯日期也按这个偏移的 0 点落成时刻。 */
export interface ParseFeedOptions {
  publishedAtUtcOffset?: string;
}

interface ParsedDate {
  publishedAt: Date | null;
  publicationTime: 'date' | 'datetime' | null;
}

const NO_DATE: ParsedDate = { publishedAt: null, publicationTime: null };

/** 带时区的时间：末尾的 Z / GMT / UTC / EST 等 RFC822 时区，或 +08:00 / +0800 数字偏移。 */
const EXPLICIT_ZONE = /(?:\b(?:GMT|UTC|UT|[ECMP][SD]T)\b|Z\s*$|[+-]\d{2}:?\d{2}\b)/i;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function localName(name: unknown): string {
  const value = typeof name === 'string' ? name : '';
  if (!value) return '';
  return value.split(':').pop()!.toLowerCase();
}

function collapse(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 去 HTML 保留纯文本；CDATA 里带标签的 description / content:encoded 也一并压平。 */
function htmlToText(value: string): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const fragment = cheerio.load(raw, null, false);
    fragment('script, style').remove();
    return collapse(fragment.text());
  } catch {
    return collapse(raw.replace(/<[^>]+>/g, ' '));
  }
}

function truncate(value: string, max: number): string | null {
  const text = value.trim();
  if (!text) return null;
  return text.length > max ? text.slice(0, max) : text;
}

function normalizeOffset(offset?: string): string {
  const value = collapse(offset);
  if (!/^[+-]\d{2}:?\d{2}$/.test(value)) return DEFAULT_UTC_OFFSET;
  return value.includes(':') ? value : `${value.slice(0, 3)}:${value.slice(3)}`;
}

/** 以指定 UTC 偏移的墙上时间构造时刻，并校验日历日（避免 2 月 30 日之类的回卷）。 */
function atOffset(
  year: string | number,
  month: string | number,
  day: string | number,
  hour: string | number,
  minute: string | number,
  second: string | number,
  utcOffset: string
): Date | null {
  const y = Number(year);
  const mo = Number(month);
  const d = Number(day);
  const h = Number(hour ?? 0);
  const mi = Number(minute ?? 0);
  const s = Number(second ?? 0);
  if (![y, mo, d, h, mi, s].every(Number.isFinite)) return null;
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h < 0 || h > 23 || mi < 0 || mi > 59 || s < 0 || s > 59) {
    return null;
  }
  const calendar = new Date(Date.UTC(y, mo - 1, d));
  if (
    calendar.getUTCFullYear() !== y ||
    calendar.getUTCMonth() !== mo - 1 ||
    calendar.getUTCDate() !== d
  ) {
    return null;
  }
  const pad = (value: number) => String(value).padStart(2, '0');
  const time = Date.parse(
    `${String(y).padStart(4, '0')}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:${pad(s)}${utcOffset}`
  );
  return Number.isFinite(time) ? new Date(time) : null;
}

function parseEnglishDate(value: string, utcOffset: string): ParsedDate | null {
  const stripped = value.replace(/^(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s*/i, '').trim();
  let monthName = '';
  let day = '';
  let year = '';
  let hour = '';
  let minute = '';
  let second = '';

  let match = /^([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*$/.exec(
    stripped
  );
  if (match) {
    [, monthName, day, year, hour = '', minute = '', second = ''] = match;
  } else {
    match = /^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})(?:[,\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?\s*$/.exec(
      stripped
    );
    if (!match) return null;
    [, day, monthName, year, hour = '', minute = '', second = ''] = match;
  }

  const month = MONTHS[monthName.slice(0, 3).toLowerCase()];
  if (!month) return null;
  const at = atOffset(year, month, day, hour || 0, minute || 0, second || 0, utcOffset);
  if (!at) return null;
  return { publishedAt: at, publicationTime: hour ? 'datetime' : 'date' };
}

/**
 * 日期解析：
 * - 显式时区（GMT/EST/+0800/Z 等）交给 Date.parse，各宿主一致；
 * - 纯日期（2025-11-25 / 2025年11月25日）按源偏移的 0 点落成时刻，publicationTime='date'；
 * - 无时区的日期+时间按源偏移读（默认 +08:00），publicationTime='datetime'。
 */
function parseDateValue(value: string, utcOffset: string): ParsedDate {
  const raw = collapse(value);
  if (!raw) return NO_DATE;
  const cleaned = raw.replace(/(?:星期|周)[一二三四五六日天]/g, ' ').replace(/\s+/g, ' ').trim();

  if (EXPLICIT_ZONE.test(cleaned)) {
    const time = Date.parse(cleaned);
    if (Number.isFinite(time)) return { publishedAt: new Date(time), publicationTime: 'datetime' };
  }

  const dateOnly = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(cleaned);
  if (dateOnly) {
    const at = atOffset(dateOnly[1], dateOnly[2], dateOnly[3], 0, 0, 0, utcOffset);
    return at ? { publishedAt: at, publicationTime: 'date' } : NO_DATE;
  }

  const numeric = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})日?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(
    cleaned
  );
  if (numeric) {
    const at = atOffset(
      numeric[1],
      numeric[2],
      numeric[3],
      numeric[4] ?? 0,
      numeric[5] ?? 0,
      numeric[6] ?? 0,
      utcOffset
    );
    if (at) return { publishedAt: at, publicationTime: numeric[4] === undefined ? 'date' : 'datetime' };
  }

  return parseEnglishDate(cleaned, utcOffset) ?? NO_DATE;
}

// cheerio 的节点类型来自 domhandler，项目里按既有写法用宽松类型即可。
type FeedNode = any;

function childrenMap($: cheerio.CheerioAPI, node: FeedNode): Map<string, FeedNode[]> {
  const map = new Map<string, FeedNode[]>();
  $(node)
    .children()
    .each((_, child) => {
      const name = localName((child as { name?: string }).name);
      if (!name) return;
      const list = map.get(name);
      if (list) list.push(child as FeedNode);
      else map.set(name, [child as FeedNode]);
    });
  return map;
}

function firstText($: cheerio.CheerioAPI, map: Map<string, FeedNode[]>, names: string[]): string {
  for (const name of names) {
    const list = map.get(name);
    if (!list?.length) continue;
    const text = $(list[0]).text();
    if (text.trim()) return text;
  }
  return '';
}

function pickLink($: cheerio.CheerioAPI, links: FeedNode[]): string {
  let fallbackHref = '';
  for (const el of links) {
    const href = collapse($(el).attr('href'));
    const rel = collapse($(el).attr('rel')).toLowerCase();
    if (!href) continue;
    if (!rel || rel === 'alternate') return href;
    if (!fallbackHref) fallbackHref = href;
  }
  if (fallbackHref) return fallbackHref;
  for (const el of links) {
    const text = collapse($(el).text());
    if (text) return text;
  }
  return '';
}

function readAuthor($: cheerio.CheerioAPI, nodes: FeedNode[]): string {
  for (const node of nodes) {
    const nameEl = $(node)
      .children()
      .toArray()
      .find(child => localName((child as { name?: string }).name) === 'name');
    if (nameEl) {
      const name = collapse($(nameEl).text());
      if (name) return name;
    }
    const text = collapse($(node).text());
    if (text) return text;
  }
  return '';
}

function readEntry($: cheerio.CheerioAPI, node: FeedNode, utcOffset: string): FeedCandidate | null {
  const map = childrenMap($, node);
  const title = truncate(htmlToText(firstText($, map, ['title'])), TITLE_MAX);
  if (!title) return null;

  const link = pickLink($, map.get('link') ?? []);
  const guid = collapse(firstText($, map, ['guid', 'id'])).slice(0, GUID_MAX);
  // 有 link 用 link；没有 link 时和 AIHOT 一样退回 guid 当链接（不少订阅的 guid 本身就是文章地址）。
  const url = link || guid;
  const identityKey = (link ? identityKeyForUrl(link) : null) ?? (guid ? identityKeyForGuid(guid) : null);
  // 缺标题或链接（且没有可用 guid）的条目直接跳过：没有可展示的原文地址。
  if (!url || !identityKey) return null;

  const summary = truncate(htmlToText(firstText($, map, ['description', 'summary'])), SUMMARY_MAX);
  const content = truncate(htmlToText(firstText($, map, ['encoded', 'content'])), CONTENT_MAX);
  const author = truncate(
    collapse(readAuthor($, [...(map.get('author') ?? []), ...(map.get('creator') ?? [])])),
    AUTHOR_MAX
  );
  const date = parseDateValue(firstText($, map, ['pubdate', 'published', 'updated', 'date']), utcOffset);

  return {
    identityKey,
    title,
    url,
    summary: summary ?? null,
    content: content ?? null,
    author: author ?? null,
    publishedAt: date.publishedAt,
    publicationTime: date.publicationTime ?? undefined,
  };
}

/**
 * 解析 RSS/Atom/RDF 订阅文档。
 * 条目按文档顺序返回；同一文档内重复 identityKey 只保留第一条。
 */
export function parseFeed(xml: string, opts: ParseFeedOptions = {}): FeedCandidate[] {
  const source = String(xml ?? '');
  if (!source.trim()) return [];

  const utcOffset = normalizeOffset(opts.publishedAtUtcOffset);
  let $: cheerio.CheerioAPI;
  try {
    $ = cheerio.load(source, { xmlMode: true });
  } catch {
    return [];
  }

  const nodes = [...$('item').toArray(), ...$('entry').toArray()] as FeedNode[];
  if (!nodes.length) return [];

  const candidates: FeedCandidate[] = [];
  const seen = new Set<string>();
  for (const node of nodes) {
    const candidate = readEntry($, node, utcOffset);
    if (!candidate || seen.has(candidate.identityKey)) continue;
    seen.add(candidate.identityKey);
    candidates.push(candidate);
  }
  return candidates;
}
