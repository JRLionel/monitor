import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * 刷新交互状态机（精选 / 全部动态 / 热点榜 / 日报共用）：
 * idle → running → done（有变化 / 无变化）或 error，结果 4 秒后自动消失。
 */

export type ToastFn = (message: string, type: 'success' | 'error') => void;

export interface RefreshFeedback {
  message: string;
  tone: 'success' | 'error';
}

/** 最短加载时长：接口很快返回时，也让用户看得到旋转与文案变化。 */
export const REFRESH_MIN_SPIN_MS = 500;

/** 结果提示展示时长。 */
const REFRESH_STATUS_MS = 4000;

function sleep(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

/**
 * 统一刷新状态机。
 * `action` 返回本次刷新的结论文案；抛错或返回 error 都会触发错误 Toast。
 * `successToast` 控制成功时是否再弹全局 Toast（服务端抓取/日报刷新用，列表重读不用）。
 */
export function useRefreshAction({
  action,
  onToast,
  successToast = false,
  minSpinMs = REFRESH_MIN_SPIN_MS,
}: {
  action: () => Promise<RefreshFeedback>;
  onToast?: ToastFn;
  successToast?: boolean;
  minSpinMs?: number;
}) {
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<RefreshFeedback | null>(null);
  const runningRef = useRef(false);
  const mountedRef = useRef(true);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    const startedAt = Date.now();

    let result: RefreshFeedback;
    try {
      result = await action();
    } catch (error) {
      result = {
        message: error instanceof Error && error.message ? error.message : '刷新失败，请稍后重试',
        tone: 'error',
      };
    }

    const remaining = minSpinMs - (Date.now() - startedAt);
    if (remaining > 0) await sleep(remaining);
    runningRef.current = false;
    if (!mountedRef.current) return;

    setRunning(false);
    setFeedback(result);
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setFeedback(null);
    }, REFRESH_STATUS_MS);

    if (result.tone === 'error') onToast?.(result.message, 'error');
    else if (successToast) onToast?.(result.message, 'success');
  }, [action, minSpinMs, onToast, successToast]);

  return { running, feedback, refresh };
}
