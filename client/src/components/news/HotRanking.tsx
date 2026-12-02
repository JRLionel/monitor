import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Flame, Info } from 'lucide-react';
import { newsApi, type HotEvent, type NewsItem } from '../../services/api';
import { cn } from '../../lib/utils';
import { relativeTime } from '../../utils/relativeTime';
import {
  Chip,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  RefreshActionButton,
  RefreshStatus,
} from './common';
import { useRefreshAction, type RefreshFeedback, type ToastFn } from './refresh';
import NewsCard from './NewsCard';

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请求失败，请稍后重试';
}

function primaryUrl(event: HotEvent): string | null {
  const first = event.items?.[0];
  return first?.url || null;
}

function eventTitle(event: HotEvent): string {
  return (event.title && event.title.trim()) || event.items?.[0]?.titleZh || event.items?.[0]?.title || '未命名事件';
}

/** 热度条：相对本榜最高热度归一化。 */
function HeatBar({ heat, maxHeat, className }: { heat: number; maxHeat: number; className?: string }) {
  const ratio = maxHeat > 0 ? Math.min(1, Math.max(0, heat / maxHeat)) : 0;
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-[#eef2f6]', className)}>
      <div
        className="h-full rounded-full bg-gradient-to-r from-[#1d4ed8] to-[#ff5a36]"
        style={{ width: `${Math.max(ratio * 100, 4)}%` }}
      />
    </div>
  );
}

function HeatValue({ heat }: { heat: number }) {
  return (
    <span className="font-mono-tech text-[15px] font-semibold tabular-nums text-[#0b1726]">
      {Math.round(heat).toLocaleString('zh-CN')}
    </span>
  );
}

