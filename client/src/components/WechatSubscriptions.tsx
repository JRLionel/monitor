import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Check,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Rss,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  wechatApi,
  type WechatAccount,
  type WechatArticle,
  type WechatFeedPreview,
  type WechatPresetSource,
  type WechatSchedule,
} from '../services/api';
import { onWechatNew } from '../services/socket';
import ScheduleModal from './ScheduleModal';
import { cn } from '../lib/utils';
import { relativeTime } from '../utils/relativeTime';
import { formatScheduleLabel } from '../utils/schedule';

interface WechatSubscriptionsPanelProps {
  onToast?: (message: string, type: 'success' | 'error') => void;
}

const PAGE_SIZE = 20;

const PRESET_CATEGORY_ORDER = [
  '人工智能',
  '投资财经',
  '商业科技',
  '软件编程',
  '生活文化',
  '媒体资讯',
  '个人成长',
  '产品设计',
  '体育运动',
];

const inputClass =
  'w-full px-4 py-2.5 rounded-xl bg-[#f7f9fb] border border-[#dfe6ec] text-sm text-[#0b1726] placeholder-[#9aa8b5] focus:outline-none focus:border-blue-500/50 focus:ring-2 focus:ring-blue-500/20 transition-all';

function accountStatus(account: WechatAccount): { label: string; dot: string } {
  if (!account.isActive) return { label: '已暂停', dot: 'bg-slate-400' };
  if (account.lastError) return { label: '抓取异常', dot: 'bg-red-500' };
  if (!account.lastCheckedAt) return { label: '待检查', dot: 'bg-amber-400' };
  return { label: '监听中', dot: 'bg-emerald-500' };
}

