import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Check, Gauge, Loader2, Newspaper, Save } from 'lucide-react';
import { newsApi, type NewsAnalyzeConfig } from '../../services/api';
import { cn } from '../../lib/utils';
import { Chip, ErrorState, LoadingBlock } from '../news/common';

/**
 * 信息服务：AI 判定配额。
 * 后端读取优先级为「数据库 > 环境变量 > 默认值」，保存后下一轮判定即采用新值，无需重启。
 * 校验范围与后端 services/news/analyzeConfig.ts 保持一致。
 */

const PER_RUN_MIN = 1;
const PER_RUN_MAX = 200;
const DAILY_LIMIT_MIN = 1;
const DAILY_LIMIT_MAX = 100000;

const inputClass =
  'w-full px-4 py-2.5 rounded-xl bg-[#f7f9fb] border border-[#dfe6ec] text-sm text-[#0b1726] placeholder-[#9aa8b5] focus:outline-none focus:border-blue-500/50 focus:ring-2 focus:ring-blue-500/20 transition-all';

interface NewsServiceConfigProps {
  onToast?: (message: string, type: 'success' | 'error') => void;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

function parsePositiveInt(raw: string): number | null {
  if (!/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw);
  return Number.isInteger(value) && value > 0 ? value : null;
}

export default function NewsServiceConfig({ onToast }: NewsServiceConfigProps) {
  const [saved, setSaved] = useState<NewsAnalyzeConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [perRunInput, setPerRunInput] = useState('');
  const [dailyLimitInput, setDailyLimitInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const { data } = await newsApi.analyzeConfig();
      setSaved(data);
      setPerRunInput(String(data.perRun));
      setDailyLimitInput(String(data.dailyLimit));
      setInputError(null);
    } catch (error) {
      setLoadError(errorMessage(error, '无法读取信息服务配置'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async () => {
    if (isSaving) return;
    setActionError(null);
    setInputError(null);

    const perRun = parsePositiveInt(perRunInput);
    if (perRun === null || perRun < PER_RUN_MIN || perRun > PER_RUN_MAX) {
      setInputError(`每批判定条数需为 ${PER_RUN_MIN}–${PER_RUN_MAX} 的整数`);
      return;
    }

    const dailyLimit = parsePositiveInt(dailyLimitInput);
    if (dailyLimit === null || dailyLimit < DAILY_LIMIT_MIN || dailyLimit > DAILY_LIMIT_MAX) {
      setInputError(`每日判定上限需为 ${DAILY_LIMIT_MIN}–${DAILY_LIMIT_MAX} 的整数`);
      return;
    }

    setIsSaving(true);
    try {
      const { data } = await newsApi.saveAnalyzeConfig({ perRun, dailyLimit });
      setSaved(data);
      setPerRunInput(String(data.perRun));
      setDailyLimitInput(String(data.dailyLimit));
      onToast?.('信息服务配置已保存，下一轮判定立即生效', 'success');
    } catch (error) {
      const message = errorMessage(error, '保存失败，请稍后重试');
      setActionError(message);
      onToast?.(message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  if (isLoading) {
    return <LoadingBlock rows={2} />;
  }

  if (loadError || !saved) {
    return (
      <ErrorState
        message={loadError ?? '无法读取信息服务配置'}
        onRetry={() => void loadConfig()}
      />
    );
  }

  const isDirty =
    perRunInput.trim() !== String(saved.perRun) ||
    dailyLimitInput.trim() !== String(saved.dailyLimit);

  return (
    <div className="space-y-4">
      {/* 状态行 */}
      <div className="panel px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Chip tone="success">
            <Check className="h-3 w-3" />
            当前生效
          </Chip>
          <span className="text-[11px] text-[#5f7183]">
            每批判定 {saved.perRun} 条 · 每日上限 {saved.dailyLimit} 条
          </span>
          <span className="text-[11px] text-[#8a99a8]">
            保存后下一轮判定（1 分钟内）即采用新配额，无需重启后端
          </span>
        </div>
      </div>

      <div className="panel space-y-8 p-6 md:p-8">
        {/* 每批判定条数 */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Newspaper className="h-4 w-4 text-[#5f7183]" />
              <h3 className="text-sm font-medium text-[#0b1726]">每批判定条数</h3>
              <span className="font-mono-tech text-[10px] tracking-[0.08em] text-[#a4b1bd]">
                NEWS_ANALYZE_PER_RUN
              </span>
            </div>
            <span className="text-[11px] text-[#8a99a8]">
              默认 120，范围 {PER_RUN_MIN}–{PER_RUN_MAX}
            </span>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[#8a99a8]">
            后台每分钟检查一次待判定积压，每次最多送这么多条给 AI 判定。调小可降低单轮消耗，调大可更快消化积压。
          </p>
          <input
            type="number"
            min={PER_RUN_MIN}
            max={PER_RUN_MAX}
            step={1}
            value={perRunInput}
            onChange={event => {
              setPerRunInput(event.target.value);
              if (inputError) setInputError(null);
            }}
            className={cn(inputClass, 'mt-2.5 max-w-xs font-mono-tech text-[13px]')}
          />
        </section>

        {/* 每日判定上限 */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Gauge className="h-4 w-4 text-[#5f7183]" />
              <h3 className="text-sm font-medium text-[#0b1726]">每日判定上限</h3>
              <span className="font-mono-tech text-[10px] tracking-[0.08em] text-[#a4b1bd]">
                NEWS_ANALYZE_DAILY_LIMIT
              </span>
            </div>
            <span className="text-[11px] text-[#8a99a8]">
              默认 300，范围 {DAILY_LIMIT_MIN}–{DAILY_LIMIT_MAX}
            </span>
          </div>
          <p className="mt-1.5 text-[12px] leading-relaxed text-[#8a99a8]">
            按北京时间统计当天累计判定条数，达到上限后暂停判定并保留积压，次日自动继续。用于防止首次导入历史存量时产生过多模型费用。
          </p>
          <input
            type="number"
            min={DAILY_LIMIT_MIN}
            max={DAILY_LIMIT_MAX}
            step={1}
            value={dailyLimitInput}
            onChange={event => {
              setDailyLimitInput(event.target.value);
              if (inputError) setInputError(null);
            }}
            className={cn(inputClass, 'mt-2.5 max-w-xs font-mono-tech text-[13px]')}
          />
        </section>

        {inputError && (
          <p className="inline-flex items-start gap-1.5 text-[11px] leading-relaxed text-[#d14322]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{inputError}</span>
          </p>
        )}

        {/* 操作区 */}
        <div className="border-t border-[#edf1f5] pt-5">
          {actionError && (
            <p className="mb-3 inline-flex items-start gap-1.5 text-[11px] leading-relaxed text-[#d14322]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{actionError}</span>
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving || !isDirty}
              className="btn btn-accent"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {isSaving ? '保存中…' : '保存配置'}
            </button>
            {isDirty && (
              <span className="inline-flex items-center gap-1.5 text-[11px] text-[#b45309]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#f59e0b]" />
                有未保存的修改
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
