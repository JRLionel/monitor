import type { ReactNode } from 'react';
import { AlertTriangle, Check, ChevronLeft, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { cn } from '../../lib/utils';
import type { RefreshFeedback } from './refresh';

/**
 * AI 资讯四页共用的小件：页头、空/错/加载态、分页、徽标。
 * 样式全部复用 index.css 的 Signal Lab token（panel / panel-soft / tech-label / font-display）。
 */

/** 统一页头：kicker（英文 + 中文）+ 中文大标题 + 可选说明与右侧操作。 */
export function PageHeader({
  kicker,
  title,
  description,
  actions,
}: {
  kicker: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <p className="tech-label">{kicker}</p>
        <h1 className="font-display mt-2 text-[30px] leading-none tracking-tight text-[#0b1726] sm:text-[34px]">
          {title}
        </h1>
        {description && (
          <p className="mt-2.5 max-w-2xl text-[12px] leading-relaxed text-[#8a99a8]">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function LoadingBlock({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('space-y-3', className)} aria-busy="true" aria-label="加载中">
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="panel animate-pulse p-4 sm:p-5">
          <div className="flex items-center gap-2">
            <div className="h-3 w-20 rounded bg-[#e8edf2]" />
            <div className="h-3 w-10 rounded bg-[#f0f4f7]" />
            <div className="ml-auto h-3 w-8 rounded bg-[#f0f4f7]" />
          </div>
          <div className="mt-3 h-5 w-3/4 rounded bg-[#e8edf2]" />
          <div className="mt-2.5 h-3 w-full rounded bg-[#f0f4f7]" />
          <div className="mt-2 h-3 w-2/3 rounded bg-[#f0f4f7]" />
        </div>
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="panel flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="grid h-12 w-12 place-items-center rounded-2xl border border-[#dfe6ec] bg-[#f7f9fb] text-[#8a99a8]">
        {icon ?? <Loader2 className="h-5 w-5" />}
      </div>
      <p className="font-display mt-4 text-[17px] text-[#0b1726]">{title}</p>
      {description && <p className="mt-1.5 max-w-md text-[12px] leading-relaxed text-[#8a99a8]">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
  className,
}: {
  message: string;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div className={cn('panel flex flex-col items-center justify-center px-6 py-12 text-center', className)}>
      <div className="grid h-11 w-11 place-items-center rounded-2xl border border-[#f3d1c8] bg-[#fff5f2] text-[#ff5a36]">
        <AlertTriangle className="h-5 w-5" />
      </div>
      <p className="font-display mt-3.5 text-[16px] text-[#0b1726]">数据加载失败</p>
      <p className="mt-1.5 max-w-md break-words text-[12px] leading-relaxed text-[#8a99a8]">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="btn btn-outline btn-sm mt-4"
      >
        <RefreshCw className="h-3.5 w-3.5" />
        重试
      </button>
    </div>
  );
}

export function Pager({
  page,
  totalPages,
  total,
  onChange,
}: {
  page: number;
  totalPages: number;
  total?: number;
  onChange: (page: number) => void;
}) {
  if (!Number.isFinite(totalPages) || totalPages <= 1) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {typeof total === 'number' ? (
        <span className="tech-label">
          共 {total} 条 · {page} / {totalPages} 页
        </span>
      ) : (
        <span />
      )}
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page <= 1}
          className="btn btn-outline btn-sm"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          上一页
        </button>
        <span className="min-w-[64px] text-center font-mono-tech text-[11px] tracking-[0.08em] text-[#5f7183]">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page >= totalPages}
          className="btn btn-outline btn-sm"
        >
          下一页
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

/** 小徽标：来源、分数、状态共用。 */
export function Chip({
  children,
  tone = 'default',
  title,
  className,
}: {
  children: ReactNode;
  tone?: 'default' | 'accent' | 'signal' | 'muted' | 'success' | 'warning';
  title?: string;
  className?: string;
}) {
  const toneClass =
    tone === 'accent'
      ? 'border-[#c7d7fe] bg-[#e9efff] text-[#1d4ed8]'
      : tone === 'signal'
        ? 'border-[#f6d3c9] bg-[#fff2ed] text-[#d14322]'
        : tone === 'success'
          ? 'border-[#bfe7dd] bg-[#ecfdf7] text-[#0f766e]'
          : tone === 'warning'
            ? 'border-[#f3e0bd] bg-[#fffbeb] text-[#b45309]'
            : tone === 'muted'
              ? 'border-[#e8edf2] bg-[#f2f5f8] text-[#8a99a8]'
              : 'border-[#dfe6ec] bg-white text-[#42576b]';
  return (
    <span
      title={title}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium leading-[1.6]',
        toneClass,
        className
      )}
    >
      {children}
    </span>
  );
}

// ---------------------------------------------------------------------------
// 分类筛选（对齐 AIHOT：一个筛选位，同一时刻只能选一个）
//
// - 「一手」是信源属性（仅 T1 官方一手），不是内容分类；
// - 其余是 AI 结构化判定输出的展示分类（见 server/src/routes/news.ts 的 CATEGORY_FILTER_MAP）；
// - 「全部」不筛选，other 类只出现在「全部」里。
// ---------------------------------------------------------------------------

export const NEWS_FILTERS = [
  { key: 'all', label: '全部', hint: '不筛选' },
  { key: 'firstParty', label: '一手', hint: '仅官方一手信源（T1）' },
  { key: 'model', label: '模型', hint: '模型发布、版本、权重、能力或价格变化' },
  { key: 'product', label: '产品', hint: '产品、功能、工具、API、平台与工程组件的发布更新' },
  { key: 'industry', label: '行业', hint: '公司经营、融资并购、人事、合作、诉讼、政策与安全事故' },
  { key: 'paper', label: '论文', hint: '研究方法、实验、技术报告、新基准与研究数据集' },
  { key: 'tutorial', label: '教程', hint: '可照着使用的方法、提示词、工具用法与工程实践' },
  { key: 'opinion', label: '观点', hint: '作者的解释、判断、主张、预测与评论' },
] as const;

export type NewsFilterKey = (typeof NEWS_FILTERS)[number]['key'];

/** 刷新按钮：进行中自动旋转、改文案、禁用防重复点击。 */
export function RefreshActionButton({
  running,
  onClick,
  label = '刷新',
  runningLabel = '刷新中…',
  variant = 'outline',
  size = 'md',
  iconOnly = false,
  disabled = false,
  title,
}: {
  running: boolean;
  onClick: () => void;
  label?: string;
  runningLabel?: string;
  variant?: 'primary' | 'outline';
  size?: 'md' | 'sm';
  iconOnly?: boolean;
  disabled?: boolean;
  title?: string;
}) {
  const isDisabled = running || disabled;

  if (iconOnly) {
    return (
      <button
        type="button"
        onClick={onClick}
        disabled={isDisabled}
        aria-busy={running}
        title={title ?? label}
        aria-label={running ? runningLabel : title ?? label}
        className={cn('btn btn-outline btn-icon', size === 'sm' && 'btn-sm')}
      >
        <RefreshCw className={cn('h-4 w-4 text-[#1d4ed8]', running && 'animate-spin')} />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={isDisabled}
      aria-busy={running}
      className={cn(
        'btn min-w-[92px] justify-center whitespace-nowrap',
        variant === 'primary' ? 'btn-primary' : 'btn-outline',
        size === 'sm' && 'btn-sm'
      )}
    >
      <RefreshCw
        className={cn(
          'h-4 w-4',
          variant === 'outline' && 'text-[#1d4ed8]',
          running && 'animate-spin'
        )}
      />
      {running ? runningLabel : label}
    </button>
  );
}

/** 结果提示条：成功 / 失败共用，读屏可感知。 */
export function RefreshStatus({ feedback }: { feedback: RefreshFeedback | null }) {
  if (!feedback) return null;
  const isError = feedback.tone === 'error';
  return (
    <span
      role="status"
      aria-live="polite"
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] leading-none',
        isError
          ? 'border-[#f6d3c9] bg-[#fff5f2] text-[#c2410c]'
          : 'border-[#bfe7dd] bg-[#ecfdf7] text-[#0f766e]'
      )}
    >
      {isError ? <AlertTriangle className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
      <span className="whitespace-nowrap">{feedback.message}</span>
    </span>
  );
}

/** 分类标签栏：横向可滚动，移动端不换行（样式对齐参考稿的浅色胶囊轨道）。 */
export function CategoryTabs({
  value,
  onChange,
  className,
}: {
  value: NewsFilterKey;
  onChange: (next: NewsFilterKey) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label="按分类筛选"
      className={cn(
        'seg-group seg-pill overflow-x-auto',
        '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
        className
      )}
    >
      {NEWS_FILTERS.map((filter) => {
        const active = filter.key === value;
        return (
          <button
            key={filter.key}
            type="button"
            role="tab"
            aria-selected={active}
            title={filter.hint}
            onClick={() => onChange(filter.key)}
            className={cn('seg shrink-0', active && 'is-active')}
          >
            {filter.label}
          </button>
        );
      })}
    </div>
  );
}
