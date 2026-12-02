import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Eye,
  Flame,
  Rss,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import {
  newsApi,
  type HotEvent,
  type NewsItem,
  type NewsStats,
  type PagePagination,
} from '../../services/api';
import { cn } from '../../lib/utils';
import { formatDateTime, relativeTime } from '../../utils/relativeTime';
import NewsCard from './NewsCard';
import {
  CategoryTabs,
  Chip,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  Pager,
  RefreshActionButton,
  RefreshStatus,
  type NewsFilterKey,
} from './common';
import { useRefreshAction, type RefreshFeedback, type ToastFn } from './refresh';
import { dayKeyOf, dayLabelOf, formatBeijingDateTime } from './format';

interface SelectedFeedProps {
  onOpenHot?: () => void;
  onOpenAll?: () => void;
  onToast?: ToastFn;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请求失败，请稍后重试';
}

/** 顶部统计条单格。 */
function StatCell({
  label,
  en,
  value,
  hint,
  loading,
}: {
  label: string;
  en: string;
  value: string;
  hint?: string;
  loading?: boolean;
}) {
  return (
    <div className="panel-soft px-4 py-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="tech-label">{label}</span>
        <span className="font-mono-tech text-[9px] tracking-[0.16em] text-[#c0cbd6]">{en}</span>
      </div>
      {loading ? (
        <div className="mt-2 h-7 w-16 animate-pulse rounded bg-[#e8edf2]" />
      ) : (
        <p className="font-display mt-1.5 text-[26px] leading-none tracking-tight text-[#0b1726] tabular-nums">
          {value}
        </p>
      )}
      <p className="mt-1.5 h-4 truncate text-[10px] text-[#8a99a8]">{hint ?? ''}</p>
    </div>
  );
}

