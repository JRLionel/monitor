import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { List, Rss, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  newsApi,
  type NewsItem,
  type NewsSort,
  type NewsSourceSummary,
  type PagePagination,
} from '../../services/api';
import { cn } from '../../lib/utils';
import NewsCard from './NewsCard';
import SourcePanel from './SourcePanel';
import {
  CategoryTabs,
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

const PAGE_SIZE = 20;

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请求失败，请稍后重试';
}

const SORT_OPTIONS: { value: NewsSort; label: string }[] = [
  { value: 'latest', label: '最新' },
  { value: 'score', label: '分数' },
];

const SELECT_CLASS =
  'h-9 rounded-lg border border-[#dfe6ec] bg-white px-2.5 text-[12px] text-[#42576b] outline-none transition-colors hover:border-[#c9d5df] focus:border-[#1d4ed8]';

/**
 * 全部动态页：搜索（debounce 400ms）+ 信源过滤 + 排序（最新 / 分数）+ 分页列表。
 */
export default function AllFeed({ onToast }: { onToast?: ToastFn }) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [source, setSource] = useState('');
  const [sort, setSort] = useState<NewsSort>('latest');
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<NewsFilterKey>('all');
  const [items, setItems] = useState<NewsItem[]>([]);
  const [pagination, setPagination] = useState<PagePagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [serverSources, setServerSources] = useState<NewsSourceSummary[]>([]);
  const [seenSources, setSeenSources] = useState<Record<string, string>>({});
  const [sourcePanelOpen, setSourcePanelOpen] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 搜索输入 debounce 400ms
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim()), 400);
    return () => clearTimeout(timer);
  }, [query]);

  // 条件变化时回到第一页
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, source, sort, filter]);

  // 信源列表（后端可选接口；失败则从条目聚合）
  const loadSources = useCallback(async () => {
    try {
      const result = await newsApi.sources();
      if (mountedRef.current) setServerSources(result.data ?? []);
    } catch {
      /* 后端未提供 /news/sources 时静默降级 */
    }
  }, []);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const load = useCallback(
    async (options?: { keepContentOnError?: boolean; throwOnError?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const result = await newsApi.all({
          page,
          limit: PAGE_SIZE,
          q: debouncedQuery || undefined,
          source: source || undefined,
          sort,
          days: 30,
          filter,
        });
        if (!mountedRef.current) return null;
        const data = result.data ?? [];
        const nextPagination = result.pagination ?? null;
        setItems(data);
        setPagination(nextPagination);
        // 记录出现过的信源，供下拉框在无 sources 接口时使用
        if (data.length > 0) {
          setSeenSources((prev) => {
            const next: Record<string, string> = { ...prev };
            for (const item of data) {
              if (item.source?.slug) next[item.source.slug] = item.source.name;
            }
            return next;
          });
        }
        return {
          total: nextPagination?.total ?? data.length,
          firstId: data[0]?.id ?? null,
        };
      } catch (loadError) {
        if (!mountedRef.current) return null;
        // 刷新失败时保留当前列表，只弹错误提示，避免内容被整页错误态替换
        if (!options?.keepContentOnError) {
          setItems([]);
          setPagination(null);
          setError(errorMessage(loadError));
        }
        if (options?.throwOnError) throw loadError;
        return null;
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    [debouncedQuery, page, sort, source, filter]
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** 重读当前列表：对比首条与总数，给出「已更新 / 已是最新」。 */
  const refreshAction = useCallback(async (): Promise<RefreshFeedback> => {
    const beforeFirst = items[0]?.id ?? null;
    const beforeTotal = pagination?.total ?? 0;
    const result = await load({ keepContentOnError: true, throwOnError: true });
    if (!result) return { message: '已是最新', tone: 'success' };
    if (result.firstId !== beforeFirst || result.total !== beforeTotal) {
      return { message: `已更新 · 共 ${result.total} 条`, tone: 'success' };
    }
    return { message: '已是最新', tone: 'success' };
  }, [items, pagination, load]);

  const {
    running: refreshing,
    feedback: refreshFeedback,
    refresh: handleRefresh,
  } = useRefreshAction({ action: refreshAction, onToast });

  // 判定进度：首次部署时列表为空，用待判定条数解释"内容正在生成"，并自动轮询。
  const [pendingCount, setPendingCount] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const loadPending = () => {
      newsApi
        .stats()
        .then((result) => {
          if (!cancelled) setPendingCount(result.data?.pending ?? 0);
        })
        .catch(() => {
          /* 统计接口不可用时静默降级 */
        });
    };
    loadPending();
    const timer = setInterval(loadPending, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (pendingCount <= 0) return;
    const timer = setInterval(() => void load(), 15_000);
    return () => clearInterval(timer);
  }, [pendingCount, load]);

  const sourceOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of serverSources) {
      if (item.slug) map.set(item.slug, item.name || item.slug);
    }
    for (const [slug, name] of Object.entries(seenSources)) {
      if (!map.has(slug)) map.set(slug, name);
    }
    return Array.from(map.entries()).map(([slug, name]) => ({ slug, name }));
  }, [serverSources, seenSources]);

  const activeFilters = Boolean(debouncedQuery || source);
  const resetFilters = () => {
    setQuery('');
    setDebouncedQuery('');
    setSource('');
    setSort('latest');
    setPage(1);
  };

  const total = pagination?.total ?? 0;

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="All / 全部动态"
        title="全部 AI 动态"
        description="AI 判定后的全部资讯流（含未入选精选的条目）。支持标题/摘要搜索、信源过滤与分数排序。"
        actions={
          <div className="toolbar">
            <button
              type="button"
              onClick={() => setSourcePanelOpen(true)}
              className="btn btn-outline"
            >
              <Rss className="h-4 w-4 text-[#1d4ed8]" />
              信源
            </button>
            <RefreshActionButton
              running={refreshing}
              onClick={() => void handleRefresh()}
              label="刷新"
              runningLabel="刷新中…"
              disabled={loading && !refreshing}
            />
            <RefreshStatus feedback={refreshFeedback} />
          </div>
        }
      />

      {/* 筛选条 */}
      <div className="panel flex flex-wrap items-center gap-2 p-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#a4b1bd]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索标题 / 摘要（中文或英文）"
            className="h-9 w-full rounded-lg border border-[#dfe6ec] bg-[#fbfcfe] pl-9 pr-9 text-[12.5px] text-[#0b1726] outline-none transition-colors placeholder:text-[#a4b1bd] focus:border-[#1d4ed8] focus:bg-white"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="清空搜索"
              className="icon-btn-ghost absolute right-1.5 top-1/2 -translate-y-1/2"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#8a99a8]">
          <SlidersHorizontal className="h-3.5 w-3.5" />
          信源
        </label>
        <select
          value={source}
          onChange={(event) => setSource(event.target.value)}
          className={SELECT_CLASS}
          aria-label="按信源过滤"
        >
          <option value="">全部信源</option>
          {sourceOptions.map((option) => (
            <option key={option.slug} value={option.slug}>
              {option.name}
            </option>
          ))}
        </select>

        <div className="seg-group">
          {SORT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setSort(option.value)}
              className={cn('seg', sort === option.value && 'is-active')}
            >
              {option.label}
            </button>
          ))}
        </div>

        {activeFilters && (
          <button
            type="button"
            onClick={resetFilters}
            className="btn btn-ghost btn-xs"
          >
            <X className="h-3 w-3" />
            清除筛选
          </button>
        )}

        <span className="ml-auto text-[11px] tabular-nums text-[#8a99a8]">
          {loading ? '加载中…' : `共 ${total} 条`}
        </span>
      </div>

      {/* 分类筛选位：全部 / 一手 / 模型 / 产品 / 行业 / 论文 / 教程 / 观点 */}
      <CategoryTabs value={filter} onChange={setFilter} />

      {/* 列表 */}
      {loading && items.length === 0 ? (
        <LoadingBlock rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={<List className="h-5 w-5" />}
          title={activeFilters ? '没有找到匹配的动态' : '暂无动态'}
          description={
            activeFilters
              ? '换个关键词，或清除信源 / 搜索条件再试。'
              : filter !== 'all'
                ? '该分类下暂无内容，试试「全部」。'
                : pendingCount > 0
                  ? `AI 正在判定中：还有 ${pendingCount} 条待处理，页面会自动刷新（约 15 秒）。`
                  : '信源首次抓取与 AI 判定完成后，这里会出现内容。'
          }
          action={
            activeFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="btn btn-outline btn-sm"
              >
                清除筛选
              </button>
            ) : undefined
          }
        />
      ) : (
        <>
          <div className={cn('space-y-3 transition-opacity', loading && 'opacity-60')}>
            {items.map((item) => (
              <NewsCard key={item.id} item={item} variant="all" />
            ))}
          </div>
          <Pager
            page={pagination?.page ?? page}
            totalPages={pagination?.totalPages ?? 1}
            total={pagination?.total}
            onChange={setPage}
          />
        </>
      )}

      <p className="text-center text-[10px] text-[#a4b1bd]">
        按发布时间倒序 · 分数为 AI 相关性评分 · 点击标题跳转原文（新标签页）
      </p>

      <SourcePanel
        open={sourcePanelOpen}
        onClose={() => setSourcePanelOpen(false)}
        onChanged={() => {
          void loadSources();
          void load();
        }}
      />
    </div>
  );
}
