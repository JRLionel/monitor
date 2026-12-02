// 抓取到期的 RSS 信源：条件请求 → 解析 → 按 identityKey 判重入库 → 更新健康状态与下次抓取时间。
// 源之间串行（同一时刻最多 1 个出站请求），单个源失败只退避该源，不影响其它源。

import type { Source } from '@prisma/client';
import { prisma } from '../../db.js';
import { browserHeaders, describeHttpError, httpGet, sleep } from '../http.js';
import { parseFeed } from './rss.js';
import { identityKeyForUrl } from './url.js';
import {
  INITIAL_BACKFILL_LIMIT,
  type FeedCandidate,
  type SourceConfig,
} from './types.js';

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;
const FETCH_TIMEOUT_MS = 15_000;
/** 连续失败第 1~5 次的退避分钟数；第 5 次失败后自动暂停该源。 */
const BACKOFF_MINUTES = [15, 30, 60, 120, 240];
const MAX_FAILURES = 5;
/** 源之间的间隔，避免瞬时打满外部站点。 */
const SOURCE_GAP_MS = 300;

export interface IngestOptions {
  /** 忽略 nextFetchAt，立即抓取（手动刷新用）。 */
  force?: boolean;
  /** 本次最多抓取多少个源，默认 10。 */
  limit?: number;
}

export interface IngestResult {
  sources: number;
  created: number;
  skipped: number;
  failed: number;
}

/** 单源手动抓取的结果；status='failed' 时健康字段已按退避规则写回。 */
export interface IngestSourceResult {
  created: number;
  skipped: number;
  status: 'ok' | 'failed' | 'not-found';
  error?: string;
}

/** 发现时已发布超过 48 小时 → 视为旧文（对应 AIHOT 的「旧文不刷屏」）。 */
const STALE_ON_DISCOVERY_MS = 48 * 3_600_000;

function isStaleOnDiscovery(publishedAt: Date | null | undefined): boolean {
  if (!publishedAt) return false;
  const time = publishedAt.getTime();
  if (!Number.isFinite(time)) return false;
  return Date.now() - time > STALE_ON_DISCOVERY_MS;
}

interface FeedCursor {
  etag?: string;
  lastModified?: string;
}

function normalizeLimit(limit?: number): number {
  const value = Number(limit);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_LIMIT;
  return Math.min(Math.floor(value), MAX_LIMIT);
}

function readJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** 只取认识的键，避免把脏数据当配置用。 */
function readConfig(raw: string): SourceConfig {
  const parsed = readJsonObject(raw);
  const config: SourceConfig = {};
  if (typeof parsed.feedUrl === 'string') config.feedUrl = parsed.feedUrl;
  if (typeof parsed.publishedAtUtcOffset === 'string') {
    config.publishedAtUtcOffset = parsed.publishedAtUtcOffset;
  }
  return config;
}

function readCursor(raw: string | null): FeedCursor {
  const parsed = readJsonObject(raw);
  const cursor: FeedCursor = {};
  if (typeof parsed.etag === 'string' && parsed.etag) cursor.etag = parsed.etag;
  if (typeof parsed.lastModified === 'string' && parsed.lastModified) {
    cursor.lastModified = parsed.lastModified;
  }
  return cursor;
}

function headerValue(value: unknown): string | undefined {
  if (typeof value === 'string' && value) return value;
  if (Array.isArray(value) && typeof value[0] === 'string' && value[0]) return value[0];
  return undefined;
}

/** 该源已入库条目里最新的发布时间；用于后续增量抓取的水位线。 */
async function latestPublishedAt(sourceId: string): Promise<Date | null> {
  const row = await prisma.sourceItem.findFirst({
    where: { sourceId, publishedAt: { not: null } },
    orderBy: { publishedAt: 'desc' },
    select: { publishedAt: true },
  });
  return row?.publishedAt ?? null;
}

