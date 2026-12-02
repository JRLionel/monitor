/**
 * 资讯页共用的时间 / 标签格式化（纯函数，无 React 依赖）。
 * 日期一律按北京时间（Asia/Shanghai）切分，与后端「北京日期今日」口径一致。
 */

export const BIZ_TIME_ZONE = 'Asia/Shanghai';

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const DAY_KEY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: BIZ_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** 北京时区的日期键：2026-12-02。 */
export function dayKeyOf(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'unknown';
  return DAY_KEY_FORMATTER.format(date);
}

/** 北京“今天”的日期键。 */
export function todayKey(): string {
  return DAY_KEY_FORMATTER.format(new Date());
}

function keyOffsetByDays(days: number): string {
  return DAY_KEY_FORMATTER.format(new Date(Date.now() + days * 24 * 60 * 60 * 1000));
}

/** 日期分组标签：今天 / 昨天 / 12月2日 周三。 */
export function dayLabelOf(key: string): string {
  if (key === 'unknown') return '时间未标注';
  if (key === todayKey()) return '今天';
  if (key === keyOffsetByDays(-1)) return '昨天';
  const [, month, day] = key.split('-');
  const weekday = WEEKDAY_LABELS[new Date(`${key}T12:00:00+08:00`).getUTCDay()] ?? '';
  return `${Number(month)}月${Number(day)}日 ${weekday}`;
}

/** 给统计条用的“12-02 09:30”式时间（北京时间）。 */
export function formatBeijingDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: BIZ_TIME_ZONE,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toLocaleString('zh-CN');
  }
}

/** 日报日期（YYYY-MM-DD）格式化为“2026 年 12 月 2 日 · 周三”。 */
export function formatReportDate(dayKey: string | null | undefined): string {
  if (!dayKey) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dayKey);
  if (!match) return dayKey;
  const [, year, month, day] = match;
  const weekday = WEEKDAY_LABELS[new Date(`${year}-${month}-${day}T12:00:00+08:00`).getUTCDay()] ?? '';
  return `${year} 年 ${Number(month)} 月 ${Number(day)} 日${weekday ? ` · ${weekday}` : ''}`;
}

/** T1_5 / EXCLUDE_MP 展示为 T1.5 / MP。 */
export function tierLabel(tier: string): string {
  return tier === 'T1_5' ? 'T1.5' : tier === 'EXCLUDE_MP' ? 'MP' : tier;
}
