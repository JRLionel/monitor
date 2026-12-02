// X（推特）账号订阅配置：只存 API Key 与订阅账号列表，请求地址由后端固定。
// 设计要点：
// - Key 落库前不落日志，读取时一律掩码返回；
// - 账号名规范化（去 @、去空白、大小写不敏感去重）与格式校验是纯函数，方便单测；
// - 连接测试用已保存的 Key 请求第一个账号的公开信息，任何失败都返回可读消息，不抛异常。

import axios from 'axios';
import { prisma } from '../../db.js';
import { getSetting, maskKey, putSetting } from '../settings.js';

/** 请求地址固定，前端只读展示。 */
export const X_TWITTERAPI_BASE = 'https://api.twitterapi.io';
/** 订阅抓取使用的接口（last_tweets 是 twitterapi.io 的账号时间线接口）。 */
export const X_REQUEST_URL = `${X_TWITTERAPI_BASE}/twitter/user/last_tweets`;
/** 连接测试使用的轻量接口。 */
const X_INFO_URL = `${X_TWITTERAPI_BASE}/twitter/user/info`;

export const X_ACCOUNTS_LIMIT = 100;
export const X_ACCOUNT_PATTERN = /^[A-Za-z0-9_]{1,15}$/;

const KEY_X_API_KEY = 'x.apiKey';
const KEY_X_ACCOUNTS = 'x.accounts';
const KEY_X_UPDATED_AT = 'x.updatedAt';

export interface XConfigDTO {
  provider: 'twitterapi';
  hasKey: boolean;
  apiKeyMasked: string | null;
  accounts: string[];
  requestUrl: string;
  accountsLimit: number;
  updatedAt: string | null;
}

export class XConfigError extends Error {}

/** 账号名规范化：去 @、去首尾空白、去空项、大小写不敏感去重（保留首次出现的写法）。 */
export function normalizeAccounts(input: unknown): string[] {
  if (!Array.isArray(input)) {
    throw new XConfigError('accounts 必须是字符串数组');
  }
  const seen = new Set<string>();
  const accounts: string[] = [];
  for (const raw of input) {
    if (typeof raw !== 'string') throw new XConfigError('账号名必须是字符串');
    const handle = raw.trim().replace(/^@+/, '').trim();
    if (!handle) continue;
    if (!X_ACCOUNT_PATTERN.test(handle)) {
      throw new XConfigError(`账号名不合法：${raw}（只允许字母、数字、下划线，最长 15 位）`);
    }
    const lower = handle.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    accounts.push(handle);
  }
  if (accounts.length > X_ACCOUNTS_LIMIT) {
    throw new XConfigError(`最多订阅 ${X_ACCOUNTS_LIMIT} 个账号，当前 ${accounts.length} 个`);
  }
  return accounts;
}

/** Key 校验：返回 undefined 表示「不修改」，返回 null 表示「清除」，返回字符串表示新值。 */
export function normalizeApiKey(input: unknown): string | null | undefined {
  if (input === undefined) return undefined;
  if (typeof input !== 'string') throw new XConfigError('apiKey 必须是字符串');
  const value = input.trim();
  if (!value) return null;
  if (value.length < 8) throw new XConfigError('API Key 太短，请检查是否复制完整');
  if (value.length > 200) throw new XConfigError('API Key 过长，请检查');
  return value;
}

async function readAccounts(): Promise<string[]> {
  const raw = await getSetting(KEY_X_ACCOUNTS);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export async function getXConfig(): Promise<XConfigDTO> {
  const [apiKey, accounts, updatedAt] = await Promise.all([
    getSetting(KEY_X_API_KEY),
    readAccounts(),
    getSetting(KEY_X_UPDATED_AT),
  ]);
  const hasKey = Boolean(apiKey && apiKey.trim());
  return {
    provider: 'twitterapi',
    hasKey,
    apiKeyMasked: hasKey ? maskKey(String(apiKey)) : null,
    accounts,
    requestUrl: X_REQUEST_URL,
    accountsLimit: X_ACCOUNTS_LIMIT,
    updatedAt: updatedAt ?? null,
  };
}

export async function saveXConfig(input: {
  apiKey?: unknown;
  accounts?: unknown;
}): Promise<XConfigDTO> {
  const apiKey = normalizeApiKey(input.apiKey);
  const accounts = input.accounts === undefined ? null : normalizeAccounts(input.accounts);

  if (apiKey === undefined && accounts === null) {
    throw new XConfigError('没有需要保存的内容');
  }

  if (apiKey === null) {
    await prisma.setting.deleteMany({ where: { key: KEY_X_API_KEY } });
  } else if (typeof apiKey === 'string') {
    await putSetting(KEY_X_API_KEY, apiKey);
  }

  if (accounts !== null) {
    await putSetting(KEY_X_ACCOUNTS, JSON.stringify(accounts));
  }

  await putSetting(KEY_X_UPDATED_AT, new Date().toISOString());
  return getXConfig();
}

export interface XTestResult {
  ok: boolean;
  message: string;
  latencyMs?: number;
  checkedAccount?: string;
}

/**
 * 连接测试：用已保存的 Key 请求第一个订阅账号的公开信息。
 * 未配置 Key / 没有账号时不发起网络请求；任何失败都以 ok:false 返回，绝不抛异常。
 */
export async function testXConnection(): Promise<XTestResult> {
  const apiKey = await getSetting(KEY_X_API_KEY);
  if (!apiKey || !apiKey.trim()) {
    return { ok: false, message: '还没有配置 API Key，请先填写并保存' };
  }
  const accounts = await readAccounts();
  if (accounts.length === 0) {
    return { ok: false, message: '还没有订阅账号，请先添加至少一个账号' };
  }

  const target = accounts[0];
  const startedAt = Date.now();
  try {
    const response = await axios.get(X_INFO_URL, {
      params: { userName: target },
      headers: { 'X-API-Key': apiKey.trim() },
      timeout: 10_000,
      validateStatus: () => true,
    });
    const latencyMs = Date.now() - startedAt;
    if (response.status === 200) {
      return {
        ok: true,
        message: `连接成功（@${target}）`,
        latencyMs,
        checkedAccount: target,
      };
    }
    if (response.status === 401 || response.status === 403) {
      return {
        ok: false,
        message: `Key 无效或无权限（HTTP ${response.status}）`,
        latencyMs,
        checkedAccount: target,
      };
    }
    return {
      ok: false,
      message: `接口返回 HTTP ${response.status}，请稍后重试或检查账号是否存在`,
      latencyMs,
      checkedAccount: target,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 120) : '未知错误';
    return { ok: false, message: `网络错误：${message}`, checkedAccount: target };
  }
}