export default function WechatSubscriptionsPanel({ onToast }: WechatSubscriptionsPanelProps) {
  const toastRef = useRef(onToast);
  toastRef.current = onToast;
  const notify = useCallback((message: string, type: 'success' | 'error') => {
    toastRef.current?.(message, type);
  }, []);

  const [accounts, setAccounts] = useState<WechatAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionId, setActionId] = useState<string | null>(null);
  const [checkingAll, setCheckingAll] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [schedule, setSchedule] = useState<WechatSchedule | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleLoading, setScheduleLoading] = useState(false);

  const [articles, setArticles] = useState<WechatArticle[]>([]);
  const [articlesLoading, setArticlesLoading] = useState(true);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ name: '', feedUrl: '' });
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<WechatFeedPreview | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const [addMode, setAddMode] = useState<'preset' | 'custom'>('preset');
  const [presets, setPresets] = useState<WechatPresetSource[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [presetsError, setPresetsError] = useState<string | null>(null);
  const [presetQuery, setPresetQuery] = useState('');
  const [presetCategory, setPresetCategory] = useState('全部');
  const [presetSelected, setPresetSelected] = useState<string[]>([]);
  const [presetSaving, setPresetSaving] = useState(false);
  const [presetError, setPresetError] = useState<string | null>(null);

  const loadAccounts = useCallback(async () => {
    setAccountsLoading(true);
    try {
      setAccounts(await wechatApi.getAccounts());
    } catch (error) {
      notify(error instanceof Error ? error.message : '获取订阅列表失败', 'error');
    } finally {
      setAccountsLoading(false);
    }
  }, [notify]);

  const loadArticles = useCallback(async () => {
    setArticlesLoading(true);
    try {
      const result = await wechatApi.getArticles({
        accountId: selectedId ?? undefined,
        unreadOnly,
        page,
        limit: PAGE_SIZE,
      });
      setArticles(result.data);
      setTotal(result.pagination.total);
      setTotalPages(result.pagination.totalPages);
    } catch (error) {
      notify(error instanceof Error ? error.message : '获取文章失败', 'error');
    } finally {
      setArticlesLoading(false);
    }
  }, [selectedId, unreadOnly, page, notify]);

  useEffect(() => {
    void loadAccounts();
    wechatApi
      .getSchedule()
      .then(setSchedule)
      .catch(() => {});
  }, [loadAccounts]);

  useEffect(() => {
    void loadArticles();
  }, [loadArticles]);

  useEffect(() => {
    return onWechatNew(() => {
      void loadAccounts();
      void loadArticles();
    });
  }, [loadAccounts, loadArticles]);

  const totalUnread = useMemo(
    () => accounts.reduce((sum, account) => sum + (account.unreadCount ?? 0), 0),
    [accounts]
  );

  const latestArticleAt = useMemo(() => {
    let latest: string | null = null;
    for (const account of accounts) {
      if (!account.lastArticleAt) continue;
      if (!latest || new Date(account.lastArticleAt) > new Date(latest)) {
        latest = account.lastArticleAt;
      }
    }
    return latest;
  }, [accounts]);

  const selectedAccount = accounts.find(account => account.id === selectedId) ?? null;

  const subscribedFeedUrls = useMemo(
    () => new Set(accounts.map(account => account.feedUrl)),
    [accounts]
  );

  const presetCategoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of presets) {
      counts.set(item.category, (counts.get(item.category) ?? 0) + 1);
    }
    const ordered = [
      ...PRESET_CATEGORY_ORDER.filter(category => counts.has(category)),
      ...[...counts.keys()].filter(category => !PRESET_CATEGORY_ORDER.includes(category)),
    ];
    return ordered.map(category => ({ category, count: counts.get(category) ?? 0 }));
  }, [presets]);

  const filteredPresets = useMemo(() => {
    const query = presetQuery.trim().toLowerCase();
    return presets.filter(item => {
      if (presetCategory !== '全部' && item.category !== presetCategory) return false;
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) || item.feedUrl.toLowerCase().includes(query)
      );
    });
  }, [presets, presetQuery, presetCategory]);

  const presetGroups = useMemo(() => {
    const groups = new Map<string, WechatPresetSource[]>();
    for (const item of filteredPresets) {
      const list = groups.get(item.category);
      if (list) {
        list.push(item);
      } else {
        groups.set(item.category, [item]);
      }
    }
    const ordered = [
      ...PRESET_CATEGORY_ORDER.filter(category => groups.has(category)),
      ...[...groups.keys()].filter(category => !PRESET_CATEGORY_ORDER.includes(category)),
    ];
    return ordered.map(category => ({ category, items: groups.get(category) ?? [] }));
  }, [filteredPresets]);

  const refreshAll = async () => {
    await Promise.all([loadAccounts(), loadArticles()]);
  };

  const handleCheckAll = async () => {
    setCheckingAll(true);
    try {
      const result = await wechatApi.checkAll();
      notify(
        result.inserted > 0
          ? `检查完成，新增 ${result.inserted} 篇文章`
          : result.failed > 0
            ? `检查完成，${result.failed} 个订阅异常`
            : '检查完成，暂无新文章',
        result.failed > 0 && result.inserted === 0 ? 'error' : 'success'
      );
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : '检查失败', 'error');
    } finally {
      setCheckingAll(false);
    }
  };

  const handleRefreshArticles = async () => {
    if (accounts.length === 0) return;
    setRefreshing(true);
    try {
      let inserted = 0;
      let error: string | undefined;

      if (selectedId) {
        const result = await wechatApi.checkAccount(selectedId);
        inserted = result.inserted;
        error = result.error;
      } else {
        const result = await wechatApi.checkAll();
        inserted = result.inserted;
        if (result.failed > 0) error = `${result.failed} 个订阅检查失败`;
      }

      notify(
        error
          ? `刷新失败：${error}`
          : inserted > 0
            ? `已同步，新增 ${inserted} 篇文章`
            : '已是最新，暂无新文章',
        error ? 'error' : 'success'
      );
      await refreshAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : '刷新失败', 'error');
    } finally {
      setRefreshing(false);
    }
  };

  const handleCheckOne = async (account: WechatAccount) => {
    setActionId(account.id);
    try {
      const result = await wechatApi.checkAccount(account.id);
      notify(
        result.error
          ? `${account.name} 检查失败：${result.error}`
          : result.inserted > 0
            ? `${account.name} 新增 ${result.inserted} 篇文章`
            : `${account.name} 暂无新文章`,
        result.error ? 'error' : 'success'
      );
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : '检查失败', 'error');
    } finally {
      setActionId(null);
    }
  };

  const handleToggle = async (account: WechatAccount) => {
    setActionId(account.id);
    try {
      await wechatApi.toggleAccount(account.id);
      notify(account.isActive ? '已暂停该订阅' : '已启用该订阅', 'success');
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : '操作失败', 'error');
    } finally {
      setActionId(null);
    }
  };

  const handleDelete = async (account: WechatAccount) => {
    if (account.isBuiltin) return;
    if (!window.confirm(`确定删除订阅「${account.name}」及其全部文章吗？`)) return;
    setActionId(account.id);
    try {
      await wechatApi.removeAccount(account.id);
      if (selectedId === account.id) setSelectedId(null);
      notify('订阅已删除', 'success');
      setPage(1);
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除失败', 'error');
    } finally {
      setActionId(null);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      const result = await wechatApi.markRead(
        selectedId ? { accountId: selectedId } : { all: true }
      );
      notify(result.updated > 0 ? `已标记 ${result.updated} 篇文章为已读` : '没有未读文章', 'success');
      await refreshAll();
    } catch (error) {
      notify(error instanceof Error ? error.message : '标记已读失败', 'error');
    }
  };

  const handleOpenArticle = (article: WechatArticle) => {
    if (article.isRead) return;
    setArticles(prev =>
      prev.map(item => (item.id === article.id ? { ...item, isRead: true } : item))
    );
    setAccounts(prev =>
      prev.map(account =>
        account.id === article.accountId
          ? { ...account, unreadCount: Math.max(0, (account.unreadCount ?? 0) - 1) }
          : account
      )
    );
    wechatApi.markRead({ ids: [article.id] }).catch(() => {});
  };

  const openSchedule = async () => {
    setScheduleLoading(true);
    try {
      setSchedule(await wechatApi.getSchedule());
      setScheduleOpen(true);
    } catch (error) {
      notify(error instanceof Error ? error.message : '获取刷新设置失败', 'error');
    } finally {
      setScheduleLoading(false);
    }
  };

  const loadPresets = useCallback(async () => {
    setPresetsLoading(true);
    setPresetsError(null);
    try {
      setPresets(await wechatApi.getPresets());
    } catch (error) {
      setPresetsError(error instanceof Error ? error.message : '获取平台内置配置失败');
    } finally {
      setPresetsLoading(false);
    }
  }, []);

  const openModal = () => {
    setForm({ name: '', feedUrl: '' });
    setPreview(null);
    setFormError(null);
    setAddMode('preset');
    setPresetSelected([]);
    setPresetQuery('');
    setPresetCategory('全部');
    setPresetError(null);
    setModalOpen(true);
    if (presets.length === 0 && !presetsLoading) void loadPresets();
  };

  const closeModal = () => {
    if (saving || presetSaving) return;
    setModalOpen(false);
  };

  const togglePreset = (feedUrl: string) => {
    if (subscribedFeedUrls.has(feedUrl)) return;
    setPresetSelected(prev =>
      prev.includes(feedUrl) ? prev.filter(url => url !== feedUrl) : [...prev, feedUrl]
    );
    setPresetError(null);
  };

  const handleTestFeed = async () => {
    if (!form.feedUrl.trim()) {
      setFormError('请先填写订阅源地址');
      return;
    }
    setTesting(true);
    setFormError(null);
    setPreview(null);
    try {
      const result = await wechatApi.testFeed(form.feedUrl.trim());
      setPreview(result);
      if (!form.name.trim() && result.feedTitle) {
        setForm(prev => ({ ...prev, name: result.feedTitle }));
      }
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '订阅源检测失败');
    } finally {
      setTesting(false);
    }
  };

  const handleCreate = async () => {
    if (!form.name.trim()) {
      setFormError('请填写公众号名称');
      return;
    }
    if (!form.feedUrl.trim()) {
      setFormError('请填写订阅源地址');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await wechatApi.createAccount({
        name: form.name.trim(),
        feedUrl: form.feedUrl.trim(),
      });
      setModalOpen(false);
      notify('订阅已添加，已建立当前文章基线', 'success');
      await refreshAll();
    } catch (error) {
      setFormError(error instanceof Error ? error.message : '添加订阅失败');
    } finally {
      setSaving(false);
    }
  };

  const handleCreatePreset = async () => {
    const selected = presets.filter(item => presetSelected.includes(item.feedUrl));
    if (selected.length === 0) {
      setPresetError('请先选择至少一个平台内置订阅');
      return;
    }

    setPresetSaving(true);
    setPresetError(null);

    try {
      const result = await wechatApi.createPresetAccounts(
        selected.map(item => ({ name: item.name, feedUrl: item.feedUrl }))
      );
      await refreshAll();

      const { summary } = result;
      const parts: string[] = [];
      if (summary.created > 0) {
        parts.push(
          summary.deferred > 0
            ? `已添加 ${summary.created} 个订阅（${summary.deferred} 个暂未获取到内容）`
            : `已添加 ${summary.created} 个订阅`
        );
      }
      if (summary.skipped > 0) parts.push(`${summary.skipped} 个已存在`);
      if (summary.failed > 0) parts.push(`${summary.failed} 个失败`);

      const failedDetails = result.results
        .filter(item => item.status === 'failed')
        .slice(0, 3)
        .map(item => `${item.name}：${item.error ?? '添加失败'}`)
        .join('；');

      if (summary.created + summary.skipped > 0) {
        notify(
          failedDetails ? `${parts.join('，')}（${failedDetails}）` : parts.join('，'),
          summary.failed > 0 ? 'error' : 'success'
        );
        setModalOpen(false);
      } else {
        setPresetError(
          `${parts.join('，') || '添加失败'}${failedDetails ? `：${failedDetails}` : ''}`
        );
      }
    } catch (error) {
      setPresetError(error instanceof Error ? error.message : '添加订阅失败');
    } finally {
      setPresetSaving(false);
    }
  };

  const selectAccount = (id: string | null) => {
    setSelectedId(id);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      {/* 概览 */}
      <div className="panel flex flex-wrap items-center justify-between gap-4 p-5">
        <div>
          <h2 className="font-display flex items-center gap-2 text-[22px] font-semibold text-[#0b1726]">
            <Rss className="h-5 w-5 text-emerald-600" />
            公众号订阅
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            定时检查已订阅公众号的文章源，发现新文章会推送站内通知
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-6">
          <div className="text-right">
            <p className="text-xs text-slate-500">订阅账号</p>
            <p className="text-xl font-bold text-[#0b1726]">{accounts.length}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">未读文章</p>
            <p className="text-xl font-bold text-[#ff5a36]">{totalUnread}</p>
          </div>
          <div className="text-right">
            <p className="text-xs text-slate-500">最近更新</p>
            <p className="text-xs font-medium text-[#33475b]">
              {latestArticleAt ? relativeTime(latestArticleAt) : '—'}
            </p>
          </div>
          <button
            onClick={openSchedule}
            disabled={scheduleLoading}
            className="btn btn-outline btn-sm"
            title="设置定时刷新规则"
          >
            <Clock className="h-4 w-4" />
            {formatScheduleLabel(schedule, '刷新设置')}
          </button>
          <button
            onClick={handleCheckAll}
            disabled={checkingAll || accounts.length === 0}
            className="btn btn-outline btn-sm"
          >
            <RefreshCw className={cn('h-4 w-4', checkingAll && 'animate-spin')} />
            {checkingAll ? '检查中' : '全部检查'}
          </button>
          <button
            onClick={openModal}
            className="btn btn-primary btn-sm"
          >
            <Plus className="h-4 w-4" />
            添加订阅
          </button>
        </div>
      </div>

      {accountsLoading && accounts.length === 0 ? (
        <div className="grid gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="panel h-72 animate-pulse" />
          <div className="panel h-96 animate-pulse" />
        </div>
      ) : accounts.length === 0 ? (
        <div className="panel px-6 py-16 text-center">
          <Rss className="mx-auto mb-3 h-10 w-10 text-[#c9d5df]" />
          <p className="text-sm font-medium text-[#33475b]">还没有订阅任何公众号</p>
          <p className="mt-1 text-xs text-[#8a99a8]">
            添加公众号的 RSS / Atom 订阅地址，系统会定时检查最新文章
          </p>
          <button
            onClick={openModal}
            className="btn btn-primary btn-sm mt-4"
          >
            <Plus className="h-4 w-4" />
            添加第一个订阅
          </button>
        </div>
      ) : (
        <div className="grid items-start gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
          {/* 账号列表 */}
          <aside className="panel overflow-hidden">
            <header className="flex items-center justify-between border-b border-[#dfe6ec] px-4 py-3">
              <h3 className="text-sm font-semibold text-[#0b1726]">订阅账号</h3>
              <button
                onClick={() => selectAccount(null)}
                className={cn('btn btn-xs', selectedId === null && 'is-active')}
              >
                全部
              </button>            </header>
            <div>
              {accounts.map(account => {
                const status = accountStatus(account);
                const active = selectedId === account.id;
                return (
                  <div
                    key={account.id}
                    onClick={() => selectAccount(account.id)}
                    className={cn(
                      'group flex cursor-pointer items-center gap-3 border-b border-[#f0f4f7] px-3 py-2.5 transition-colors last:border-0',
                      active ? 'bg-[#f2f5f8]' : 'hover:bg-[#f7f9fb]'
                    )}
                  >
                    <div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-xl border border-[#e3e9ef] bg-[#eef2f6] text-xs font-semibold text-[#5c6f82]">
                      {account.avatar ? (
                        <img src={account.avatar} alt="" className="h-full w-full object-cover" />
                      ) : (
                        account.name.slice(0, 1)
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-[13px] font-medium text-[#0b1726]">
                          {account.name}
                        </p>
                        {account.isBuiltin && (
                          <span
                            className="shrink-0 rounded bg-[#eef2f6] px-1.5 py-0.5 text-[10px] font-medium text-[#5c6f82]"
                            title="内置默认订阅，不可删除"
                          >
                            默认
                          </span>
                        )}
                        {!!account.unreadCount && (
                          <span className="shrink-0 rounded-full bg-[#ff5a36] px-1.5 text-[10px] font-bold leading-4 text-white">
                            {account.unreadCount > 99 ? '99+' : account.unreadCount}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[#8a99a8]">
                        <span className={cn('h-1.5 w-1.5 rounded-full', status.dot)} />
                        <span>{status.label}</span>
                        <span>·</span>
                        <span>
                          {account.lastArticleAt ? relativeTime(account.lastArticleAt) : '暂无文章'}
                        </span>
                      </div>
                      {account.lastError && (
                        <p
                          className="mt-1 line-clamp-1 text-[10px] text-red-600"
                          title={account.lastError}
                        >
                          {account.lastError}
                        </p>
                      )}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-0.5 text-[#a4b1bd]"
                      onClick={event => event.stopPropagation()}
                    >
                      <button
                        title="立即检查"
                        onClick={() => handleCheckOne(account)}
                        disabled={actionId === account.id}
                        className={cn('icon-btn-ghost', account.isBuiltin && 'is-success')}
                      >
                        {actionId === account.id ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {!account.isBuiltin && (
                        <button
                          title={account.isActive ? '暂停订阅' : '启用订阅'}
                          onClick={() => handleToggle(account)}
                          disabled={actionId === account.id}
                          className="icon-btn-ghost"
                        >
                          {account.isActive ? (
                            <Pause className="h-3.5 w-3.5" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}
                      {!account.isBuiltin && (
                        <button
                          title="删除订阅"
                          onClick={() => handleDelete(account)}
                          disabled={actionId === account.id}
                          className="icon-btn-ghost is-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* 文章列表 */}
          <section className="panel overflow-hidden">
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#dfe6ec] bg-white/95 px-5 py-3.5 backdrop-blur">
              <div className="flex min-w-0 items-center gap-2">
                <h3 className="font-display truncate text-[18px] font-semibold leading-none text-[#0b1726]">
                  {selectedAccount ? selectedAccount.name : '全部文章'}
                </h3>
                <span className="shrink-0 rounded border border-[#e3e9ef] bg-[#f4f7fa] px-1.5 py-0.5 font-mono-tech text-[10px] tracking-wider text-[#5c6f82]">
                  {total} 篇
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setUnreadOnly(value => !value);
                    setPage(1);
                  }}
                  className={cn('btn btn-xs', unreadOnly && 'is-active')}
                >
                  仅未读
                </button>
                <button
                  onClick={handleMarkAllRead}
                  className="btn btn-outline btn-xs"
                >
                  <CheckCheck className="h-3 w-3" />
                  全部已读
                </button>
                <button
                  onClick={handleRefreshArticles}
                  disabled={refreshing || articlesLoading || accounts.length === 0}
                  className="btn btn-outline btn-xs"
                  title="从订阅源拉取最新文章"
                >
                  <RefreshCw
                    className={cn('h-3 w-3', (refreshing || articlesLoading) && 'animate-spin')}
                  />
                  {refreshing ? '刷新中' : '刷新文章'}
                </button>
              </div>
            </header>

            {articlesLoading && articles.length === 0 ? (
              <div className="space-y-3 p-5">
                {[0, 1, 2].map(index => (
                  <div key={index} className="h-16 animate-pulse rounded-xl bg-[#f2f5f8]" />
                ))}
              </div>
            ) : articles.length === 0 ? (
              <div className="px-5 py-16 text-center">
                <p className="text-sm text-[#6f8194]">
                  {unreadOnly ? '当前没有未读文章' : '还没有文章'}
                </p>
                <p className="mt-1 text-xs text-[#8a99a8]">
                  订阅建立后，系统只会在公众号发布新文章时推送
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#f0f4f7] md:max-h-[calc(100vh-260px)] md:overflow-y-auto">
                {articles.map((article, index) => (
                  <motion.a
                    key={article.id}
                    href={article.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleOpenArticle(article)}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: Math.min(index * 0.02, 0.2) }}
                    className="flex gap-3 px-5 py-4 transition-colors hover:bg-[#f7f9fb]"
                  >
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          'text-sm leading-snug',
                          article.isRead ? 'text-[#6f8194]' : 'font-medium text-[#0b1726]'
                        )}
                      >
                        {!article.isRead && (
                          <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[#ff5a36] align-middle" />
                        )}
                        {article.title}
                      </p>
                      {article.digest && (
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#8a99a8]">
                          {article.digest}
                        </p>
                      )}
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[10px] text-[#8a99a8]">
                        <span className="rounded bg-[#eef2f6] px-1.5 py-0.5 text-[#5c6f82]">
                          {article.account?.name ?? '公众号'}
                        </span>
                        <span>
                          {relativeTime(article.publishedAt ?? article.createdAt)}
                        </span>
                        <ExternalLink className="h-3 w-3" />
                      </div>
                    </div>
                  </motion.a>
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <footer className="flex items-center justify-between border-t border-[#dfe6ec] px-5 py-3 text-xs text-[#6f8194]">
                <span>共 {total} 篇</span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setPage(value => Math.max(1, value - 1))}
                    disabled={page <= 1 || articlesLoading}
                    className="icon-btn-ghost"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                  <span>
                    {page} / {totalPages}
                  </span>
                  <button
                    onClick={() => setPage(value => Math.min(totalPages, value + 1))}
                    disabled={page >= totalPages || articlesLoading}
                    className="icon-btn-ghost"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </footer>
            )}
          </section>
        </div>
      )}

      {/* 刷新设置弹窗 */}
      {scheduleOpen && schedule && (
        <ScheduleModal
          title="刷新设置"
          targetLabel="订阅源"
          actionLabel="刷新"
          schedule={schedule}
          onClose={() => setScheduleOpen(false)}
          onSave={async data => {
            const saved = await wechatApi.saveSchedule(data);
            setSchedule(saved);
            notify('刷新设置已保存', 'success');
          }}
          onError={message => notify(message, 'error')}
        />
      )}

      {/* 添加订阅弹窗 */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
          onClick={closeModal}
        >
          <motion.div
            initial={{ opacity: 0, y: 16, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
            className="relative flex min-w-0 max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] border border-[#d8e2ec] bg-white shadow-[0_44px_110px_-42px_rgba(11,23,38,0.7)] md:flex-row"
            onClick={event => event.stopPropagation()}
          >
            <span className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[2px] bg-gradient-to-r from-[#1d4ed8] via-[#38bdf8] to-transparent" />
            <span className="pointer-events-none absolute -right-20 -top-24 h-56 w-56 rounded-full bg-[radial-gradient(circle,rgba(29,78,216,0.12),transparent_68%)]" />

            <aside className="relative grid shrink-0 grid-cols-2 gap-1.5 border-b border-[#e6edf3] bg-[linear-gradient(180deg,#f8fbfd_0%,#eef3f8_100%)] p-2 md:flex md:w-[196px] md:flex-col md:border-b-0 md:border-r md:p-3.5 md:py-5">
              <div className="mb-5 hidden px-2 md:block">
                <p className="tech-label">Subscribe</p>
                <p className="font-display mt-1.5 text-[15px] leading-none text-[#0b1726]">
                  订阅配置
                </p>
              </div>

              <div className="contents md:block md:flex-none md:space-y-1.5">
                {(
                  [
                    { key: 'preset', label: '平台内置', en: 'PRESET', icon: Sparkles },
                    { key: 'custom', label: '自定义配置', en: 'CUSTOM', icon: SlidersHorizontal },
                  ] as const
                ).map(tab => {
                  const Icon = tab.icon;
                  const active = addMode === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => {
                        setAddMode(tab.key);
                        setPresetError(null);
                        setFormError(null);
                      }}
                      className={cn(
                        'group relative flex min-w-0 w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-all duration-200 md:px-3',
                        active
                          ? 'border-[#d9e4f1] bg-white text-[#0b1726] shadow-[0_10px_22px_-18px_rgba(11,23,38,0.65)]'
                          : 'border-transparent text-[#5f7183] hover:border-[#e0e8f0] hover:bg-white/70 hover:text-[#0b1726]'
                      )}
                    >
                      {active && (
                        <span className="absolute inset-y-2 left-0 hidden w-[3px] rounded-full bg-[#1d4ed8] md:block" />
                      )}
                      <span
                        className={cn(
                          'grid h-7 w-7 shrink-0 place-items-center rounded-lg transition-colors',
                          active
                            ? 'bg-[#e9efff] text-[#1d4ed8]'
                            : 'bg-white/80 text-[#8a99a8] group-hover:text-[#1d4ed8]'
                        )}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[13px] font-semibold leading-tight">
                          {tab.label}
                        </span>
                        <span className="tech-label mt-0.5 hidden text-[9px] md:block">
                          {tab.en}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-auto hidden px-2 pt-6 md:block">
                <div className="h-px bg-[#dfe6ec]" />
                <p className="mt-3 text-[10px] leading-relaxed text-[#8a99a8]">
                  从平台预置源选择，或手动填写公众号 RSS / Atom 地址。
                </p>
              </div>
            </aside>

            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className="flex items-start justify-between gap-3 border-b border-[#edf1f5] px-5 py-4 md:px-6 md:py-5">
                <div>
                  <p className="tech-label">WeChat / Subscribe</p>
                  <h3 className="font-display mt-1.5 text-[21px] leading-none tracking-tight text-[#0b1726] md:text-[23px]">
                    添加公众号订阅
                  </h3>
                  <p className="mt-2 text-xs text-[#8a99a8]">
                    {addMode === 'preset'
                      ? presets.length > 0
                        ? `${presetCategoryCounts.length} 个分类 · ${presets.length} 个平台预置公众号，可同时订阅多个`
                        : '从平台预置公众号中选择，可同时订阅多个'
                      : '填写公众号名称与 RSS / Atom 地址，保存后建立文章基线'}
                  </p>
                </div>
                <button
                  onClick={closeModal}
                  disabled={saving || presetSaving}
                  className="icon-btn-ghost shrink-0"
                  aria-label="关闭"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 md:px-6 md:py-5">
                {addMode === 'preset' ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative min-w-[200px] flex-1">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#9aa8b5]" />
                        <input
                          className={cn(inputClass, 'pl-9 pr-9')}
                          placeholder="搜索公众号名称"
                          value={presetQuery}
                          onChange={event => setPresetQuery(event.target.value)}
                        />
                        {presetQuery && (
                          <button
                            onClick={() => setPresetQuery('')}
                            className="absolute right-2 top-1/2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded-full text-[#9aa8b5] transition-colors hover:bg-[#eef2f6] hover:text-[#33475b]"
                            aria-label="清空搜索"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#dfe6ec] bg-[#f7f9fb] px-2.5 py-1 text-[11px] font-medium text-[#5c6f82]">
                        <span
                          className={cn(
                            'h-1.5 w-1.5 rounded-full',
                            presetSelected.length > 0 ? 'bg-[#1d4ed8]' : 'bg-[#c9d5df]'
                          )}
                        />
                        已选 {presetSelected.length}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {[{ category: '全部', count: presets.length }, ...presetCategoryCounts].map(
                        ({ category, count }) => {
                          const active = presetCategory === category;
                          return (
                            <button
                              key={category}
                              type="button"
                              onClick={() => setPresetCategory(category)}
                              className={cn(
                                'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition-all duration-200',
                                active
                                  ? 'border-[#c7d7fe] bg-[#e9efff] text-[#1d4ed8]'
                                  : 'border-[#e3e9ef] bg-white text-[#5f7183] hover:border-[#b9cdf5] hover:bg-[#f8fbff] hover:text-[#1d4ed8]'
                              )}
                            >
                              {category}
                              <span
                                className={cn(
                                  'font-mono-tech text-[9px]',
                                  active ? 'text-[#1d4ed8]/70' : 'text-[#a4b1bd]'
                                )}
                              >
                                {count}
                              </span>
                            </button>
                          );
                        }
                      )}
                    </div>

                    {presetsLoading ? (
                      <div className="flex flex-wrap gap-2 py-2">
                        {Array.from({ length: 18 }).map((_, index) => (
                          <span
                            key={index}
                            className="h-7 animate-pulse rounded-full bg-[#eef2f6]"
                            style={{ width: `${64 + (index % 4) * 22}px` }}
                          />
                        ))}
                      </div>
                    ) : presetsError ? (
                      <div className="rounded-2xl border border-red-500/20 bg-red-500/10 px-4 py-4 text-center text-xs text-red-600">
                        <p>{presetsError}</p>
                        <button
                          onClick={() => void loadPresets()}
                          className="btn btn-outline btn-xs mt-3"
                        >
                          重新加载
                        </button>
                      </div>
                    ) : filteredPresets.length === 0 ? (
                      <div className="py-14 text-center">
                        <span className="mx-auto grid h-10 w-10 place-items-center rounded-full bg-[#f2f5f8] text-[#9aa8b5]">
                          <Search className="h-4 w-4" />
                        </span>
                        <p className="mt-3 text-sm text-[#6f8194]">没有匹配的公众号</p>
                        <p className="mt-1 text-[11px] text-[#a4b1bd]">试试其他关键词</p>
                      </div>
                    ) : (
                      <div className="relative">
                        <div className="max-h-[48vh] overflow-y-auto pb-6 pr-1">
                          {presetGroups.map(group => (
                            <section key={group.category} className="mb-1 last:mb-0">
                              <div className="sticky top-0 z-[1] flex items-center gap-2 bg-white/95 py-2 backdrop-blur">
                                <span className="h-1.5 w-1.5 rounded-full bg-[#1d4ed8]" />
                                <h4 className="text-[12px] font-semibold text-[#0b1726]">
                                  {group.category}
                                </h4>
                                <span className="font-mono-tech text-[10px] text-[#9aa8b5]">
                                  {group.items.length}
                                </span>
                                <span className="h-px flex-1 bg-[#edf1f5]" />
                              </div>
                              <div className="flex flex-wrap gap-2 pb-2">
                                {group.items.map(item => {
                                  const selected = presetSelected.includes(item.feedUrl);
                                  const subscribed = subscribedFeedUrls.has(item.feedUrl);
                                  return (
                                    <button
                                      key={item.feedUrl}
                                      type="button"
                                      title={subscribed ? '已订阅' : item.name}
                                      disabled={subscribed || presetSaving}
                                      onClick={() => togglePreset(item.feedUrl)}
                                      className={cn(
                                        'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97]',
                                        subscribed
                                          ? 'cursor-not-allowed border-dashed border-[#e3e9ef] bg-[#f7f9fb] text-[#a4b1bd]'
                                          : selected
                                            ? 'border-[#0b1726] bg-[linear-gradient(135deg,#0b1726_0%,#16304a_100%)] text-white shadow-[0_10px_20px_-14px_rgba(11,23,38,0.85)]'
                                            : 'border-[#dfe6ec] bg-white text-[#33475b] hover:-translate-y-px hover:border-[#b9cdf5] hover:bg-[#f8fbff] hover:text-[#1d4ed8] hover:shadow-[0_10px_18px_-16px_rgba(29,78,216,0.75)]'
                                      )}
                                    >
                                      {selected && !subscribed && (
                                        <span className="grid h-3.5 w-3.5 place-items-center rounded-full bg-white/15">
                                          <Check className="h-2.5 w-2.5" />
                                        </span>
                                      )}
                                      {item.name}
                                      {subscribed && (
                                        <span className="rounded-full bg-[#eef2f6] px-1.5 py-px text-[9px] text-[#8a99a8]">
                                          已订阅
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </section>
                          ))}
                        </div>
                        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-7 bg-gradient-to-t from-white to-transparent" />
                      </div>
                    )}

                    {presetError && (
                      <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-600">
                        {presetError}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="space-y-4 rounded-2xl border border-[#e6edf3] bg-[#f9fbfd] p-4">
                      <div>
                        <label className="mb-1.5 block text-xs font-medium text-[#5f7183]">
                          公众号名称
                        </label>
                        <input
                          className={inputClass}
                          placeholder="如：少数派"
                          value={form.name}
                          onChange={event =>
                            setForm(prev => ({ ...prev, name: event.target.value }))
                          }
                        />
                      </div>

                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <label className="block text-xs font-medium text-[#5f7183]">
                            订阅源地址
                          </label>
                          <span className="font-mono-tech rounded border border-[#e3e9ef] bg-white px-1.5 py-0.5 text-[9px] tracking-wider text-[#8a99a8]">
                            RSS / ATOM
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <input
                            className={cn(inputClass, 'min-w-0 flex-1')}
                            placeholder="https://example.com/wechat/feed.xml"
                            value={form.feedUrl}
                            onChange={event => {
                              setForm(prev => ({ ...prev, feedUrl: event.target.value }));
                              setPreview(null);
                            }}
                          />
                          <button
                            onClick={handleTestFeed}
                            disabled={testing}
                            className="btn btn-outline shrink-0"
                          >
                            {testing ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Rss className="h-3.5 w-3.5" />
                            )}
                            检测
                          </button>
                        </div>
                        <p className="mt-1.5 text-[11px] text-[#8a99a8]">
                          支持公众号转 RSS 服务生成的订阅地址，保存后会以当前最新文章为基线
                        </p>
                      </div>
                    </div>

                    {preview && (
                      <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] p-3">
                        <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
                          <CheckCheck className="h-3.5 w-3.5" />
                          已识别 {preview.itemCount} 篇文章
                          {preview.feedTitle ? ` · ${preview.feedTitle}` : ''}
                        </p>
                        <ul className="mt-2 space-y-1">
                          {preview.items.slice(0, 3).map(item => (
                            <li key={item.url} className="truncate text-[11px] text-[#5c6f82]">
                              · {item.title}
                              {item.publishedAt ? ` · ${relativeTime(item.publishedAt)}` : ''}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {formError && (
                      <p className="rounded-xl border border-red-500/20 bg-red-500/10 px-3 py-2 text-xs text-red-600">
                        {formError}
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-[#edf1f5] bg-[#fcfdfe] px-5 py-3.5 md:px-6">
                <p className="hidden text-[11px] text-[#8a99a8] sm:block">
                  {addMode === 'preset'
                    ? presetSelected.length > 0
                      ? `已选择 ${presetSelected.length} 个公众号`
                      : '选择后可批量创建订阅'
                    : '保存后会以当前最新文章为基线'}
                </p>
                <div className="flex flex-1 justify-end gap-2">
                  <button
                    onClick={closeModal}
                    disabled={saving || presetSaving}
                    className="btn btn-ghost"
                  >
                    取消
                  </button>
                  <button
                    onClick={addMode === 'preset' ? handleCreatePreset : handleCreate}
                    disabled={
                      saving ||
                      presetSaving ||
                      (addMode === 'preset' && presetSelected.length === 0)
                    }
                    className="btn btn-primary"
                  >
                    {(saving || presetSaving) && (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    )}
                    {presetSaving ? (
                      '添加中…'
                    ) : (
                      <>
                        确认订阅
                        {addMode === 'preset' && presetSelected.length > 0 && (
                          <span className="btn-count">{presetSelected.length}</span>
                        )}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
