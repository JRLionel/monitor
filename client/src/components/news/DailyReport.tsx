import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  CalendarDays,
  Clock,
  FileText,
  Loader2,
  Newspaper,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  reportsApi,
  type CheckSchedule,
  type DailyReport as DailyReportData,
  type DailyReportSectionItem,
  type DailyReportSections,
  type DailyReportSummary,
} from '../../services/api';
import { cn } from '../../lib/utils';
import { relativeTime } from '../../utils/relativeTime';
import { formatScheduleLabel } from '../../utils/schedule';
import {
  Chip,
  EmptyState,
  LoadingBlock,
  PageHeader,
  RefreshActionButton,
} from './common';
import { useRefreshAction, type RefreshFeedback, type ToastFn } from './refresh';
import { dayKeyOf, formatReportDate, todayKey } from './format';
import ScheduleModal from '../ScheduleModal';

const ARCHIVE_LIMIT = 12;
const POLL_TIMES = 5;
const POLL_INTERVAL_MS = 3000;

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请求失败，请稍后重试';
}

function statusMeta(report: DailyReportData | null): { label: string; tone: 'accent' | 'signal' | 'muted' } {
  switch (report?.status) {
    case 'success':
      return { label: '已出刊', tone: 'accent' };
    case 'generating':
    case 'running':
      return { label: '生成中', tone: 'muted' };
    case 'skipped':
      return { label: '本期无精选', tone: 'muted' };
    case 'failed':
      return { label: '生成失败', tone: 'signal' };
    default:
      return { label: report?.status || '未知', tone: 'muted' };
  }
}

function generatedLabel(generatedBy: string | null | undefined): string {
  if (generatedBy === 'ai') return 'AI 生成';
  if (generatedBy === 'template' || generatedBy === 'fallback') return '模板生成';
  return generatedBy || '未知来源';
}

const VERIFICATION_META: Record<
  string,
  { label: string; tone: 'success' | 'warning' | 'muted'; hint: string }
> = {
  verified: {
    label: '已核验',
    tone: 'success',
    hint: '原文抓取成功：标题相似度、发布日期与关键数字核验通过',
  },
  partial: {
    label: '部分核验',
    tone: 'warning',
    hint: '已抓取原文，但日期缺失/不一致，或关键数字未完全命中',
  },
  unverified: {
    label: '未核验',
    tone: 'muted',
    hint: '原文抓取失败或超时，仅保留条目并标注',
  },
};

/** 日报条目的原文核验状态徽标；verification 为 null / 未知值时不显示。 */
function VerificationBadge({ value }: { value: string | null | undefined }) {
  if (!value) return null;
  const meta = VERIFICATION_META[value];
  if (!meta) return null;
  return (
    <Chip tone={meta.tone} title={meta.hint}>
      {meta.label}
    </Chip>
  );
}

/** 报纸版式里的栏目标题：英文小标 + 中文。 */
function SectionLabel({ en, zh }: { en: string; zh: string }) {
  return (
    <div className="flex items-baseline gap-2 border-b border-[#dfe6ec] pb-2">
      <span className="font-mono-tech text-[10px] tracking-[0.16em] text-[#a4b1bd]">{en}</span>
      <span className="font-display text-[13px] font-semibold tracking-wide text-[#0b1726]">{zh}</span>
    </div>
  );
}

