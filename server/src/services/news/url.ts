// URL 归一化与条目身份：同一篇文章在不同信源 / 不同追踪参数下得到同一个 identityKey。

import { createHash } from 'node:crypto';

/**
 * 追踪参数：不影响文章内容，只用于渠道统计。键名不区分大小写。
 * 与 AIHOT 的名单保持一致，另补 dclid/msclkid 等常见广告参数。
 */
const TRACKING_PARAMS =
  /^(?:utm_[a-z]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|igshid|spm|scm|from|from_source|ref|ref_src|ref_url|referrer|source|share_source|share_token|share_medium|share_from|scene|chksm|sessionid|srcid|clicktime|enterid|mkt_tok|_hsenc|_hsmi|mc_cid|mc_eid)$/i;

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * URL 的规范形态，用于判重：
 * - 主机小写、去 `www.`、http 统一成 https、去掉 80/443 默认端口
 * - 去掉 fragment、追踪参数，其余查询参数按键排序
 * - 去掉路径尾部斜杠（根路径也统一成无斜杠形式）
 *
 * 非法 URL（空、非 http/https、无法解析）返回 null。
 */
export function normalizeUrl(input: string): string | null {
  const value = String(input ?? '').trim();
  if (!value) return null;

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.hash = '';
  url.protocol = 'https:';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  if (url.port === '80' || url.port === '443') url.port = '';

  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.replace(/\/+$/, '');
  }

  let normalized = url.toString();
  if (normalized.endsWith('/')) normalized = normalized.slice(0, -1);
  return normalized;
}

/** 条目身份键：`url:<sha256(归一化 URL) 前 32 位>`；非法链接返回 null。 */
export function identityKeyForUrl(input: string): string | null {
  const normalized = normalizeUrl(input);
  if (!normalized) return null;
  return `url:${sha256Hex(normalized).slice(0, 32)}`;
}

/** 没有链接时用 RSS guid / Atom id 派生身份键：`guid:<sha256(guid)>`。 */
export function identityKeyForGuid(guid: string): string | null {
  const value = String(guid ?? '').trim();
  if (!value) return null;
  return `guid:${sha256Hex(value)}`;
}

/** 两个链接是否同源（协议 + 主机 + 端口，忽略 www 与追踪参数）。web_list 过滤站内链接时用。 */
export function sameOrigin(a: string, b: string): boolean {
  const left = normalizeUrl(a);
  const right = normalizeUrl(b);
  if (!left || !right) return false;
  try {
    const leftUrl = new URL(left);
    const rightUrl = new URL(right);
    return leftUrl.protocol === rightUrl.protocol && leftUrl.host === rightUrl.host;
  } catch {
    return false;
  }
}
