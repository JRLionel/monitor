import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, Check, Loader2, Plus, RefreshCw, Rss, Trash2, X } from 'lucide-react';
import { newsApi, type NewsTier, type SourceDTO } from '../../services/api';
import { cn } from '../../lib/utils';
import { formatDateTime, relativeTime } from '../../utils/relativeTime';
import { Chip, EmptyState, ErrorState, LoadingBlock } from './common';
import { tierLabel } from './format';
import { isSourceUnhealthy, networkHint, sourceHealth } from './sourceHealth';

/**
 * 信源管理面板（/api/news/sources*，契约第 7 节）。
 * 只做前端展示与轻量操作：启停、单源立即抓取、新增 RSS、删除；网络失败统一降级为错误态 + toast。
 */

export type SourcePanelToast = (message: string, type: 'success' | 'error') => void;

interface SourcePanelProps {
  open: boolean;
  onClose: () => void;
  /** 页面级 toast；缺省时使用面板内置提示条。 */
  onToast?: SourcePanelToast;
  /** 列表发生变更（启停/新增/删除）后通知父级刷新健康摘要。 */
  onChanged?: () => void;
}

const INPUT_CLASS =
  'h-9 w-full rounded-lg border border-[#dfe6ec] bg-white px-2.5 text-[12px] text-[#0b1726] outline-none transition-colors placeholder:text-[#a4b1bd] hover:border-[#c9d5df] focus:border-[#1d4ed8]';

const TIER_TONE: Record<string, 'accent' | 'default' | 'muted'> = {
  T1: 'accent',
  T1_5: 'default',
  T2: 'muted',
  EXCLUDE_MP: 'muted',
};

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message ? error.message : '请求失败，请稍后重试';
}

function isValidFeedUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/** 新增 RSS 表单：名称 + feedUrl + 可选 tier，自带轻量校验与提交中状态。 */
function AddSourceForm({
  onCreated,
  onCancel,
  onToast,
}: {
  onCreated: (source: SourceDTO) => void;
  onCancel: () => void;
  onToast: SourcePanelToast;
}) {
  const [name, setName] = useState('');
  const [feedUrl, setFeedUrl] = useState('');
  const [tier, setTier] = useState<NewsTier>('T2');
  const [submitting, setSubmitting] = useState(false);
  const [fieldError, setFieldError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedName = name.trim();
    const trimmedUrl = feedUrl.trim();
    if (!trimmedName) {
      setFieldError('请填写信源名称');
      return;
    }
    if (!isValidFeedUrl(trimmedUrl)) {
      setFieldError('请填写合法的 RSS 地址（http/https）');
      return;
    }
    setFieldError(null);
    setSubmitting(true);
    try {
      const result = await newsApi.createSource({
        name: trimmedName,
        feedUrl: trimmedUrl,
        tier,
      });
      onCreated(result.data);
      setName('');
      setFeedUrl('');
      onToast(`已添加信源「${result.data?.name ?? trimmedName}」`, 'success');
    } catch (submitError) {
      onToast(errorMessage(submitError), 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      className="panel-soft space-y-2.5 p-3.5"
      aria-label="新增 RSS 信源"
    >
      <div className="flex items-center justify-between gap-2">
        <p className="tech-label inline-flex items-center gap-1.5">
          <Plus className="h-3 w-3" />
          New Feed / 新增 RSS
        </p>
        <button
          type="button"
          onClick={onCancel}
          className="btn btn-ghost btn-xs"
        >
          取消
        </button>
      </div>
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_86px]">
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="名称，如 OpenAI Blog"
          aria-label="信源名称"
          className={INPUT_CLASS}
        />
        <input
          value={feedUrl}
          onChange={(event) => setFeedUrl(event.target.value)}
          placeholder="https://example.com/feed.xml"
          aria-label="RSS 地址"
          inputMode="url"
          className={INPUT_CLASS}
        />
        <select
          value={tier}
          onChange={(event) => setTier(event.target.value as NewsTier)}
          aria-label="信源分级"
          className={INPUT_CLASS}
        >
          <option value="T1">T1</option>
          <option value="T1_5">T1.5</option>
          <option value="T2">T2</option>
        </select>
      </div>
      {fieldError && <p className="text-[11px] text-[#c2410c]">{fieldError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[10px] leading-relaxed text-[#a4b1bd]">
          地址需为 http(s) 的 RSS / Atom；slug 由后端按域名自动生成。
        </p>
        <button
          type="submit"
          disabled={submitting}
          className="btn btn-primary btn-xs shrink-0"
        >
          {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
          {submitting ? '添加中…' : '添加'}
        </button>
      </div>
    </form>
  );
}

export default function SourcePanel({ open, onClose, onToast, onChanged }: SourcePanelProps) {
  const [sources, setSources] = useState<SourceDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [checkedIds, setCheckedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const requestSeq = useRef(0);
  const noticeTimer = useRef<number | null>(null);
  const flashTimers = useRef<Map<string, number>>(new Map());

  const health = useMemo(() => sourceHealth(sources), [sources]);

  const showNotice = useCallback((message: string, type: 'success' | 'error') => {
    setNotice({ message, type });
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => {
      setNotice(null);
      noticeTimer.current = null;
    }, 2800);
  }, []);

  const emitToast = useCallback<SourcePanelToast>(
    (message, type) => {
      if (onToast) onToast(message, type);
      else showNotice(message, type);
    },
    [onToast, showNotice]
  );

  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    setError(null);
    try {
      const result = await newsApi.sources();
      if (seq !== requestSeq.current) return;
      setSources(Array.isArray(result.data) ? result.data : []);
    } catch (loadError) {
      if (seq !== requestSeq.current) return;
      setSources([]);
      setError(errorMessage(loadError));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  // 打开时拉取；关闭时让在途请求失效。
  useEffect(() => {
    if (!open) return;
    void load();
    return () => {
      requestSeq.current += 1;
    };
  }, [open, load]);

  // Esc 关闭 + 锁定背景滚动。
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  // 卸载时清理所有定时器。
  useEffect(() => {
    const timers = flashTimers.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
  }, []);

  const markChecked = useCallback((id: string) => {
    setCheckedIds((previous) => ({ ...previous, [id]: true }));
    const existing = flashTimers.current.get(id);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      flashTimers.current.delete(id);
      setCheckedIds((previous) => {
        const next = { ...previous };
        delete next[id];
        return next;
      });
    }, 1500);
    flashTimers.current.set(id, timer);
  }, []);

  const handleToggle = useCallback(
    async (source: SourceDTO) => {
      if (togglingId) return;
      setTogglingId(source.id);
      try {
        const result = await newsApi.updateSource(source.id, { enabled: !source.enabled });
        const updated = result.data;
        setSources((previous) =>
          previous.map((item) =>
            item.id === source.id
              ? updated ?? { ...item, enabled: !item.enabled }
              : item
          )
        );
        const enabled = updated?.enabled ?? !source.enabled;
        emitToast(enabled ? `已启用「${source.name}」` : `已停用「${source.name}」`, 'success');
        onChanged?.();
      } catch (toggleError) {
        emitToast(errorMessage(toggleError), 'error');
      } finally {
        setTogglingId(null);
      }
    },
    [emitToast, onChanged, togglingId]
  );

  const handleCheck = useCallback(
    async (source: SourceDTO) => {
      if (checkingId) return;
      setCheckingId(source.id);
      try {
        await newsApi.checkSource(source.id);
        markChecked(source.id);
        emitToast(`已触发「${source.name}」抓取`, 'success');
        onChanged?.();
      } catch (checkError) {
        emitToast(errorMessage(checkError), 'error');
      } finally {
        setCheckingId(null);
      }
    },
    [checkingId, emitToast, markChecked, onChanged]
  );

  const handleDelete = useCallback(
    async (source: SourceDTO) => {
      if (deletingId) return;
      setDeletingId(source.id);
      try {
        await newsApi.deleteSource(source.id);
        setSources((previous) => previous.filter((item) => item.id !== source.id));
        setConfirmDeleteId(null);
        emitToast(`已删除「${source.name}」`, 'success');
        onChanged?.();
      } catch (deleteError) {
        emitToast(errorMessage(deleteError), 'error');
      } finally {
        setDeletingId(null);
      }
    },
    [deletingId, emitToast, onChanged]
  );

  const handleCreated = useCallback(
    (source: SourceDTO) => {
      if (source) setSources((previous) => [source, ...previous]);
      onChanged?.();
    },
    [onChanged]
  );

  if (!open) return null;

  const showHealth = !loading && !error && sources.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0b1726]/45 p-4 backdrop-blur-sm"
      onMouseDown={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-panel-title"
        className="panel flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {/* 头部 */}
        <div className="flex items-start justify-between gap-4 border-b border-[#edf1f5] px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <p className="tech-label">Sources / 信源管理</p>
            <h2
              id="source-panel-title"
              className="font-display mt-1.5 text-[22px] leading-none tracking-tight text-[#0b1726]"
            >
              RSS 信源
            </h2>
            {showHealth ? (
              <p className="mt-2 flex flex-wrap items-center gap-x-1.5 text-[11.5px] text-[#8a99a8]">
                <span>
                  启用{' '}
                  <span className="font-medium tabular-nums text-[#0b1726]">{health.enabled}</span> 个
                </span>
                <span className="text-[#c9d5df]">/</span>
                <span>
                  异常{' '}
                  <span
                    className={cn(
                      'font-medium tabular-nums',
                      health.abnormal > 0 ? 'text-[#d14322]' : 'text-[#0f9f8f]'
                    )}
                  >
                    {health.abnormal}
                  </span>{' '}
                  个
                </span>
                <span className="text-[#c9d5df]">/</span>
                <span>共 {health.total} 个</span>
              </p>
            ) : (
              <p className="mt-2 text-[11.5px] text-[#8a99a8]">
                启停、手动抓取与新增信源，变更即时生效。
              </p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setFormOpen((previous) => !previous)}
              aria-expanded={formOpen}
              className="btn btn-outline btn-sm"
            >
              <Plus className="h-3.5 w-3.5 text-[#1d4ed8]" />
              {formOpen ? '收起' : '新增 RSS'}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="关闭信源管理"
              className="icon-btn-ghost"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 内置 toast（未传 onToast 时） */}
        {notice && (
          <div
            role="status"
            className={cn(
              'flex items-center gap-2 border-b px-5 py-2 text-[11.5px] sm:px-6',
              notice.type === 'success'
                ? 'border-[#bfe7dd] bg-[#ecfdf7] text-[#0f766e]'
                : 'border-[#f6d3c9] bg-[#fff5f2] text-[#c2410c]'
            )}
          >
            {notice.type === 'success' ? (
              <Check className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 truncate">{notice.message}</span>
          </div>
        )}

        {/* 主体 */}
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4 sm:px-6">
          {formOpen && (
            <AddSourceForm
              onCreated={handleCreated}
              onCancel={() => setFormOpen(false)}
              onToast={emitToast}
            />
          )}

          {loading ? (
            <LoadingBlock rows={4} />
          ) : error ? (
            <ErrorState message={error} onRetry={() => void load()} />
          ) : sources.length === 0 ? (
            <EmptyState
              icon={<Rss className="h-5 w-5" />}
              title="还没有信源"
              description="添加一个 RSS / Atom 地址作为抓取源；后端会按间隔自动抓取并做 AI 判定。"
              action={
                <button
                  type="button"
                  onClick={() => setFormOpen(true)}
                  className="btn btn-primary btn-sm"
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增 RSS
                </button>
              }
            />
          ) : (
            <div className="space-y-2">
              {sources.map((source) => {
                const unhealthy = isSourceUnhealthy(source);
                const hasFailure = source.failCount > 0 || Boolean(source.lastError);
                const toggling = togglingId === source.id;
                const checking = checkingId === source.id;
                const checked = Boolean(checkedIds[source.id]);
                const confirming = confirmDeleteId === source.id;
                const deleting = deletingId === source.id;
                return (
                  <div
                    key={source.id}
                    className="rounded-xl border border-[#e8edf2] bg-white p-3.5 transition-colors hover:border-[#d7e0e8]"
                  >
                    <div className="flex items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="max-w-[16rem] truncate text-[13px] font-medium text-[#0b1726]">
                            {source.name}
                          </span>
                          <Chip
                            tone={TIER_TONE[source.tier] ?? 'muted'}
                            title={`信源分级 ${tierLabel(source.tier)}`}
                          >
                            {tierLabel(source.tier)}
                          </Chip>
                          {!source.enabled && <Chip tone="muted">已停用</Chip>}
                          {hasFailure ? (
                            <Chip
                              tone="signal"
                              title={source.lastError || `连续失败 ${source.failCount} 次`}
                            >
                              抓取异常
                            </Chip>
                          ) : unhealthy ? (
                            <Chip tone="muted">未抓取</Chip>
                          ) : null}
                        </div>
                        <p className="mt-1 truncate font-mono-tech text-[10px] tracking-[0.06em] text-[#a4b1bd]">
                          {source.slug}
                          <span className="ml-2 tracking-normal text-[#c0cbd6]">{source.kind}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[10.5px] text-[#8a99a8]">
                          <span>间隔 {source.intervalMinutes} 分钟</span>
                          <span title={formatDateTime(source.lastOkAt) || '尚未成功抓取'}>
                            最近成功 {source.lastOkAt ? relativeTime(source.lastOkAt) : '—'}
                          </span>
                          <span
                            className={cn(hasFailure && 'font-medium text-[#c2410c]')}
                            title={
                              source.lastError ||
                              (hasFailure ? `连续失败 ${source.failCount} 次` : '暂无失败记录')
                            }
                          >
                            失败 {source.failCount} 次
                          </span>
                          <span
                            className="font-mono-tech text-[10px] tabular-nums"
                            title="该源已入库条目数 / 其中入选精选数"
                          >
                            {source.itemCount} 条 · {source.selectedCount} 入选
                          </span>
                        </div>
                        {source.lastError && (
                          <p
                            className="mt-1.5 truncate rounded-md bg-[#fff5f2] px-2 py-1 text-[10.5px] text-[#c2410c]"
                            title={[source.lastError, networkHint(source.lastError)].filter(Boolean).join('\n')}
                          >
                            最近错误：{source.lastError}
                            {networkHint(source.lastError) && (
                              <span className="ml-1.5 font-medium">（可能需要代理）</span>
                            )}
                          </p>
                        )}
                      </div>

                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                        {toggling && <Loader2 className="h-3 w-3 animate-spin text-[#1d4ed8]" />}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={source.enabled}
                          aria-label={source.enabled ? `停用 ${source.name}` : `启用 ${source.name}`}
                          title={source.enabled ? '点击停用' : '点击启用'}
                          disabled={toggling}
                          onClick={() => void handleToggle(source)}
                          className={cn('toggle-switch', source.enabled && 'is-on')}
                        />
                        <button
                          type="button"
                          onClick={() => void handleCheck(source)}
                          disabled={checking}
                          title="忽略抓取间隔，立即触发该信源抓取"
                          className="btn btn-outline btn-xs"
                        >
                          {checking ? (
                            <Loader2 className="h-3 w-3 animate-spin" />
                          ) : checked ? (
                            <Check className="h-3 w-3 text-[#0f9f8f]" />
                          ) : (
                            <RefreshCw className="h-3 w-3" />
                          )}
                          {checked ? '已触发' : '立即抓取'}
                        </button>
                        {confirming ? (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => void handleDelete(source)}
                              disabled={deleting}
                              className="btn btn-danger btn-xs"
                            >
                              {deleting ? '删除中…' : '确认删除'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={deleting}
                              className="btn btn-ghost btn-xs"
                            >
                              取消
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(source.id)}
                            aria-label={`删除 ${source.name}`}
                            title="删除信源（会级联删除其条目）"
                            className="icon-btn icon-btn-sm is-danger"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 底部 */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf1f5] px-5 py-3 sm:px-6">
          <p className="text-[10px] leading-relaxed text-[#a4b1bd]">
            抓取由后端调度器按间隔执行；「立即抓取」会忽略到期时间异步触发。
          </p>
          <button
            type="button"
            onClick={onClose}
            className="btn btn-outline btn-xs"
          >
            关闭
          </button>
        </div>
      </div>
    </div>
  );
}