/** NO.1 大卡：标题 + 摘要 + 来源数 + 热度条 + 前 5 条成员链接。 */
function LeadCard({ event }: { event: HotEvent }) {
  const url = primaryUrl(event);
  const title = eventTitle(event);
  const members = event.items?.slice(0, 5) ?? [];

  return (
    <article className="panel overflow-hidden">
      <div className="border-b border-[#edf1f5] bg-[#fbfcfe] px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono-tech text-[12px] font-bold tracking-[0.18em] text-[#ff5a36]">NO.01</span>
          <Chip tone="accent">{event.sourceCount} 个独立来源</Chip>
          <Chip tone="muted">{event.itemCount} 条报道</Chip>
          <span className="ml-auto text-[10px] text-[#a4b1bd]">最近 {relativeTime(event.lastSeenAt)}</span>
        </div>
      </div>

      <div className="p-5 sm:p-6">
        <h2 className="font-display text-[24px] leading-[1.32] tracking-[-0.01em] text-[#0b1726] sm:text-[29px]">
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[#1d4ed8]"
              title="打开首发报道（新标签页）"
            >
              {title}
            </a>
          ) : (
            title
          )}
        </h2>

        {event.digest && (
          <p className="mt-3 text-[14px] leading-[1.85] text-[#5f7183]">{event.digest}</p>
        )}

        <div className="mt-5 flex items-center gap-3">
          <HeatBar heat={event.heat} maxHeat={event.heat} className="max-w-md" />
          <HeatValue heat={event.heat} />
          <span className="tech-label shrink-0">HEAT</span>
        </div>

        {members.length > 0 && (
          <div className="mt-5 border-t border-[#edf1f5] pt-4">
            <p className="tech-label">相关报道 / Coverage</p>
            <ul className="mt-2 space-y-1.5">
              {members.map((member) => {
                const memberTitle = member.titleZh || member.title;
                return (
                  <li key={member.id}>
                    <a
                      href={member.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-start gap-2 rounded-lg px-1.5 py-1 transition-colors hover:bg-[#f7f9fb]"
                    >
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-[#c9d5df] group-hover:bg-[#1d4ed8]" />
                      <span className="min-w-0 flex-1 truncate text-[13px] leading-relaxed text-[#33475b] group-hover:text-[#0b1726]">
                        {memberTitle}
                      </span>
                      <span className="shrink-0 text-[10px] text-[#a4b1bd]">
                        {member.sourceName}
                        {member.publishedAt ? ` · ${relativeTime(member.publishedAt)}` : ''}
                      </span>
                    </a>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </article>
  );
}

/** NO.2-3 次卡。 */
function RunnerUpCard({ event, rank }: { event: HotEvent; rank: number }) {
  const url = primaryUrl(event);
  const title = eventTitle(event);
  return (
    <article className="panel panel-hover flex flex-col p-4 sm:p-5">
      <div className="flex items-center gap-2">
        <span className="font-mono-tech text-[11px] font-bold tracking-[0.16em] text-[#1d4ed8]">
          NO.{String(rank).padStart(2, '0')}
        </span>
        <Chip tone="muted">{event.sourceCount} 源</Chip>
        <span className="ml-auto text-[10px] text-[#a4b1bd]">{event.itemCount} 条</span>
      </div>
      <h3 className="font-display mt-2.5 text-[17px] leading-[1.42] text-[#0b1726]">
        {url ? (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[#1d4ed8]"
          >
            {title}
          </a>
        ) : (
          title
        )}
      </h3>
      {event.digest && (
        <p className="mt-2 line-clamp-2 text-[12.5px] leading-[1.7] text-[#5f7183]">{event.digest}</p>
      )}
      <div className="mt-auto flex items-center gap-2.5 pt-4">
        <HeatBar heat={event.heat} maxHeat={Math.max(event.heat, 1)} className="flex-1" />
        <HeatValue heat={event.heat} />
      </div>
    </article>
  );
}

/** NO.4-10 紧凑表格行。 */
function RankRow({ event, rank, maxHeat }: { event: HotEvent; rank: number; maxHeat: number }) {
  const url = primaryUrl(event);
  const title = eventTitle(event);
  return (
    <div className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[#f7f9fb] sm:grid-cols-[44px_minmax(0,1fr)_56px_150px_72px]">
      <span className="font-mono-tech text-[11px] tabular-nums tracking-[0.08em] text-[#8a99a8]">
        {String(rank).padStart(2, '0')}
      </span>
      <a
        href={url ?? undefined}
        target={url ? '_blank' : undefined}
        rel={url ? 'noopener noreferrer' : undefined}
        className={cn(
          'min-w-0 truncate text-[13px] leading-relaxed',
          url ? 'text-[#33475b] transition-colors hover:text-[#1d4ed8]' : 'text-[#33475b]'
        )}
        title={title}
      >
        {title}
      </a>
      <span className="hidden text-right text-[11px] tabular-nums text-[#8a99a8] sm:block">
        {event.sourceCount} 源
      </span>
      <span className="hidden items-center gap-2 sm:flex">
        <HeatBar heat={event.heat} maxHeat={maxHeat} className="flex-1" />
        <HeatValue heat={event.heat} />
      </span>
      <span className="text-right text-[11px] tabular-nums text-[#8a99a8] sm:hidden">
        {Math.round(event.heat).toLocaleString('zh-CN')}
      </span>
      <span className="hidden items-center justify-end gap-1 text-[10px] text-[#a4b1bd] sm:inline-flex">
        {event.itemCount} 条
        {url && <ArrowUpRight className="h-3 w-3" />}
      </span>
    </div>
  );
}

/**
 * 热点榜：NO.1 大卡 → NO.2-3 两列 → NO.4-10 紧凑行，底部给出热度算法说明。
 */
export default function HotRanking({ onToast }: { onToast?: ToastFn }) {
  const [events, setEvents] = useState<HotEvent[]>([]);
  const [fallbackItems, setFallbackItems] = useState<NewsItem[]>([]);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    async (options?: { keepContentOnError?: boolean; throwOnError?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const result = await newsApi.hot(10);
        if (!mountedRef.current) return null;
        const nextEvents = result.data ?? [];
        const nextUpdatedAt = result.updatedAt ?? null;
        setEvents(nextEvents);
        setFallbackItems(result.fallback ?? []);
        setUpdatedAt(nextUpdatedAt);
        return {
          topId: nextEvents[0]?.id ?? result.fallback?.[0]?.id ?? null,
          updatedAt: nextUpdatedAt,
        };
      } catch (loadError) {
        if (!mountedRef.current) return null;
        // 刷新失败时保留当前榜单，只弹错误提示
        if (!options?.keepContentOnError) {
          setEvents([]);
          setFallbackItems([]);
          setError(errorMessage(loadError));
        }
        if (options?.throwOnError) throw loadError;
        return null;
      } finally {
        if (mountedRef.current) setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void load();
  }, [load]);

  /** 重读榜单：对比榜首与更新时间，给出「已更新 / 已是最新」。 */
  const refreshAction = useCallback(async (): Promise<RefreshFeedback> => {
    const beforeTop = events[0]?.id ?? fallbackItems[0]?.id ?? null;
    const beforeUpdatedAt = updatedAt;
    const result = await load({ keepContentOnError: true, throwOnError: true });
    if (!result) return { message: '已是最新', tone: 'success' };
    if (result.topId !== beforeTop || result.updatedAt !== beforeUpdatedAt) {
      return { message: '榜单已更新', tone: 'success' };
    }
    return { message: '已是最新 · 5 分钟自动重算', tone: 'success' };
  }, [events, fallbackItems, updatedAt, load]);

  const {
    running: refreshing,
    feedback: refreshFeedback,
    refresh: handleRefresh,
  } = useRefreshAction({ action: refreshAction, onToast });

  const [lead, ...rest] = events;
  const maxHeat = Math.max(events[0]?.heat ?? 0, 1);
  const runnersUp = rest.slice(0, 2);
  const tableRows = rest.slice(2, 9);

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Hot / AI 热点榜"
        title="AI 热点榜"
        description="同一事件在多个信源被报道时聚合为一个事件；热度按独立来源数与条目数加权、24 小时半衰计算。"
        actions={
          <>
            <RefreshActionButton
              running={refreshing}
              onClick={() => void handleRefresh()}
              label="刷新"
              runningLabel="刷新中…"
              disabled={loading && !refreshing}
            />
            <RefreshStatus feedback={refreshFeedback} />
          </>
        }
      />

      {loading && events.length === 0 ? (
        <LoadingBlock rows={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load()} />
      ) : events.length === 0 && fallbackItems.length > 0 ? (
        <section className="space-y-3">
          <div className="panel-soft flex items-start gap-3 px-4 py-3 text-[12px] leading-relaxed text-[#6f8194]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1d4ed8]" />
            <span>
              近 7 天暂未形成「两个以上信源报道同一件事」的事件，先按单条评分展示热门资讯；
              事件聚类会随抓取与 AI 判定持续更新。
            </span>
          </div>
          <div className="space-y-3">
            {fallbackItems.map(item => (
              <NewsCard key={item.id} item={item} variant="all" />
            ))}
          </div>
        </section>
      ) : events.length === 0 ? (
        <EmptyState
          icon={<Flame className="h-5 w-5" />}
          title="最近 7 天还没有形成跨源事件"
          description="当同一事件被两个及以上信源报道时才会进入热点榜。等信源抓取与 AI 判定积累一段时间后再来查看。"
        />
      ) : (
        <>
          {lead && <LeadCard event={lead} />}

          {runnersUp.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2">
              {runnersUp.map((event, index) => (
                <RunnerUpCard key={event.id} event={event} rank={index + 2} />
              ))}
            </div>
          )}

          {tableRows.length > 0 && (
            <section className="panel overflow-hidden">
              <div className="hidden grid-cols-[44px_minmax(0,1fr)_56px_150px_72px] gap-3 border-b border-[#edf1f5] bg-[#fbfcfe] px-4 py-2 sm:grid">
                <span className="tech-label">Rank</span>
                <span className="tech-label">事件</span>
                <span className="tech-label text-right">来源</span>
                <span className="tech-label">热度</span>
                <span className="tech-label text-right">报道</span>
              </div>
              <div className="divide-y divide-[#f0f4f7]">
                {tableRows.map((event, index) => (
                  <RankRow key={event.id} event={event} rank={index + 4} maxHeat={maxHeat} />
                ))}
              </div>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#dfe6ec] pt-4 text-[10px] leading-relaxed text-[#a4b1bd]">
            <span className="inline-flex items-center gap-1 font-medium text-[#8a99a8]">
              <Info className="h-3 w-3" />
              热度 = 独立来源数 + 条目数加权，24 小时半衰；同一事件只算一次
            </span>
            <span className="ml-auto">
              {updatedAt ? `更新于 ${relativeTime(updatedAt)}` : '每 5 分钟自动重算'}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