function MetaLine({ item }: { item: DailyReportSectionItem }) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[#edf1f5] pt-2.5 text-[10.5px] text-[#8a99a8]">
      <span className="font-medium text-[#5f7183]">{item.sourceName}</span>
      {item.publishedAt && <span>{relativeTime(item.publishedAt)}</span>}
      <VerificationBadge value={item.verification} />
      {item.url && (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 font-medium text-[#1d4ed8] transition-colors hover:underline"
        >
          原文
          <ArrowUpRight className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}

/** 头条：大标题 + what/why 双栏 + 来源/时间/原文。 */
function LeadStory({ item }: { item: DailyReportSectionItem }) {
  return (
    <section className="panel p-5 sm:p-7">
      <div className="flex items-center gap-2">
        <Chip tone="signal">头条</Chip>
        <span className="font-mono-tech text-[10px] tracking-[0.18em] text-[#a4b1bd]">LEAD STORY</span>
        {item.verification && (
          <span className="ml-auto">
            <VerificationBadge value={item.verification} />
          </span>
        )}
      </div>
      <h2 className="font-display mt-3 text-[24px] leading-[1.32] tracking-[-0.01em] text-[#0b1726] sm:text-[30px]">
        {item.url ? (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="transition-colors hover:text-[#1d4ed8]"
          >
            {item.title}
          </a>
        ) : (
          item.title
        )}
      </h2>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 sm:gap-6">
        <div>
          <p className="tech-label">What / 发生了什么</p>
          <p className="mt-1.5 text-[13.5px] leading-[1.85] text-[#24384d]">{item.what}</p>
        </div>
        <div>
          <p className="tech-label">Why / 为什么重要</p>
          <p className="mt-1.5 text-[13.5px] leading-[1.85] text-[#5f7183]">{item.why}</p>
        </div>
      </div>
      <MetaLine item={item} />
    </section>
  );
}

function ReportItemCard({ item, index }: { item: DailyReportSectionItem; index: number }) {
  return (
    <article className="panel panel-hover p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="index-num mt-0.5 shrink-0 text-[20px] leading-none text-[#c0cbd6]">
          {String(index).padStart(2, '0')}
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[16px] leading-[1.5] text-[#0b1726] sm:text-[17px]">
            {item.url ? (
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="transition-colors hover:text-[#1d4ed8]"
              >
                {item.title}
              </a>
            ) : (
              item.title
            )}
          </h3>
          <div className="mt-2 space-y-1.5">
            <p className="text-[12.5px] leading-[1.75] text-[#42576b]">{item.what}</p>
            <p className="text-[12.5px] leading-[1.75] text-[#8a99a8]">{item.why}</p>
          </div>
          <MetaLine item={item} />
        </div>
      </div>
    </article>
  );
}

/** 报纸报头：站名小标 + 大标题 + 日期 / 生成方式徽标。 */
function Masthead({ report, sections }: { report: DailyReportData; sections: DailyReportSections | null }) {
  const status = statusMeta(report);
  return (
    <header className="panel overflow-hidden">
      <div className="border-b border-[#0b1726]/10 px-5 pb-4 pt-3.5 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
          <span className="tech-label">HotPulse · Signal Lab</span>
          <span className="tech-label hidden sm:inline">AI DAILY BRIEF</span>
          <span className="tech-label">第 {report.date?.replace(/-/g, '.') || '—'} 期</span>
        </div>
        <div className="mt-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            <h1 className="font-display text-[38px] leading-none tracking-[-0.03em] text-[#0b1726] sm:text-[50px]">
              AI 日报
            </h1>
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[#5f7183]">
              <CalendarDays className="h-3.5 w-3.5 text-[#1d4ed8]" />
              <span>{formatReportDate(report.date)}</span>
              <span className="text-[#c9d5df]">·</span>
              <span className="truncate">{report.title || '今日 AI 资讯精选'}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
            <Chip tone={status.tone}>{status.label}</Chip>
            <Chip tone="accent" title={report.model ? `模型：${report.model}` : undefined}>
              {generatedLabel(report.generatedBy)}
            </Chip>
            {report.model && <Chip tone="muted">{report.model}</Chip>}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 divide-x divide-[#edf1f5] bg-[#f7f9fb]/70">
        <div className="px-4 py-3">
          <p className="tech-label">收录条目</p>
          <p className="font-display mt-1 text-[20px] leading-none tabular-nums text-[#0b1726]">
            {report.itemCount}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="tech-label">覆盖来源</p>
          <p className="font-display mt-1 text-[20px] leading-none tabular-nums text-[#0b1726]">
            {sections?.stats?.sources ?? '—'}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="tech-label">生成时间</p>
          <p className="mt-1 truncate text-[12px] text-[#42576b]">
            {report.finishedAt || report.createdAt ? relativeTime(report.finishedAt || report.createdAt) : '—'}
          </p>
        </div>
      </div>
    </header>
  );
}

/** 往期归档侧栏：前 12 期，点击加载详情。 */
function ArchivePanel({
  archives,
  currentId,
  loadingId,
  onOpen,
}: {
  archives: DailyReportSummary[];
  currentId: string | null;
  loadingId: string | null;
  onOpen: (id: string) => void;
}) {
  return (
    <aside className="panel h-fit p-4 xl:sticky xl:top-20">
      <div className="flex items-center justify-between gap-2">
        <span className="tech-label">Archive / 往期</span>
        <span className="text-[10px] text-[#a4b1bd]">{archives.length} 期</span>
      </div>
      {archives.length === 0 ? (
        <p className="mt-3 rounded-lg bg-[#f7f9fb] px-3 py-2.5 text-[11px] leading-relaxed text-[#a4b1bd]">
          还没有往期日报。生成第一期后会在这里累积。
        </p>
      ) : (
        <div className="mt-2.5 space-y-0.5">
          {archives.map((archive) => {
            const active = archive.id === currentId;
            const isGenerating = archive.status === 'generating' || archive.status === 'running';
            return (
              <button
                key={archive.id}
                type="button"
                onClick={() => onOpen(archive.id)}
                title={archive.title ?? archive.date}
                className={cn('list-btn group', active && 'is-active')}
              >
                <span
                  className={cn(
                    'font-mono-tech text-[10px] tabular-nums tracking-[0.04em]',
                    active ? 'text-white/50' : 'text-[#a4b1bd]'
                  )}
                >
                  {archive.date?.slice(5) ?? '——'}
                </span>
                <span className="min-w-0 flex-1 truncate text-[12px]">{archive.title || archive.date}</span>
                {loadingId === archive.id ? (
                  <Loader2 className={cn('h-3 w-3 animate-spin', active ? 'text-white/70' : 'text-[#1d4ed8]')} />
                ) : (
                  <span
                    className={cn(
                      'h-1.5 w-1.5 shrink-0 rounded-full',
                      isGenerating
                        ? 'bg-[#d97706]'
                        : archive.status === 'success'
                          ? active
                            ? 'bg-emerald-300'
                            : 'bg-[#0f9f8f]'
                          : 'bg-[#c9d5df]'
                    )}
                    title={isGenerating ? '生成中' : archive.status === 'success' ? '已出刊' : '非成功状态'}
                  />
                )}
              </button>
            );
          })}
        </div>
      )}
      <p className="mt-3 border-t border-[#edf1f5] pt-2.5 text-[10px] leading-relaxed text-[#a4b1bd]">
        每天 09:00 自动出刊；未配置 AI Key 时使用模板生成。
      </p>
    </aside>
  );
}

/**
 * AI 日报：报纸版式（报头 / 概览 / 头条 / 条目 / 关注线索）+ 往期归档 + 立即生成（轮询 5 次）。
 * 邮件通知：可手动发送当前展示的这一期，或按定时设置发送当天日报。
 */
export default function DailyReport({ onToast }: { onToast?: ToastFn }) {
  const [report, setReport] = useState<DailyReportData | null>(null);
  const [archives, setArchives] = useState<DailyReportSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoadingId, setDetailLoadingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateStatus, setGenerateStatus] = useState<string | null>(null);
  const [emailSchedule, setEmailSchedule] = useState<CheckSchedule | null>(null);
  const [showEmailSchedule, setShowEmailSchedule] = useState(false);
  const [sending, setSending] = useState(false);
  const mountedRef = useRef(true);
  /** 本次生成的目标日期（北京日期），轮询时只接受这一天的日报，避免把旧一期覆盖上来。 */
  const targetDateRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 日报邮件定时设置（默认每天 09:00）
  useEffect(() => {
    reportsApi
      .getEmailSchedule()
      .then(schedule => {
        if (mountedRef.current) setEmailSchedule(schedule);
      })
      .catch(() => {
        /* 定时设置加载失败不阻塞日报阅读 */
      });
  }, []);

  const refreshArchives = useCallback(async () => {
    try {
      const result = await reportsApi.list({ page: 1, limit: ARCHIVE_LIMIT });
      if (mountedRef.current) setArchives(result.data ?? []);
    } catch {
      /* 归档加载失败不阻塞主内容 */
    }
  }, []);

  const loadLatest = useCallback(async (): Promise<DailyReportData | null> => {
    const result = await reportsApi.latest();
    return result.data ?? null;
  }, []);

  const loadInitial = useCallback(
    async (options?: { keepContentOnError?: boolean; throwOnError?: boolean }) => {
      setLoading(true);
      setError(null);
      try {
        const [latestResult, listResult] = await Promise.allSettled([
          reportsApi.latest(),
          reportsApi.list({ page: 1, limit: ARCHIVE_LIMIT }),
        ]);
        if (!mountedRef.current) return null;
        let latest: DailyReportData | null = null;
        if (latestResult.status === 'fulfilled') {
          latest = latestResult.value.data ?? null;
          setReport(latest);
        } else {
          throw latestResult.reason;
        }
        setArchives(listResult.status === 'fulfilled' ? listResult.value.data ?? [] : []);
        return latest;
      } catch (loadError) {
        // 手动刷新失败时保留当前日报，只用 Toast 报错
        if (mountedRef.current && !options?.keepContentOnError) {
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
    void loadInitial();
  }, [loadInitial]);

  /** 轮询生成结果：最多 POLL_TIMES 次，命中目标日期且成功时返回该期。 */
  const pollForReport = useCallback(async (): Promise<DailyReportData | null> => {
    for (let attempt = 1; attempt <= POLL_TIMES; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS));
      if (!mountedRef.current) return null;
      setGenerateStatus(`正在生成日报…（${attempt}/${POLL_TIMES}）`);
      try {
        const latest = await loadLatest();
        if (!mountedRef.current) return null;
        // /reports/latest 只返回最近一期 success，可能是旧一期，不能覆盖正在看的目标日期
        const targetDate = targetDateRef.current;
        if (!latest || (targetDate && latest.date !== targetDate)) continue;
        setReport(latest);
        if (latest.status === 'success') return latest;
      } catch {
        /* 单次轮询失败继续 */
      }
    }
    return null;
  }, [loadLatest]);

  /** 重读日报与归档；当天已出刊时按最新精选手动重建整份。 */
  const refreshAction = useCallback(async (): Promise<RefreshFeedback> => {
    const beforeId = report?.id ?? null;
    const latest = await loadInitial({ throwOnError: true, keepContentOnError: true });
    const today = todayKey();

    // 当天已出刊：刷新语义升级为「按最新精选重新生成」，把出刊后新增的条目补进来
    if (latest && latest.date === today && latest.status === 'success') {
      setGenerating(true);
      setGenerateStatus('当天日报已出刊，正在按最新精选重新生成…');
      try {
        targetDateRef.current = today;
        const result = await reportsApi.generate({ date: today, force: true });
        if (result?.id) {
          try {
            const detail = await reportsApi.detail(result.id);
            if (mountedRef.current) setReport(detail.data);
          } catch {
            /* 详情稍后由轮询补齐 */
          }
        }
        const regenerated = await pollForReport();
        void refreshArchives();
        if (regenerated) {
          setGenerateStatus(null);
          return { message: `已按最新精选重新生成 · ${today}`, tone: 'success' };
        }
        setGenerateStatus('日报仍在生成中，稍后刷新查看');
        return { message: '已提交重新生成，稍后刷新查看', tone: 'success' };
      } catch (error) {
        if (mountedRef.current) setGenerateStatus(null);
        throw error;
      } finally {
        if (mountedRef.current) setGenerating(false);
      }
    }

    if (latest && latest.id !== beforeId) {
      return { message: `日报已刷新 · ${latest.date}`, tone: 'success' };
    }
    return { message: '日报已刷新', tone: 'success' };
  }, [loadInitial, pollForReport, refreshArchives, report?.id]);

  const { running: refreshing, refresh: handleRefresh } = useRefreshAction({
    action: refreshAction,
    onToast,
    successToast: true,
  });

  const openArchive = useCallback(async (id: string) => {
    if (id === report?.id) return;
    setDetailLoadingId(id);
    setError(null);
    try {
      const result = await reportsApi.detail(id);
      if (mountedRef.current) setReport(result.data);
    } catch (loadError) {
      if (mountedRef.current) setError(errorMessage(loadError));
    } finally {
      if (mountedRef.current) setDetailLoadingId(null);
    }
  }, [report?.id]);

  const handleGenerate = useCallback(async () => {
    if (generating) return;
    setGenerating(true);
    setGenerateStatus('已提交生成任务…');
    setError(null);
    try {
      targetDateRef.current = dayKeyOf(new Date().toISOString());
      const result = await reportsApi.generate();
      if (result?.id) {
        // 生成接口返回日报 id（可能已是 success，也可能刚创建 running）：先展示它
        try {
          const detail = await reportsApi.detail(result.id);
          if (mountedRef.current) {
            setReport(detail.data);
            if (detail.data?.date) targetDateRef.current = detail.data.date;
          }
        } catch {
          /* 详情稍后由轮询补齐 */
        }
      }
      const ready = await pollForReport();
      void refreshArchives();
      if (!mountedRef.current) return;
      if (ready) {
        setGenerateStatus(null);
      } else {
        setGenerateStatus('日报仍在生成中，稍后刷新查看');
      }
    } catch (generateError) {
      if (mountedRef.current) {
        setGenerateStatus(null);
        setError(errorMessage(generateError));
      }
    } finally {
      if (mountedRef.current) setGenerating(false);
    }
  }, [generating, pollForReport, refreshArchives]);

  /** 手动发送：发送界面当前展示的这一期日报。 */
  const handleSendEmail = useCallback(async () => {
    if (sending) return;
    if (!report) {
      onToast?.('当前没有可发送的日报', 'error');
      return;
    }
    if (report.status !== 'success') {
      onToast?.('当前日报尚未成功生成，无法发送', 'error');
      return;
    }

    setSending(true);
    try {
      const result = await reportsApi.resend(report.id);
      if (result.ok) {
        onToast?.(`已发送 ${report.date} 日报邮件`, 'success');
      } else {
        onToast?.(result.reason || '邮件发送失败', 'error');
      }
    } catch (sendError) {
      onToast?.(errorMessage(sendError), 'error');
    } finally {
      if (mountedRef.current) setSending(false);
    }
  }, [onToast, report, sending]);

  const openEmailSchedule = useCallback(async () => {
    try {
      const schedule = await reportsApi.getEmailSchedule();
      if (!mountedRef.current) return;
      setEmailSchedule(schedule);
      setShowEmailSchedule(true);
    } catch (scheduleError) {
      onToast?.(errorMessage(scheduleError), 'error');
    }
  }, [onToast]);

  const sections = report?.sections ?? null;
  const lead = sections?.lead ?? null;
  const items = sections?.items ?? [];
  const watchlist = sections?.watchlist ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        kicker="Daily / AI 日报"
        title="日报中心"
        description="每日 09:00 出刊：AI 汇总当日精选资讯，给出头条、要点与关注线索。"
        actions={
          <div className="toolbar">
            <button
              type="button"
              onClick={() => void handleGenerate()}
              disabled={generating}
              className={cn('btn', generating ? 'btn-soft cursor-wait' : 'btn-primary')}
            >
              {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
              {generating ? '生成中…' : '立即生成'}
            </button>
            <button
              type="button"
              onClick={() => void handleSendEmail()}
              disabled={sending || !report || report.status !== 'success'}
              title="手动发送界面当前展示的这一期日报"
              className="btn btn-outline"
            >
              {sending ? <Loader2 className="h-4 w-4 animate-spin text-[#1d4ed8]" /> : <Send className="h-4 w-4 text-[#1d4ed8]" />}
              {sending ? '发送中…' : '立即发送'}
            </button>
            <span className="toolbar-divider hidden sm:block" />
            <button
              type="button"
              onClick={() => void openEmailSchedule()}
              title="设置日报邮件定时发送"
              className="btn btn-outline"
            >
              <Clock className="h-4 w-4 text-[#1d4ed8]" />
              {formatScheduleLabel(emailSchedule, '邮件定时')}
            </button>
            <RefreshActionButton
              running={refreshing || loading}
              onClick={() => void handleRefresh()}
              iconOnly
              label="刷新"
              runningLabel="刷新中…"
              title="刷新；当天已出刊时按最新精选重新生成"
              disabled={generating}
            />
          </div>
        }
      />

      {generateStatus && (
        <div className="panel-soft flex items-center gap-2 px-4 py-2.5 text-[12px] text-[#1d4ed8]">
          {generating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {!generating && <Sparkles className="h-3.5 w-3.5" />}
          {generateStatus}
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#f6d3c9] bg-[#fff5f2] px-4 py-2.5 text-[12px] text-[#c2410c]">
          <span className="min-w-0 flex-1 break-words">{error}</span>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="btn btn-danger btn-xs shrink-0"
          >
            重试
          </button>
        </div>
      )}

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_272px]">
        <div className="min-w-0 space-y-4">
          {loading && !report ? (
            <LoadingBlock rows={4} />
          ) : !report ? (
            <EmptyState
              icon={<Newspaper className="h-5 w-5" />}
              title="今天还没有日报"
              description="点击「立即生成」，AI 会汇总当天精选资讯出刊（未配置模型时使用模板生成）。"
              action={
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={generating}
                  className="btn btn-primary btn-sm"
                >
                  {generating ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                  立即生成
                </button>
              }
            />
          ) : (
            <div
              className={cn(
                'space-y-4 transition-opacity',
                detailLoadingId && 'pointer-events-none opacity-60'
              )}
            >
              <Masthead report={report} sections={sections} />

              {report.status !== 'success' && (
                <div className="flex items-start gap-2 rounded-xl border border-[#f6e3c4] bg-[#fffbf2] px-4 py-2.5 text-[12px] leading-relaxed text-[#a16207]">
                  <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span className="min-w-0 flex-1">
                    {report.status === 'generating' || report.status === 'running'
                      ? '本期日报正在生成中，内容可能不完整，请稍后刷新。'
                      : report.status === 'skipped'
                        ? '当日没有新的精选条目，本期未生成正文。'
                        : report.error
                          ? `本期生成失败：${report.error}`
                          : `本期状态为「${report.status}」，内容可能不完整。`}
                  </span>
                </div>
              )}

              {report.overview && (
                <section className="panel p-5 sm:p-6">
                  <SectionLabel en="OVERVIEW" zh="今日概览" />
                  <p className="font-display mt-2.5 text-[15.5px] leading-[1.9] text-[#24384d] sm:text-[16.5px]">
                    {report.overview}
                  </p>
                </section>
              )}

              {lead ? (
                <LeadStory item={lead} />
              ) : sections ? (
                <div className="panel px-5 py-6 text-center text-[12px] text-[#a4b1bd]">
                  本期没有可用的头条内容。
                </div>
              ) : null}

              {items.length > 0 && (
                <section className="space-y-3">
                  <div className="px-1">
                    <SectionLabel en="HIGHLIGHTS" zh="今日要点" />
                  </div>
                  {items.map((item, index) => (
                    <ReportItemCard key={`${item.url}-${index}`} item={item} index={index + 2} />
                  ))}
                </section>
              )}

              {watchlist.length > 0 && (
                <section className="panel p-5 sm:p-6">
                  <SectionLabel en="WATCHLIST" zh="关注线索" />
                  <ul className="mt-3 space-y-2">
                    {watchlist.map((entry, index) => (
                      <li key={`${entry}-${index}`} className="flex items-start gap-2.5">
                        <span className="font-mono-tech mt-0.5 shrink-0 text-[10px] tabular-nums tracking-[0.08em] text-[#c0cbd6]">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        <span className="text-[12.5px] leading-[1.75] text-[#42576b]">{entry}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>

        <ArchivePanel
          archives={archives}
          currentId={report?.id ?? null}
          loadingId={detailLoadingId}
          onOpen={(id) => void openArchive(id)}
        />
      </div>

      {showEmailSchedule && emailSchedule && (
        <ScheduleModal
          title="日报邮件定时"
          targetLabel="当天 AI 日报"
          actionLabel="发送"
          schedule={emailSchedule}
          onClose={() => setShowEmailSchedule(false)}
          onSave={async data => {
            const saved = await reportsApi.saveEmailSchedule(data);
            setEmailSchedule(saved);
            onToast?.('日报邮件定时设置已保存', 'success');
          }}
          onError={message => onToast?.(message, 'error')}
        />
      )}
    </div>
  );
}
