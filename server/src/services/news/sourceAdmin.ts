// AI 资讯「信源管理」服务：列表 / 更新 / 新增 RSS / 删除。
// 返回严格对齐 docs/AI资讯页面_接口契约.md 第 7 节的 SourceDTO。
// 纯校验与映射函数（validateIntervalMinutes / normalizeFeedUrl / generateSourceSlug / sourceDto）
// 单独导出，便于不连库、不联网的单元测试。

import type { Prisma } from '@prisma/client';
import { prisma } from '../../db.js';
import type { Tier } from './types.js';

/** SourceDTO：契约第 7 节定义的前端形态。 */
export interface SourceDTO {
  id: string;
  slug: string;
  name: string;
  kind: string;
  tier: string;
  enabled: boolean;
  intervalMinutes: number;
  lastFetchAt: string | null;
  lastOkAt: string | null;
  nextFetchAt: string | null;
  failCount: number;
  lastError: string | null;
  itemCount: number;
  selectedCount: number;
}

/** 列表聚合出的条目计数（一次 groupBy 查询拿到 itemCount / selectedCount）。 */
export interface SourceCounts {
  itemCount: number;
  selectedCount: number;
}

/** 查询 DTO 所需列，避免把 cursor / config 等内部字段带到前端。 */
export const SOURCE_DTO_SELECT = {
  id: true,
  slug: true,
  name: true,
  kind: true,
  tier: true,
  enabled: true,
  intervalMinutes: true,
  lastFetchAt: true,
  lastOkAt: true,
  nextFetchAt: true,
  failCount: true,
  lastError: true,
} satisfies Prisma.SourceSelect;

/** sourceDto 的入参：只要求 DTO 涉及的列，测试可直接传普通对象。 */
export interface SourceRow {
  id: string;
  slug: string;
  name: string;
  kind: string;
  tier: string;
  enabled: boolean;
  intervalMinutes: number;
  lastFetchAt: Date | null;
  lastOkAt: Date | null;
  nextFetchAt: Date | null;
  failCount: number;
  lastError: string | null;
}

export const MIN_INTERVAL_MINUTES = 5;
export const MAX_INTERVAL_MINUTES = 1440;
export const DEFAULT_INTERVAL_MINUTES = 60;
export const DEFAULT_TIER: Tier = 'T2';
export const VALID_TIERS: readonly Tier[] = ['T1', 'T1_5', 'T2', 'EXCLUDE_MP'];

const MAX_SLUG_LENGTH = 80;
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const SLUG_RETRY_TIMES = 5;

/** 参数非法（路由层映射为 400）。 */
export class SourceValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceValidationError';
  }
}

/** slug 唯一冲突（路由层映射为 409）。 */
export class SourceConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SourceConflictError';
  }
}

function toIso(value: Date | null): string | null {
  return value ? value.toISOString() : null;
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string })?.code === 'P2002';
}

/** Prisma Source 行 → 契约 SourceDTO。 */
export function sourceDto(row: SourceRow, counts: SourceCounts): SourceDTO {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    kind: row.kind,
    tier: row.tier,
    enabled: row.enabled,
    intervalMinutes: row.intervalMinutes,
    lastFetchAt: toIso(row.lastFetchAt),
    lastOkAt: toIso(row.lastOkAt),
    nextFetchAt: toIso(row.nextFetchAt),
    failCount: row.failCount,
    lastError: row.lastError,
    itemCount: counts.itemCount,
    selectedCount: counts.selectedCount,
  };
}

/** 抓取间隔校验：必须是 5–1440 之间的整数分钟。 */
export function validateIntervalMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    throw new SourceValidationError(
      `抓取间隔需为 ${MIN_INTERVAL_MINUTES}–${MAX_INTERVAL_MINUTES} 分钟的整数`
    );
  }
  if (value < MIN_INTERVAL_MINUTES || value > MAX_INTERVAL_MINUTES) {
    throw new SourceValidationError(
      `抓取间隔需在 ${MIN_INTERVAL_MINUTES}–${MAX_INTERVAL_MINUTES} 分钟之间`
    );
  }
  return value;
}

/** feedUrl 校验：必须是带 http(s) 协议的合法 URL，返回规范化后的地址。 */
export function normalizeFeedUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) {
    throw new SourceValidationError('feedUrl 不能为空');
  }
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new SourceValidationError('feedUrl 必须是合法的 URL（含 http/https 协议）');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new SourceValidationError('feedUrl 只支持 http/https 协议');
  }
  if (!url.hostname) {
    throw new SourceValidationError('feedUrl 缺少主机名');
  }
  return url.toString();
}

/** 主机名清洗：去掉 www.、非字母数字折叠为连字符。 */
export function slugifyHostname(hostname: string): string {
  const cleaned = hostname
    .toLowerCase()
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return cleaned || 'feed';
}

/** 4 位随机后缀（0-9a-z）。 */
export function randomSlugSuffix(): string {
  return Math.random().toString(36).slice(2, 6).padEnd(4, '0');
}

/**
 * 生成 RSS 信源 slug：`rss-<主机名清洗>-<4 位随机>`。
 * suffix 可注入，便于测试确定性输出。
 */
export function generateSourceSlug(feedUrl: string, suffix: string = randomSlugSuffix()): string {
  let hostname = '';
  try {
    hostname = new URL(feedUrl).hostname;
  } catch {
    hostname = '';
  }
  const base = hostname ? slugifyHostname(hostname) : 'feed';
  const tail = (suffix || randomSlugSuffix()).toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
  return `rss-${base}-${tail || randomSlugSuffix()}`;
}