/** 热点横条：前 5 个跨源事件，点击进入热点榜。 */
function HotStrip({ events, onOpenHot }: { events: HotEvent[]; onOpenHot?: () => void }) {
  if (events.length === 0) return null;
  return (
    <section className="panel overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-[#edf1f5] px-4 py-2.5">
        <span className="tech-label inline-flex items-center gap-1.5">
          <Flame className="h-3.5 w-3.5 text-[#ff5a36]" />
          跨源热点 · Hot Topics
        </span>
        <button
          type="button"
          onClick={() => onOpenHot?.()}
          className="btn btn-ghost btn-xs group"
        >
          查看 AI 热点榜
          <ArrowRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5" />
        </button>
      </div>
      <div className="flex gap-2.5 overflow-x-auto p-3">
        {events.map((event, index) => (
          <button
            key={event.id}
            type="button"
            onClick={() => onOpenHot?.()}
            className="panel-hover group w-[228px] shrink-0 rounded-xl border border-[#e8edf2] bg-[#fbfcfe] p-3 text-left transition-colors hover:border-[#c9d5df]"
          >
            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-[10px] font-bold tracking-[0.12em] text-[#ff5a36]">
                NO.{String(index + 1).padStart(2, '0')}
              </span>
              <Chip tone="muted">{event.sourceCount} 个来源</Chip>
              <span className="ml-auto text-[10px] text-[#a4b1bd]">
                {relativeTime(event.lastSeenAt)}
              </span>
            </div>
            <p className="mt-1.5 line-clamp-2 text-[12.5px] font-medium leading-[1.55] text-[#24384d] transition-colors group-hover:text-[#0b1726]">
              {event.title}
            </p>
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * 精选页：统计条 + 热点横条 + 按天分组的时间线（日期竖轨 + NewsCard），支持分页与手动刷新。
 */
export default function SelectedFeed({ onOpenHot, onOpenAll, onToast }: SelectedFeedProps) {
  const [stats, setStats] = useState<NewsStats | null>(null);
  const [hot, setHot] = useState<HotEvent[]>([]);
  const [items, setItems] = useState<NewsItem[]>([]);
  const [pagination, setPagination] = useState<PagePagination | null>(null);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<NewsFilterKey>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSummary = useCallback(async () => {
    const [statsResult, hotResult] = await Promise.allSettled([newsApi.stats(), newsApi.hot(5)]);
    if (!mountedRef.current) return;
    if (statsResult.status === 'fulfilled') setStats(statsResult.value.data ?? null);
    if (hotResult.status === 'fulfilled') setHot(hotResult.value.data ?? []);
  }, []);

  const loadSelected = useCallback(async (targetPage: number) => {
    setLoading(true);
    setError(null);
    try {
      const result = await newsApi.selected({ page: targetPage, limit: 20, filter });
      if (!mountedRef.current) return;
      setItems(result.data ?? []);
      setPagination(result.pagination ?? null);
    } catch (loadError) {
      if (!mountedRef.current) return;
      setItems([]);
      setPagination(null);
      setError(errorMessage(loadError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    void loadSelected(page);
  }, [loadSelected, page]);

  // 还有条目在等待 AI 判定时，自动轮询让内容"自己长出来"（每 15 秒）。
  useEffect(() => {
    const pending = stats?.pending ?? 0;
    if (pending <= 0) return;
    const timer = setInterval(() => {
      void loadSummary();
      void loadSelected(page);
    }, 15_000);
    return () => clearInterval(timer);
  }, [stats?.pending, loadSummary, loadSelected, page]);

  /**
   * 手动刷新：提交后台抓取后轮询 lastFetchAt / total，
   * 有变化就重新拉列表并报告新增条数；20 秒仍未完成则提示转后台。
   */
  const refreshAction = useCallback(async (): Promise<RefreshFeedback> => {
    const baselineFetchAt = stats?.lastFetchAt ?? null;
    const baselineTotal = stats?.total ?? null;
    await newsApi.refresh();

    const startedAt = Date.now();
    let latest: NewsStats | null = null;
    let changed = false;
    while (Date.now() - startedAt < 20_000) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      if (!mountedRef.current) break;
      try {
        const result = await newsApi.stats();
        latest = result.data ?? null;
        if (
          latest &&
          (latest.total !== (baselineTotal ?? 0) ||
            (latest.lastFetchAt !== null && latest.lastFetchAt !== baselineFetchAt))
        ) {
          changed = true;
          break;
        }
      } catch {
        /* 单次轮询失败继续等待 */
      }
    }

    await Promise.all([loadSummary(), loadSelected(page)]);
    if (!mountedRef.current) return { message: '抓取完成', tone: 'success' };

    if (!changed) {
      return {
        message:
          Date.now() - startedAt >= 20_000
            ? '抓取仍在后台进行，稍后自动更新'
            : '抓取完成，暂无新内容',
        tone: 'success',
      };
    }

    if (baselineTotal === null) {
      return { message: '抓取完成，列表已更新', tone: 'success' };
    }
    const delta = Math.max(0, (latest?.total ?? baselineTotal) - baselineTotal);
    return {
      message: delta > 0 ? `抓取完成，新增 ${delta} 条资讯` : '抓取完成，列表已更新',
      tone: 'success',
    };
  }, [loadSelected, loadSummary, page, stats]);

  const {
    running: refreshing,
    feedback: refreshFeedback,
    refresh: handleRefresh,
  } = useRefreshAction({ action: refreshAction, onToast, successToast: true });

  const groups = useMemo(() => {
    const result: { key: string; label: string; items: NewsItem[] }[] = [];
    for (const item of items) {
      const key = dayKeyOf(item.publishedAt);
      const last = result[result.length - 1];
      if (last && last.key === key) {
        last.items.push(item);
      } else {
        result.push({ key, label: dayLabelOf(key), items: [item] });
      }
    }
    return result;
  }, [items]);

  const hasItems = items.length > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Featured / 精选"
        title="今日 AI 精选"
        description="按信源分级门槛筛出的高价值 AI 资讯，AI 判定后附中文标题与推荐理由。"
        actions={
          <div className="toolbar">
            <RefreshActionButton
              running={refreshing}
              onClick={() => void handleRefresh()}
              label="立即刷新"
              runningLabel="抓取中…"
              variant="primary"
            />
            <RefreshStatus feedback={refreshFeedback} />
            {onOpenAll && (
              <button
                type="button"
                onClick={onOpenAll}
                className="btn btn-outline group"
              >
                全部动态
                <ArrowRight className="h-4 w-4 text-[#1d4ed8] transition-transform group-hover:translate-x-0.5" />
              </button>
            )}
          </div>
        }
      />

      {/* 统计条 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCell
          label="今日精选"
          en="TODAY"
          loading={!stats && loading}
          value={stats ? String(stats.todaySelected) : '—'}
          hint="北京日期今日新增"
        />
        <StatCell
          label="累计入库"
          en="TOTAL"
          loading={!stats && loading}
          value={stats ? stats.total.toLocaleString('zh-CN') : '—'}
          hint="已判定条目总数"
        />
        <StatCell
          label="信源数"
          en="SOURCES"
          loading={!stats && loading}
          value={stats ? String(stats.sourceCount) : '—'}
          hint="启用中的 RSS 信源"
        />
        <StatCell
          label="最近抓取"
          en="LAST FETCH"
          loading={!stats && loading}
          value={stats?.lastFetchAt ? relativeTime(stats.lastFetchAt) : '—'}
          hint={stats?.lastFetchAt ? formatBeijingDateTime(stats.lastFetchAt) : '暂无抓取记录'}
        />
      </div>

      {/* 分类筛选位：全部 / 一手 / 模型 / 产品 / 行业 / 论文 / 教程 / 观点（一次只能选一个） */}
      <CategoryTabs
        value={filter}
        onChange={(next) => {
          setFilter(next);
          setPage(1);
        }}
      />

      <HotStrip events={hot} onOpenHot={onOpenHot} />

      {/* 时间线主体 */}
      {loading && !hasItems ? (
        <LoadingBlock rows={5} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void loadSelected(page)} />
      ) : !hasItems ? (
        <EmptyState
          icon={<Sparkles className="h-5 w-5" />}
          title="还没有精选内容"
          description={
            filter !== 'all'
              ? '该分类下暂无内容，试试「全部」，或稍后刷新。'
              : stats && (stats.pending ?? 0) > 0
                ? `AI 正在判定中：还有 ${stats.pending} 条待处理，页面会自动刷新（约 15 秒）。首批内容通常 1 分钟内出现。`
                : '去「全部动态」看看，或稍后刷新。新信源首次抓取后需要 AI 判定一段时间才会出现在精选。'
          }
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              {onOpenAll && (
                <button
                  type="button"
                  onClick={onOpenAll}
                  className="btn btn-primary btn-sm"
                >
                  去「全部动态」
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              )}
              <RefreshActionButton
                running={refreshing}
                onClick={() => void handleRefresh()}
                label="立即刷新"
                runningLabel="抓取中…"
                size="sm"
              />
            </div>
          }
        />
      ) : (
        <>
          <div className={cn('transition-opacity', loading && 'opacity-60')}>
            {groups.map((group) => (
              <section key={group.key} className="pb-7 last:pb-0">
                <div className="grid gap-x-4 sm:grid-cols-[88px_minmax(0,1fr)]">
                  {/* 左侧日期标签 */}
                  <div className="mb-2 sm:mb-0 sm:pt-1">
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#dfe6ec] bg-white px-2.5 py-1 font-mono-tech text-[10px] tracking-[0.06em] text-[#42576b]">
                      {group.label}
                    </span>
                    <span className="ml-2 text-[10px] text-[#a4b1bd] sm:ml-0 sm:mt-1.5 sm:block">
                      {group.items.length} 条
                    </span>
                  </div>
                  {/* 右侧竖线 + 卡片 */}
                  <div className="relative space-y-3 border-l border-[#dfe6ec] pl-4 sm:pl-5">
                    <span className="absolute -left-[4.5px] top-2 h-2 w-2 rounded-full border-2 border-white bg-[#1d4ed8]" />
                    {group.items.map((item) => (
                      <NewsCard key={item.id} item={item} variant="selected" />
                    ))}
                  </div>
                </div>
              </section>
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <Pager
              page={pagination.page}
              totalPages={pagination.totalPages}
              total={pagination.total}
              onChange={setPage}
            />
          )}
        </>
      )}

      {/* 底部说明 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-[#dfe6ec] pt-4 text-[10px] text-[#a4b1bd]">
        <span className="inline-flex items-center gap-1">
          <TrendingUp className="h-3 w-3" />
          精选门槛：T1 60 / T1.5 65 / T2 76
        </span>
        <span className="inline-flex items-center gap-1">
          <Eye className="h-3 w-3" />
          摘要来自原文，中文由 AI 生成
        </span>
        <span className="inline-flex items-center gap-1">
          <Rss className="h-3 w-3" />
          {stats ? `${stats.sourceCount} 个 RSS 信源` : 'RSS 信源'}
        </span>
        {stats?.lastFetchAt && (
          <span className="ml-auto" title={formatDateTime(stats.lastFetchAt)}>
            最近抓取 {formatBeijingDateTime(stats.lastFetchAt)}
          </span>
        )}
      </div>
    </div>
  );
}
