import { useState } from 'react';
import { ChevronDown, ExternalLink, Sparkles } from 'lucide-react';
import { cn } from '../../lib/utils';
import { formatDateTime, relativeTime } from '../../utils/relativeTime';
import type { NewsItem, NewsTier } from '../../services/api';
import { Chip } from './common';
import { tierLabel } from './format';

/** 精选门槛（与 server/src/services/news/types.ts 的 SELECTION_THRESHOLDS 保持一致）。 */
const TIER_THRESHOLD: Record<NewsTier, number> = {
  T1: 60,
  T1_5: 65,
  T2: 76,
  EXCLUDE_MP: 101,
};

const IMPORTANCE_META: Record<string, { label: string; dot: string }> = {
  urgent: { label: '紧急', dot: 'bg-[#dc2626]' },
  high: { label: '高', dot: 'bg-[#ff5a36]' },
  medium: { label: '中', dot: 'bg-[#d97706]' },
  low: { label: '低', dot: 'bg-[#0f9f8f]' },
};

const IMPORTANCE_FALLBACK = { label: '未评级', dot: 'bg-[#c9d5df]' };

/** 分数徽标：达到该信源门槛时高亮为电蓝，否则保持中性。 */
export function ScoreBadge({
  score,
  tier,
  className,
}: {
  score: number | null;
  tier?: NewsTier;
  className?: string;
}) {
  if (score === null || !Number.isFinite(score)) return null;
  const threshold = tier ? TIER_THRESHOLD[tier] : 60;
  const passed = score >= threshold;
  return (
    <span
      title={`AI 评分 ${score} · 该信源精选门槛 ${threshold >= 101 ? '不参与' : threshold}`}
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono-tech text-[10px] tabular-nums tracking-[0.04em]',
        passed
          ? 'border-[#c7d7fe] bg-[#e9efff] font-semibold text-[#1d4ed8]'
          : 'border-[#e8edf2] bg-[#f7f9fb] text-[#8a99a8]',
        className
      )}
    >
      {Math.round(score)}
      <span className={cn('text-[8px] tracking-[0.12em]', passed ? 'text-[#1d4ed8]/60' : 'text-[#b6c2cd]')}>
        SCORE
      </span>
    </span>
  );
}

function ImportanceDot({ importance }: { importance: string | null }) {
  const meta = (importance && IMPORTANCE_META[importance]) || IMPORTANCE_FALLBACK;
  return (
    <span
      title={`重要性：${meta.label}`}
      aria-label={`重要性：${meta.label}`}
      className={cn('mt-[7px] h-2 w-2 shrink-0 rounded-full ring-2 ring-white', meta.dot)}
    />
  );
}

export interface NewsCardProps {
  item: NewsItem;
  variant?: 'selected' | 'all';
}

/**
 * 共享资讯卡：来源 + 分类/分数 + 时间 / 中文标题 / 摘要 / AI 推荐理由折叠 / 标签 / 原文外链。
 * `selected` 用于精选时间线，`all` 用于全部动态（略紧凑）。
 */
export default function NewsCard({ item, variant = 'selected' }: NewsCardProps) {
  const [reasonOpen, setReasonOpen] = useState(false);
  const title = (item.titleZh && item.titleZh.trim()) || item.title;
  const summary = (item.summaryZh && item.summaryZh.trim()) || item.summary || '';
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const published = relativeTime(item.publishedAt);

  return (
    <article
      className={cn(
        'panel panel-hover relative p-4 sm:p-5',
        variant === 'selected' ? 'pl-4 sm:pl-5' : 'p-3.5 sm:p-4'
      )}
    >
      <div className="flex items-start gap-3">
        <ImportanceDot importance={item.importance} />

        <div className="min-w-0 flex-1">
          {/* 顶部元信息：来源徽标 + 分级 + 时间 + 分数 */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <Chip tone="default" title={`信源：${item.source.name}`}>
              <span className="max-w-[9rem] truncate">{item.source.name}</span>
            </Chip>
            {item.source.tier === 'T1' ? (
              <span
                className="rounded-[4px] bg-[#e8f1ff] px-1.5 py-0.5 font-mono-tech text-[9px] tracking-[0.14em] text-[#1d4ed8]"
                title="官方一手信源（T1）"
              >
                一手
              </span>
            ) : (
              <span
                className="font-mono-tech text-[9px] tracking-[0.14em] text-[#a4b1bd]"
                title={`信源分级 ${tierLabel(item.source.tier)}`}
              >
                {tierLabel(item.source.tier)}
              </span>
            )}
            <span className="text-[10px] text-[#c9d5df]">·</span>
            <span
              className="text-[11px] tabular-nums text-[#8a99a8]"
              title={formatDateTime(item.publishedAt) || '发布时间未知'}
            >
              {published || '时间未知'}
            </span>
            {item.isSelected && variant === 'all' && (
              <Chip tone="signal" title="AI 判定入选精选">
                精选
              </Chip>
            )}
            <ScoreBadge score={item.score} tier={item.source.tier} className="ml-auto" />
          </div>

          {/* 标题 */}
          <h3
            className={cn(
              'mt-2 font-display leading-[1.45] tracking-[-0.01em] text-[#0b1726]',
              variant === 'selected' ? 'text-[17px] sm:text-[18px]' : 'text-[16px] sm:text-[17px]'
            )}
          >
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="transition-colors hover:text-[#1d4ed8]"
              title="打开原文（新标签页）"
            >
              {title}
            </a>
          </h3>

          {/* 摘要 */}
          {summary && (
            <p className="mt-1.5 line-clamp-2 text-[13px] leading-[1.75] text-[#5f7183]">{summary}</p>
          )}

          {/* AI 推荐理由 */}
          {item.reason && (
            <div className="mt-2.5">
              <button
                type="button"
                onClick={() => setReasonOpen((open) => !open)}
                aria-expanded={reasonOpen}
                className="text-btn is-accent"
              >
                <Sparkles className="h-3 w-3" />
                AI 推荐理由
                <ChevronDown className={cn('h-3 w-3 transition-transform', reasonOpen && 'rotate-180')} />
              </button>
              {reasonOpen && (
                <p className="mt-1.5 rounded-lg border border-[#edf1f5] bg-[#f7f9fb] px-3 py-2 text-[12px] leading-[1.75] text-[#42576b]">
                  {item.reason}
                </p>
              )}
            </div>
          )}

          {/* 分类 / 标签 / 原文 */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            {item.category && <Chip tone="accent">{item.category}</Chip>}
            {tags.slice(0, 4).map((tag) => (
              <span
                key={tag}
                className="rounded-full border border-[#e8edf2] bg-[#f2f5f8] px-2 py-0.5 text-[10px] text-[#5f7183]"
              >
                #{tag}
              </span>
            ))}
            {tags.length > 4 && (
              <span className="text-[10px] text-[#a4b1bd]">+{tags.length - 4}</span>
            )}
            {item.event && item.event.sourceCount > 1 && (
              <Chip tone="muted" title={`同事件已有 ${item.event.sourceCount} 个来源`}>
                {item.event.sourceCount} 源同题
              </Chip>
            )}
            <a
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-[#1d4ed8] transition-colors hover:underline"
            >
              原文
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>
      </div>
    </article>
  );
}
