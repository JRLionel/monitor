import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Plus,
  Save,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import {
  xApi,
  type XConfig,
  type XConnectionResult,
  type XSaveConfigBody,
} from '../../services/api';
import { cn } from '../../lib/utils';
import { Chip, ErrorState, LoadingBlock } from '../news/common';

/**
 * X（推特）账号订阅配置。
 * 契约：docs/AI资讯页面_接口契约.md 第 8 节
 * - GET /api/x/config 读取（Key 掩码）
 * - PUT /api/x/config 保存（apiKey 留空 = 不修改，"" = 清除）
 * - POST /api/x/test 连接测试（失败也返回 200，用 ok 区分）
 */

/** 合法 X handle：字母 / 数字 / 下划线，1-15 位（与后端 X_ACCOUNT_PATTERN 一致）。 */
const ACCOUNT_PATTERN = /^[A-Za-z0-9_]{1,15}$/;
/** 批量粘贴分隔符：逗号（中英文）、顿号、分号、空白（含换行）。 */
const ACCOUNT_SPLIT_PATTERN = /[\s,，、;；]+/;

const inputClass =
  'w-full px-4 py-2.5 rounded-xl bg-[#f7f9fb] border border-[#dfe6ec] text-sm text-[#0b1726] placeholder-[#9aa8b5] focus:outline-none focus:border-blue-500/50 focus:ring-2 focus:ring-blue-500/20 transition-all';

interface XSourceConfigProps {
  onToast?: (message: string, type: 'success' | 'error') => void;
}

/** 规范化单个 token：去 @、去首尾空白。 */
function normalizeToken(raw: string): string {
  return raw.trim().replace(/^@+/, '').trim();
}

/** 从 fetch/request 抛出的错误里提取可读文案。 */
function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}