async function markSuccess(source: Source, now: Date, cursor: string | null): Promise<void> {
  const intervalMs = Math.max(1, source.intervalMinutes || 60) * 60_000;
  await prisma.source.update({
    where: { id: source.id },
    data: {
      lastFetchAt: now,
      lastOkAt: now,
      failCount: 0,
      lastError: null,
      nextFetchAt: new Date(now.getTime() + intervalMs),
      cursor,
    },
  });
}

async function recordFailure(source: Source, error: unknown, now: Date): Promise<void> {
  const message = describeHttpError(error).slice(0, 500);
  const failCount = source.failCount + 1;
  const paused = failCount >= MAX_FAILURES;
  const delayMinutes = BACKOFF_MINUTES[Math.min(failCount - 1, BACKOFF_MINUTES.length - 1)];
  const lastError = paused ? `${message}（连续失败 ${failCount} 次，已自动暂停）` : message;

  try {
    await prisma.source.update({
      where: { id: source.id },
      data: {
        lastFetchAt: now,
        failCount,
        lastError,
        nextFetchAt: new Date(now.getTime() + delayMinutes * 60_000),
        enabled: paused ? false : undefined,
      },
    });
  } catch (updateError) {
    console.error(`[资讯] 更新信源失败状态出错 ${source.slug}:`, updateError);
  }

  console.warn(`[资讯] 抓取失败 ${source.slug}: ${message}`);
}

/** 逐条判重入库：已存在的不覆盖（保留既有 AI 判定结果），只统计新建数量。 */
async function importCandidates(
  sourceId: string,
  candidates: FeedCandidate[]
): Promise<{ created: number; skipped: number }> {
  let created = 0;
  let skipped = 0;

  for (const candidate of candidates) {
    const identityKey = identityKeyForUrl(candidate.url) ?? candidate.identityKey;
    if (!identityKey || !candidate.title || !candidate.url) {
      skipped += 1;
      continue;
    }

    try {
      const existing = await prisma.sourceItem.findUnique({
        where: { identityKey },
        select: { id: true },
      });
      if (existing) {
        skipped += 1;
        continue;
      }

      await prisma.sourceItem.upsert({
        where: { identityKey },
        create: {
          sourceId,
          identityKey,
          title: candidate.title,
          url: candidate.url,
          summary: candidate.summary ?? null,
          content: candidate.content ?? null,
          author: candidate.author ?? null,
          publishedAt: candidate.publishedAt ?? null,
          publicationTime: candidate.publicationTime ?? null,
          // 旧文不刷屏：发现时已发布超过 48 小时的条目（首次导入的存量、迟到的旧帖）
          // 标记为 backfill，不进精选/热点/日报，也不送 AI 判定。
          backfill: isStaleOnDiscovery(candidate.publishedAt),
          status: 'pending',
        },
        update: {},
      });
      created += 1;
    } catch (error) {
      if ((error as { code?: string })?.code === 'P2002') {
        skipped += 1;
      } else {
        console.error(`[资讯] 条目入库失败 ${candidate.url}:`, error);
      }
    }
  }

  return { created, skipped };
}

