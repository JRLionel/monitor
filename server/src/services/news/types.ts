// AI 资讯（精选 / 全部动态 / 热点榜 / AI 日报）共享类型与常量。
// 借鉴 AIHOT 的「源订阅」通道：信源 → 条目 → AI 判定 → 精选 / 事件 / 日报。

export type SourceKind =
  | 'rss'
  | 'web_list'
  | 'json_list'
  | 'x_search'
  | 'mp_account'
  | 'external';

export type Tier = 'T1' | 'T1_5' | 'T2' | 'EXCLUDE_MP';

export type ParticipationMode = 'editorial' | 'hot_signal' | 'isolated';

export type Acquisition = 'feed' | 'keyword_search';

/** 采集器统一产出的候选条目。 */
export interface FeedCandidate {
  /** 源内稳定身份：URL 归一化后的哈希（或 RSS guid 派生），用于判重幂等。 */
  identityKey: string;
  title: string;
  url: string;
  summary?: string | null;
  content?: string | null;
  author?: string | null;
  publishedAt?: Date | null;
  /** 'date' 表示原文只有日期（按源时区日历日读），'datetime' 表示精确时刻。 */
  publicationTime?: 'date' | 'datetime';
}

/** 信源配置（按 kind 白名单校验，不认识的键保存/抓取失败并给出原因）。 */
export interface SourceConfig {
  feedUrl?: string;
  /** web_list 用：CSS 选择器 */
  itemSelector?: string;
  linkSelector?: string;
  titleSelector?: string;
  publishedAtSelector?: string;
  /** json_list 用：字段路径 */
  itemsPath?: string;
  titlePaths?: string[];
  urlTemplate?: string;
  summaryPaths?: string[];
  publishedAtPath?: string;
  publishedAtUnit?: 'epoch_s' | 'epoch_ms' | 'yyyymmdd' | 'iso';
  /** 无时区时间的默认偏移，默认 +08:00 */
  publishedAtUtcOffset?: string;
  /** 仅收这些前缀的链接（web_list 常用） */
  allowUrlPrefixes?: string[];
}

/** 精选门槛：两次评分不做的轻量版——单次 0-100 分，按信源分级取门槛。 */
export const SELECTION_THRESHOLDS: Record<Tier, number> = {
  T1: 60,
  T1_5: 65,
  T2: 76,
  EXCLUDE_MP: 101,
};

/** 单次抓取最多导入多少条（首次导入基线用途）。 */
export const INITIAL_BACKFILL_LIMIT = 30;

/** 每次抓取最多为多少条调用 AI 判定（成本护栏）。 */
export const ANALYZE_PER_RUN_LIMIT = 40;

/** 日报默认出刊时间（北京时区 HH:mm）。 */
export const DAILY_REPORT_TIME = '09:00';

/** 事件热度：独立来源数与条目数加权，24 小时半衰。 */
export const HEAT_HALF_LIFE_HOURS = 24;

/** 前端展示用的条目形态（routes/news.ts 统一按此返回）。 */
export interface NewsItemDTO {
  id: string;
  title: string;
  titleZh: string | null;
  summary: string | null;
  summaryZh: string | null;
  reason: string | null;
  url: string;
  author: string | null;
  publishedAt: string | null;
  publicationTime: string | null;
  category: string | null;
  tags: string[];
  score: number | null;
  importance: string | null;
  isSelected: boolean;
  source: { slug: string; name: string; tier: Tier };
  event: { id: string; title: string; sourceCount: number } | null;
}

export interface HotEventDTO {
  id: string;
  title: string;
  digest: string | null;
  heat: number;
  sourceCount: number;
  itemCount: number;
  lastSeenAt: string;
  items: Array<{
    id: string;
    title: string;
    titleZh: string | null;
    url: string;
    sourceName: string;
    publishedAt: string | null;
  }>;
}

export interface DailyReportSectionItem {
  title: string;
  what: string;
  why: string;
  url: string;
  publishedAt: string | null;
  importance: string | null;
  sourceName: string;
  /** verified | partial | unverified | null（原文核验状态，P1 才启用） */
  verification: string | null;
}

export interface DailyReportSections {
  lead: DailyReportSectionItem | null;
  items: DailyReportSectionItem[];
  watchlist: string[];
  stats: { selected: number; sources: number };
}