export default function XSourceConfig({ onToast }: XSourceConfigProps) {
  const [config, setConfig] = useState<XConfig | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // 表单草稿
  const [accounts, setAccounts] = useState<string[]>([]);
  const [accountInput, setAccountInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);

  // 异步操作状态
  const [isSaving, setIsSaving] = useState(false);
  const [isClearing, setIsClearing] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<XConnectionResult | null>(null);

  const loadConfig = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const { data } = await xApi.getConfig();
      setConfig(data);
      setAccounts(data.accounts);
      setAccountInput('');
      setInputError(null);
      setApiKeyInput('');
      setShowKey(false);
    } catch (error) {
      setLoadError(errorMessage(error, '无法读取 X 配置'));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  /** 用服务端返回刷新已保存状态，同时把账号草稿对齐服务端结果。 */
  const applyConfig = (data: XConfig) => {
    setConfig(data);
    setAccounts(data.accounts);
  };

  const accountsLimit = config?.accountsLimit ?? 100;

  const handleAddAccounts = () => {
    const raw = accountInput.trim();
    if (!raw) {
      setInputError('请输入账号名，支持逗号 / 空格 / 换行批量粘贴');
      return;
    }

    const tokens = raw
      .split(ACCOUNT_SPLIT_PATTERN)
      .map(normalizeToken)
      .filter(Boolean);
    if (tokens.length === 0) {
      setInputError('没有解析到有效账号，请检查输入内容');
      return;
    }

    const invalid = tokens.filter(token => !ACCOUNT_PATTERN.test(token));
    const existing = new Set(accounts.map(item => item.toLowerCase()));
    const next = [...accounts];
    let duplicates = 0;
    let overflow = 0;

    for (const token of tokens) {
      if (!ACCOUNT_PATTERN.test(token)) continue;
      const key = token.toLowerCase();
      if (existing.has(key)) {
        duplicates += 1;
        continue;
      }
      if (next.length >= accountsLimit) {
        overflow += 1;
        continue;
      }
      existing.add(key);
      next.push(token);
    }

    setAccounts(next);

    const messages: string[] = [];
    if (invalid.length > 0) {
      const preview = invalid
        .slice(0, 3)
        .map(token => `@${token}`)
        .join('、');
      messages.push(
        `${preview}${invalid.length > 3 ? ' 等' : ''} 格式不合法（只允许字母、数字、下划线，最长 15 位）`
      );
    }
    if (overflow > 0) {
      messages.push(`最多订阅 ${accountsLimit} 个账号，本次忽略 ${overflow} 个`);
    }
    setInputError(messages.length > 0 ? messages.join('；') : null);

    // 只有确实解析出可加入的账号时才清空输入框（纯非法输入保留，方便修改）
    const addedCount = next.length - accounts.length;
    if (addedCount > 0 || (invalid.length === 0 && duplicates > 0)) {
      setAccountInput('');
    }
  };

  const handleRemoveAccount = (account: string) => {
    setAccounts(prev => prev.filter(item => item !== account));
    setInputError(null);
  };

  const handleClearAccounts = () => {
    setAccounts([]);
    setInputError(null);
  };

  const handleSave = async () => {
    if (isSaving || isClearing || isTesting) return;
    setIsSaving(true);
    setActionError(null);
    try {
      const body: XSaveConfigBody = { accounts };
      // 留空 = 不修改；只有输入了非空 Key 才提交
      const nextKey = apiKeyInput.trim();
      if (nextKey) body.apiKey = nextKey;

      const { data } = await xApi.saveConfig(body);
      applyConfig(data);
      setApiKeyInput('');
      setShowKey(false);
      setConfirmClear(false);
      setTestResult(null);
      onToast?.('X 配置已保存', 'success');
    } catch (error) {
      const message = errorMessage(error, '保存失败，请稍后重试');
      setActionError(message);
      onToast?.(message, 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!config || isClearing) return;
    setIsClearing(true);
    setActionError(null);
    try {
      // 清 Key 时只提交「已保存」的账号，避免顺带保存未提交的账号草稿
      const { data } = await xApi.saveConfig({ accounts: config.accounts, apiKey: '' });
      applyConfig(data);
      setApiKeyInput('');
      setShowKey(false);
      setTestResult(null);
      setConfirmClear(false);
      onToast?.('API Key 已清除', 'success');
    } catch (error) {
      const message = errorMessage(error, '清除失败，请稍后重试');
      setActionError(message);
      onToast?.(message, 'error');
    } finally {
      setIsClearing(false);
    }
  };

  const handleTest = async () => {
    if (isTesting || isSaving || isClearing) return;
    setIsTesting(true);
    setActionError(null);
    setTestResult(null);
    try {
      // 测试用「已保存」的 Key / 账号，所以未保存的草稿不会影响结果
      const { data } = await xApi.test();
      setTestResult(data);
    } catch (error) {
      setTestResult({ ok: false, message: errorMessage(error, '连接测试失败，请稍后重试') });
    } finally {
      setIsTesting(false);
    }
  };

  if (isLoading) {
    return <LoadingBlock rows={2} />;
  }

  if (loadError || !config) {
    return (
      <ErrorState
        message={loadError ?? '无法读取 X 配置'}
        onRetry={() => void loadConfig()}
      />
    );
  }

  const isDirty =
    apiKeyInput.trim().length > 0 ||
    accounts.length !== config.accounts.length ||
    accounts.some((account, index) => account !== config.accounts[index]);
  const busy = isSaving || isClearing || isTesting;

  return (
    <div className="space-y-4">
      {/* 状态行 */}
      <div className="panel px-5 py-4 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Chip tone={config.hasKey ? 'success' : 'warning'}>
            {config.hasKey ? (
              <>
                <Check className="h-3 w-3" />
                已配置 API Key
              </>
            ) : (
              <>
                <AlertTriangle className="h-3 w-3" />
                未配置 API Key
              </>
            )}
          </Chip>
          {config.hasKey && config.apiKeyMasked && (
            <span className="font-mono-tech text-[11px] tracking-[0.04em] text-[#5f7183]">
              {config.apiKeyMasked}
            </span>
          )}
          <span className="text-[11px] text-[#8a99a8]">
            已添加 {accounts.length} / 上限 {accountsLimit}
          </span>
          {!config.hasKey && (
            <span className="text-[11px] text-[#b45309]">
              配置 Key 并保存后，X 订阅抓取才会启用
            </span>
          )}
        </div>
      </div>

      <div className="panel space-y-8 p-6 md:p-8">
        {/* API Key */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-[#5f7183]" />
              <h3 className="text-sm font-medium text-[#0b1726]">API Key</h3>
            </div>
            <span className="text-[11px] text-[#8a99a8]">
              {config.hasKey ? '已保存，留空表示不修改' : '在 twitterapi.io 控制台获取'}
            </span>
          </div>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <input
                type={showKey ? 'text' : 'password'}
                value={apiKeyInput}
                autoComplete="off"
                spellCheck={false}
                onChange={event => setApiKeyInput(event.target.value)}
                placeholder={config.hasKey ? config.apiKeyMasked ?? '已保存，输入新 Key 可覆盖' : '填入 twitterapi.io 的 API Key'}
                className={cn(inputClass, 'pr-11 font-mono-tech text-[13px]')}
              />
              <button
                type="button"
                onClick={() => setShowKey(value => !value)}
                aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                className="icon-btn-ghost absolute right-1.5 top-1/2 -translate-y-1/2"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
            {config.hasKey && (
              <div className="flex shrink-0 items-center gap-2">
                {confirmClear ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void handleClearKey()}
                      disabled={isClearing}
                      className="btn btn-danger"
                    >
                      {isClearing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                      {isClearing ? '清除中…' : '确认清除'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClear(false)}
                      disabled={isClearing}
                      className="btn btn-ghost"
                    >
                      取消
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    disabled={busy}
                    className="btn btn-outline"
                  >
                    <Trash2 className="h-4 w-4" />
                    清除 Key
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* 订阅账号 */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="font-mono-tech text-[13px] font-semibold text-[#5f7183]">@</span>
              <h3 className="text-sm font-medium text-[#0b1726]">订阅账号</h3>
            </div>
            <span className="text-[11px] text-[#8a99a8]">
              支持逗号 / 空格 / 换行批量粘贴，自动去 @ 并去重
            </span>
          </div>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
            <input
              value={accountInput}
              onChange={event => {
                setAccountInput(event.target.value);
                if (inputError) setInputError(null);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleAddAccounts();
                }
              }}
              placeholder="@OpenAI 或 AnthropicAI，可批量粘贴账号列表"
              spellCheck={false}
              className={cn(inputClass, 'flex-1')}
            />
            <button
              type="button"
              onClick={handleAddAccounts}
              disabled={!accountInput.trim()}
              className="btn btn-accent shrink-0"
            >
              <Plus className="h-4 w-4" />
              添加
            </button>
            {accounts.length > 0 && (
              <button
                type="button"
                onClick={handleClearAccounts}
                disabled={busy}
                className="btn btn-outline shrink-0"
              >
                清空
              </button>
            )}
          </div>
          {inputError && (
            <p className="mt-2 inline-flex items-start gap-1.5 text-[11px] leading-relaxed text-[#d14322]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{inputError}</span>
            </p>
          )}

          {accounts.length === 0 ? (
            <div className="mt-3 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#dfe6ec] bg-[#f7f9fb] px-4 py-7 text-center">
              <p className="text-[12px] text-[#8a99a8]">还没有订阅账号</p>
              <p className="mt-1 text-[11px] text-[#a4b1bd]">
                添加账号并保存后，资讯页会按订阅关系抓取 X 动态
              </p>
            </div>
          ) : (
            <div className="mt-3 flex flex-wrap gap-2">
              {accounts.map(account => (
                <span
                  key={account}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[#dfe6ec] bg-[#f7f9fb] py-1 pl-3 pr-1.5 text-[12px] text-[#33475b]"
                >
                  <span className="font-mono-tech text-[11px]">@{account}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAccount(account)}
                    disabled={busy}
                    aria-label={`移除 @${account}`}
                    title={`移除 @${account}`}
                    className="grid h-5 w-5 place-items-center rounded-full text-[#8a99a8] transition-colors hover:bg-[#e8edf2] hover:text-[#d14322]"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </section>

        {/* 请求地址（只读） */}
        <section>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-[#5f7183]" />
              <h3 className="text-sm font-medium text-[#0b1726]">请求地址</h3>
            </div>
            <span className="text-[11px] text-[#8a99a8]">固定地址，无需填写</span>
          </div>
          <input
            readOnly
            value={config.requestUrl}
            aria-label="X 接口请求地址"
            className={cn(
              inputClass,
              'mt-2.5 cursor-not-allowed select-all bg-[#f2f5f8] font-mono-tech text-[12px] text-[#5f7183] focus:border-[#dfe6ec] focus:ring-0'
            )}
          />
        </section>

        {/* 说明 */}
        <div className="rounded-xl border border-[#e8edf2] bg-[#f7f9fb] px-4 py-3 text-[11px] leading-relaxed text-[#8a99a8]">
          <p>
            API Key 在{' '}
            <a
              href="https://twitterapi.io"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#1d4ed8] hover:underline"
            >
              twitterapi.io 控制台
            </a>{' '}
            获取；Key 保存后仅以掩码展示。
          </p>
          <p className="mt-1">
            未配置不影响其他页面使用；配置 Key 并添加账号后，X 订阅抓取才会启用。
          </p>
        </div>

        {/* 测试结果 */}
        {testResult && (
          <div
            className={cn(
              'rounded-xl border px-4 py-3',
              testResult.ok
                ? 'border-[#bfe7dd] bg-[#ecfdf7] text-[#0f766e]'
                : 'border-[#f3e0bd] bg-[#fffbeb] text-[#b45309]'
            )}
            role="status"
          >
            <div className="flex items-start gap-2">
              {testResult.ok ? (
                <Check className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <p className="flex-1 text-[12px] leading-relaxed">{testResult.message}</p>
              {typeof testResult.latencyMs === 'number' && (
                <span className="shrink-0 font-mono-tech text-[11px] opacity-80">
                  {testResult.latencyMs}ms
                </span>
              )}
            </div>
            {testResult.checkedAccount && (
              <p className="mt-1 pl-6 text-[11px] opacity-80">
                检测账号：@{testResult.checkedAccount}
              </p>
            )}
          </div>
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
              disabled={busy}
              className="btn btn-accent"
            >
              {isSaving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Save className="h-4 w-4" />
              )}
              {isSaving ? '保存中…' : '保存配置'}
            </button>
            <button
              type="button"
              onClick={() => void handleTest()}
              disabled={busy}
              className="btn btn-outline"
            >
              {isTesting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wifi className="h-4 w-4" />
              )}
              {isTesting ? '测试中…' : '测试连接'}
            </button>
            <span className="text-[11px] text-[#a4b1bd]">
              测试连接使用已保存的 Key 与第一个订阅账号
            </span>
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