/** 单个信源的抓取 + 入库（不处理健康状态写回的失败分支，由调用方决定）。 */
async function fetchOneSource(
  source: Source,
  now: Date
): Promise<{ created: number; skipped: number }> {
  const config = readConfig(source.config);
  const feedUrl = String(config.feedUrl ?? '').trim();
  if (!feedUrl) throw new Error('feedUrl 未配置');

  const cursor = readCursor(source.cursor);
  const headers: Record<string, string> = browserHeaders(
    'desktop',
    feedUrl,
    'application/rss+xml, application/atom+xml, application/xml;q=0.9, */*;q=0.8'
  );
  if (cursor.etag) headers['If-None-Match'] = cursor.etag;
  if (cursor.lastModified) headers['If-Modified-Since'] = cursor.lastModified;

  const response = await httpGet<string>(feedUrl, {
    headers,
    responseType: 'text',
    timeoutMs: FETCH_TIMEOUT_MS,
    retries: 1,
    label: `news:${source.slug}`,
  });

  // 304：内容没变，记一次成功抓取，保留原有游标。
  if (response.status === 304) {
    await markSuccess(source, now, source.cursor);
    return { created: 0, skipped: 0 };
  }

  const candidates = parseFeed(String(response.data ?? ''), {
    publishedAtUtcOffset: config.publishedAtUtcOffset,
  });

  const watermark = source.lastOkAt ? await latestPublishedAt(source.id) : null;
  // 首次抓取（或水位线缺失）只取订阅里的前 N 条建立基线；之后只收发布时间更新的条目，
  // 没有发布时间的条目照收（很多订阅不提供时间，不能因此丢新内容）。
  const firstImport = !source.lastOkAt || !watermark;
  const selected = firstImport
    ? candidates.slice(0, INITIAL_BACKFILL_LIMIT)
    : candidates.filter(
        candidate =>
          !candidate.publishedAt || candidate.publishedAt.getTime() > (watermark as Date).getTime()
      );

  const { created, skipped } = await importCandidates(source.id, selected);

  const nextCursor: FeedCursor = {
    etag: headerValue(response.headers?.etag) ?? cursor.etag,
    lastModified: headerValue(response.headers?.['last-modified']) ?? cursor.lastModified,
  };
  await markSuccess(source, now, JSON.stringify(nextCursor));

  return { created, skipped };
}

/**
 * 抓取到期的 RSS 信源（enabled=true 且 nextFetchAt 到期；force=true 时忽略 nextFetchAt）。
 */
export async function ingestDueSources(opts: IngestOptions = {}): Promise<IngestResult> {
  const now = new Date();
  const limit = normalizeLimit(opts.limit);
  const force = opts.force === true;

  const sources = await prisma.source.findMany({
    where: {
      enabled: true,
      kind: 'rss',
      ...(force ? {} : { OR: [{ nextFetchAt: null }, { nextFetchAt: { lte: now } }] }),
    },
    orderBy: [{ nextFetchAt: 'asc' }, { createdAt: 'asc' }],
    take: limit,
  });

  const result: IngestResult = { sources: 0, created: 0, skipped: 0, failed: 0 };
  if (!sources.length) return result;

  for (const source of sources) {
    result.sources += 1;
    try {
      const outcome = await fetchOneSource(source, now);
      result.created += outcome.created;
      result.skipped += outcome.skipped;
    } catch (error) {
      result.failed += 1;
      await recordFailure(source, error, now);
    }

    if (SOURCE_GAP_MS > 0) await sleep(SOURCE_GAP_MS);
  }

  console.log(
    `[资讯] 抓取 ${result.sources} 个信源，新增 ${result.created} 条，跳过 ${result.skipped} 条，失败 ${result.failed} 个`
  );
  return result;
}

/**
 * 手动抓取单个信源：忽略 nextFetchAt 立即抓取（即使源已被自动暂停也会尝试），
 * 成功/失败都照常更新健康字段与 cursor。路由层用于 POST /sources/:id/check。
 */
export async function ingestSource(sourceId: string): Promise<IngestSourceResult> {
  const source = await prisma.source.findUnique({ where: { id: sourceId } });
  if (!source) return { created: 0, skipped: 0, status: 'not-found' };

  const now = new Date();
  try {
    const outcome = await fetchOneSource(source, now);
    console.log(`[资讯] 手动抓取 ${source.slug}: 新增 ${outcome.created} 条，跳过 ${outcome.skipped} 条`);
    return { created: outcome.created, skipped: outcome.skipped, status: 'ok' };
  } catch (error) {
    await recordFailure(source, error, now);
    return {
      created: 0,
      skipped: 0,
      status: 'failed',
      error: describeHttpError(error).slice(0, 500),
    };
  }
}