/** 显式传入的 slug：缺省返回 null；格式非法抛 400。 */
export function normalizeSlug(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new SourceValidationError('slug 必须是字符串');
  const slug = value.trim().toLowerCase();
  if (!slug) return null;
  if (slug.length > MAX_SLUG_LENGTH) {
    throw new SourceValidationError(`slug 长度不能超过 ${MAX_SLUG_LENGTH} 个字符`);
  }
  if (!SLUG_PATTERN.test(slug)) {
    throw new SourceValidationError('slug 只能包含小写字母、数字和连字符，且以字母或数字开头结尾');
  }
  return slug;
}

function normalizeTier(value: unknown): Tier {
  if (value === undefined || value === null || value === '') return DEFAULT_TIER;
  if (typeof value !== 'string' || !VALID_TIERS.includes(value as Tier)) {
    throw new SourceValidationError(`tier 必须是 ${VALID_TIERS.join(' / ')} 之一`);
  }
  return value as Tier;
}

export interface UpdateSourceInput {
  enabled?: unknown;
  intervalMinutes?: unknown;
}

export interface CreateSourceInput {
  name?: unknown;
  feedUrl?: unknown;
  tier?: unknown;
  slug?: unknown;
}

/** 单源条目计数：只查该源，供更新后返回完整 DTO。 */
async function countsForSource(sourceId: string): Promise<SourceCounts> {
  const rows = await prisma.sourceItem.groupBy({
    by: ['isSelected'],
    where: { sourceId },
    _count: { _all: true },
  });
  const counts: SourceCounts = { itemCount: 0, selectedCount: 0 };
  for (const row of rows) {
    counts.itemCount += row._count._all;
    if (row.isSelected) counts.selectedCount += row._count._all;
  }
  return counts;
}

/** 列表：按 enabled desc, name asc 排序；itemCount / selectedCount 一次 groupBy 聚合。 */
export async function listSources(): Promise<SourceDTO[]> {
  const [rows, grouped] = await Promise.all([
    prisma.source.findMany({
      select: SOURCE_DTO_SELECT,
      orderBy: [{ enabled: 'desc' }, { name: 'asc' }],
    }),
    prisma.sourceItem.groupBy({
      by: ['sourceId', 'isSelected'],
      _count: { _all: true },
    }),
  ]);

  const countsBySource = new Map<string, SourceCounts>();
  for (const group of grouped) {
    const counts = countsBySource.get(group.sourceId) ?? { itemCount: 0, selectedCount: 0 };
    counts.itemCount += group._count._all;
    if (group.isSelected) counts.selectedCount += group._count._all;
    countsBySource.set(group.sourceId, counts);
  }

  return rows.map(row =>
    sourceDto(row, countsBySource.get(row.id) ?? { itemCount: 0, selectedCount: 0 })
  );
}

/** 更新启停 / 抓取间隔；不存在返回 null，参数非法抛 400。 */
export async function updateSource(
  id: string,
  input: UpdateSourceInput = {}
): Promise<SourceDTO | null> {
  const data: { enabled?: boolean; intervalMinutes?: number } = {};

  if (input.enabled !== undefined) {
    if (typeof input.enabled !== 'boolean') {
      throw new SourceValidationError('enabled 必须是布尔值');
    }
    data.enabled = input.enabled;
  }
  if (input.intervalMinutes !== undefined) {
    data.intervalMinutes = validateIntervalMinutes(input.intervalMinutes);
  }
  if (!Object.keys(data).length) {
    throw new SourceValidationError('没有可更新的字段（enabled / intervalMinutes）');
  }

  const existing = await prisma.source.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return null;

  const updated = await prisma.source.update({
    where: { id },
    data,
    select: SOURCE_DTO_SELECT,
  });
  const counts = await countsForSource(id);
  return sourceDto(updated, counts);
}

/** 新增 RSS 信源；name/feedUrl 非法抛 400，slug 冲突抛 409。 */
export async function createSource(input: CreateSourceInput = {}): Promise<SourceDTO> {
  const name = typeof input.name === 'string' ? input.name.trim() : '';
  if (!name) throw new SourceValidationError('name 不能为空');
  if (name.length > 120) throw new SourceValidationError('name 长度不能超过 120 个字符');

  const feedUrl = normalizeFeedUrl(input.feedUrl);
  const tier = normalizeTier(input.tier);
  const explicitSlug = normalizeSlug(input.slug);

  const baseData = {
    name,
    kind: 'rss',
    config: JSON.stringify({ feedUrl }),
    tier,
    participationMode: 'editorial',
    acquisition: 'feed',
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    enabled: true,
    nextFetchAt: null,
  };

  let slug = explicitSlug ?? generateSourceSlug(feedUrl);
  for (let attempt = 0; attempt < SLUG_RETRY_TIMES; attempt += 1) {
    try {
      const created = await prisma.source.create({
        data: { ...baseData, slug },
        select: SOURCE_DTO_SELECT,
      });
      return sourceDto(created, { itemCount: 0, selectedCount: 0 });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // 手动指定的 slug 冲突直接 409；自动生成的重试几次换随机后缀。
      if (explicitSlug) {
        throw new SourceConflictError(`slug 已存在：${explicitSlug}`);
      }
      slug = generateSourceSlug(feedUrl);
    }
  }

  throw new SourceConflictError('自动生成的 slug 连续冲突，请手动指定 slug');
}

/** 删除信源（其条目由数据库 onDelete: Cascade 级联删除）；不存在返回 false。 */
export async function deleteSource(id: string): Promise<boolean> {
  const result = await prisma.source.deleteMany({ where: { id } });
  return result.count > 0;
}
