// AI 判定配额：可在「系统设置 → 信息服务」里调整，保存后下一轮判定立即使用新值，无需重启后端。
// 读取优先级：数据库 Setting > 环境变量 > 默认值。

import { getSetting, putSetting } from '../settings.js';

export const DEFAULT_ANALYZE_PER_RUN = 120;
export const DEFAULT_ANALYZE_DAILY_LIMIT = 300;

export const ANALYZE_PER_RUN_MIN = 1;
// 与 score.ts 的 MAX_LIMIT 保持一致：单批过大只会长时间占用判定流水线。
export const ANALYZE_PER_RUN_MAX = 200;
export const ANALYZE_DAILY_LIMIT_MIN = 1;
export const ANALYZE_DAILY_LIMIT_MAX = 100000;

const PER_RUN_KEY = 'news.analyzePerRun';
const DAILY_LIMIT_KEY = 'news.analyzeDailyLimit';

export interface NewsAnalyzeConfig {
  perRun: number;
  dailyLimit: number;
}

export class NewsAnalyzeConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NewsAnalyzeConfigError';
  }
}

function toPositiveInt(value: unknown): number | null {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function envInt(name: string, fallback: number): number {
  return toPositiveInt(process.env[name]) ?? fallback;
}

/** 当前生效的判定配额；数据库未配置时回落到环境变量与默认值。 */
export async function getNewsAnalyzeConfig(): Promise<NewsAnalyzeConfig> {
  const [savedPerRun, savedDailyLimit] = await Promise.all([
    getSetting(PER_RUN_KEY),
    getSetting(DAILY_LIMIT_KEY),
  ]);

  return {
    perRun: Math.min(
      toPositiveInt(savedPerRun) ?? envInt('NEWS_ANALYZE_PER_RUN', DEFAULT_ANALYZE_PER_RUN),
      ANALYZE_PER_RUN_MAX
    ),
    dailyLimit: Math.min(
      toPositiveInt(savedDailyLimit) ?? envInt('NEWS_ANALYZE_DAILY_LIMIT', DEFAULT_ANALYZE_DAILY_LIMIT),
      ANALYZE_DAILY_LIMIT_MAX
    ),
  };
}

/** 保存配额；两个值都是必填正整数，越界直接拒绝。 */
export async function saveNewsAnalyzeConfig(input: {
  perRun?: unknown;
  dailyLimit?: unknown;
}): Promise<NewsAnalyzeConfig> {
  const perRun = toPositiveInt(input.perRun);
  if (perRun === null || perRun < ANALYZE_PER_RUN_MIN || perRun > ANALYZE_PER_RUN_MAX) {
    throw new NewsAnalyzeConfigError(
      `每批判定条数需为 ${ANALYZE_PER_RUN_MIN}–${ANALYZE_PER_RUN_MAX} 的整数`
    );
  }

  const dailyLimit = toPositiveInt(input.dailyLimit);
  if (
    dailyLimit === null ||
    dailyLimit < ANALYZE_DAILY_LIMIT_MIN ||
    dailyLimit > ANALYZE_DAILY_LIMIT_MAX
  ) {
    throw new NewsAnalyzeConfigError(
      `每日判定上限需为 ${ANALYZE_DAILY_LIMIT_MIN}–${ANALYZE_DAILY_LIMIT_MAX} 的整数`
    );
  }

  await Promise.all([
    putSetting(PER_RUN_KEY, String(perRun)),
    putSetting(DAILY_LIMIT_KEY, String(dailyLimit)),
  ]);

  return { perRun, dailyLimit };
}
