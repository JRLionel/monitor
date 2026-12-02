import { useState } from 'react';
import { Cpu, Newspaper, Rss } from 'lucide-react';
import { cn } from '../../lib/utils';
import SettingsPanel from '../SettingsPanel';
import NewsServiceConfig from './NewsServiceConfig';
import XSourceConfig from './XSourceConfig';

/**
 * 系统设置：把「模型服务」升级为分组页签容器。
 * - 信源配置：目前只有 X 账号订阅配置（后端 /api/x）；
 * - 信息服务：AI 判定配额（后端 /api/news/analyze-config）；
 * - 模型服务：沿用既有 SettingsPanel，不改其内部逻辑。
 */
const SETTINGS_TABS = [
  { key: 'source', label: '信源配置', en: 'SOURCES', icon: Rss },
  { key: 'news', label: '信息服务', en: 'NEWS SERVICE', icon: Newspaper },
  { key: 'models', label: '模型服务', en: 'MODELS', icon: Cpu },
] as const;

type SettingsTabKey = (typeof SETTINGS_TABS)[number]['key'];

interface SystemSettingsProps {
  onToast?: (message: string, type: 'success' | 'error') => void;
}

export default function SystemSettings({ onToast }: SystemSettingsProps) {
  const [activeTab, setActiveTab] = useState<SettingsTabKey>('source');

  return (
    <div className="space-y-6">
      {/* 页头 + 页签 */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <p className="tech-label">Settings / 系统设置</p>
          <h1 className="font-display mt-2 text-[30px] leading-none tracking-tight text-[#0b1726]">
            系统设置
          </h1>
          <p className="mt-2.5 max-w-2xl text-[12px] leading-relaxed text-[#8a99a8]">
            信源订阅、信息服务与 AI 模型服务集中配置，保存后即时生效。
          </p>
        </div>
        <div className="seg-group seg-pill" role="tablist" aria-label="系统设置分组">
          {SETTINGS_TABS.map(({ key, label, en, icon: Icon }) => {
            const active = key === activeTab;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(key)}
                className={cn('seg', active && 'is-active')}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
                <span
                  className={cn(
                    'font-mono-tech text-[9px] tracking-[0.14em]',
                    active ? 'text-[#8a99a8]' : 'text-[#b6c2cd]'
                  )}
                >
                  {en}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 页签内容 */}
      {activeTab === 'source' && <XSourceConfig onToast={onToast} />}
      {activeTab === 'news' && <NewsServiceConfig onToast={onToast} />}
      {activeTab === 'models' && <SettingsPanel onToast={onToast} />}
    </div>
  );
}
