import type { SourceDTO } from '../../services/api';

/**
 * 信源健康判定（信源管理面板与精选页摘要共用）。
 * 异常定义（契约第 7 节）：有失败记录 / 存在最近错误 / 从未成功抓取。
 */
export function isSourceUnhealthy(
  source: Pick<SourceDTO, 'failCount' | 'lastError' | 'lastOkAt'>
): boolean {
  return source.failCount > 0 || Boolean(source.lastError) || !source.lastOkAt;
}

export function sourceHealth(sources: SourceDTO[]): {
  total: number;
  enabled: number;
  abnormal: number;
} {
  let enabled = 0;
  let abnormal = 0;
  for (const source of sources) {
    if (!source.enabled) continue; // 已停用的源（如被替换的旧源）不计入异常
    enabled += 1;
    if (isSourceUnhealthy(source)) abnormal += 1;
  }
  return { total: sources.length, enabled, abnormal };
}

/** 网络类错误的识别：海外信源在当前网络下通常需要代理。 */
const NETWORK_ERROR_RE =
  /超时|timeout|timed out|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|网络请求失败/i;

/**
 * 若最近错误是网络不可达/超时，返回给读者看的提示；否则 null。
 * 提示文案刻意指向「代理」，因为这是本项目最常见的失败原因。
 */
export function networkHint(lastError: string | null | undefined): string | null {
  if (!lastError) return null;
  return NETWORK_ERROR_RE.test(lastError)
    ? '网络不可达：海外信源通常需要代理（在 server/.env 配置 HTTPS_PROXY 后重启）'
    : null;
}
