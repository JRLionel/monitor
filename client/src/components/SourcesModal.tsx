import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { Database, Globe, Newspaper, Rss, X } from 'lucide-react';
import type { RadarSource, Stats } from '../services/api';
import { cn } from '../lib/utils';
import { relativeTime } from '../utils/relativeTime';

function getSourceIcon(source: RadarSource) {
  if (source.type === 'wechat') return <Rss className="h-4 w-4" />;
  if (source.kind === 'rss') return <Newspaper className="h-4 w-4" />;
  return <Globe className="h-4 w-4" />;
}

function getAccent(source: RadarSource): string {
  return source.type === 'wechat'
    ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700'
    : 'bg-sky-500/10 border-sky-500/20 text-sky-700';
}

function StatusBadge({ enabled, error }: { enabled: boolean; error: string | null }) {
  if (!enabled) {
    return (
      <span className="rounded-md border border-[#d7e0e8] bg-[#eef2f6] px-2 py-0.5 text-[10px] text-[#5c6f82]">
        已停用
      </span>
    );
  }
  if (error) {
    return (
      <span
        className="rounded-md border border-red-500/20 bg-red-500/10 px-2 py-0.5 text-[10px] text-red-600"
        title={error}
      >
        异常
      </span>
    );
  }
  return (
    <span className="rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700">
      正常
    </span>
  );
}

function SourceRow({ source, index }: { source: RadarSource; index: number }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.03 }}
      className="group rounded-2xl border border-[#e3e9ef] bg-white p-4 transition-all hover:border-[#d7e0e8] hover:bg-[#f6f8fa]"
    >
      <div className="flex items-start gap-3.5">
        <div
          className={cn(
            'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border',
            getAccent(source)
          )}
        >
          {getSourceIcon(source)}
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="truncate text-sm font-medium text-[#0b1726]">{source.name}</h4>
            <span className="rounded-md border border-[#d7e0e8] bg-[#eef2f6] px-2 py-0.5 text-[10px] text-[#5c6f82]">
              {source.type === 'wechat' ? '公众号' : '动态'}
            </span>
            <StatusBadge enabled={source.enabled} error={source.error} />
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-[#6f8194]">
            今日候选 {source.candidateCount} 条 · 命中热点 {source.hotspotCount} 条
          </p>
          <p className="mt-1 text-[11px] text-slate-600">
            {source.lastRunAt ? `最近运行 ${relativeTime(source.lastRunAt)}` : '尚未运行'}
          </p>
        </div>
      </div>
    </motion.div>
  );
}

interface SourcesModalProps {
  stats: Stats | null;
  onClose: () => void;
}

export default function SourcesModal({ stats, onClose }: SourcesModalProps) {
  const sources = stats?.sources ?? [];
  const newsSources = sources.filter(source => source.type === 'news');
  const wechatSources = sources.filter(source => source.type === 'wechat');
  const enabledNews = newsSources.filter(source => source.enabled).length;
  const enabledWechat = wechatSources.filter(source => source.enabled).length;

  useEffect(() => {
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
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#dfe6ec] bg-white"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#edf1f5] px-6 py-5">
          <div>
            <p className="tech-label">Sources / 数据来源</p>
            <h3 className="font-display mt-1.5 text-[22px] leading-none tracking-tight text-[#0b1726]">
              今日信息来源
            </h3>
            <p className="mt-2 text-xs text-[#8a99a8]">
              今日候选来自 {enabledNews} 个动态信源 / {enabledWechat} 个公众号
            </p>
          </div>
          <button
            onClick={onClose}
            className="icon-btn-ghost"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {newsSources.length > 0 && (
            <section className="space-y-2.5">
              <p className="tech-label">动态信源</p>
              {newsSources.map((source, index) => (
                <SourceRow key={source.key} source={source} index={index} />
              ))}
            </section>
          )}

          {wechatSources.length > 0 && (
            <section className="space-y-2.5">
              <p className="tech-label">公众号订阅</p>
              {wechatSources.map((source, index) => (
                <SourceRow key={source.key} source={source} index={index} />
              ))}
            </section>
          )}

          {sources.length === 0 && (
            <div className="py-12 text-center text-sm text-[#6f8194]">
              暂无信息来源，请先在「全部动态」或「公众号订阅」中添加信源。
            </div>
          )}
        </div>

        <div className="border-t border-[#edf1f5] px-6 py-4">
          <p className="flex items-center gap-1.5 text-[11px] leading-relaxed text-[#8a99a8]">
            <Database className="h-3 w-3" />
            候选来自今日已更新的动态与公众号内容，经关键词匹配与 AI 分析后进入信息流。
          </p>
        </div>
      </motion.div>
    </div>
  );
}
