import {
  ExternalLink,
  FolderSync,
  Globe,
  HardDrive,
  Layers,
  LayoutDashboard,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Puzzle,
  SearchCheck,
  Settings,
  ShieldCheck,
  Shirt,
  Store,
} from 'lucide-react';
import { useState } from 'react';
import type { NavTab } from '../types';

export interface SidebarCounts {
  localMods: number;
  presets: number;
  saves: number;
  missing: number;
  profiles: number;
  repairCount: number;
}

interface SidebarProps {
  activeTab: NavTab;
  collapsed: boolean;
  counts: SidebarCounts;
  gameRunning: boolean;
  watcherRunning: boolean;
  watcherBusy: boolean;
  onSelectTab: (tab: NavTab) => void;
  onToggleCollapse: () => void;
  onToggleWatcher: () => void;
}

export function Sidebar({
  activeTab,
  collapsed,
  counts,
  gameRunning,
  watcherRunning,
  watcherBusy,
  onSelectTab,
  onToggleCollapse,
  onToggleWatcher,
}: SidebarProps) {
  const [logoError, setLogoError] = useState(false);

  const navBtnClass = (tab: NavTab) => {
    const active = activeTab === tab;
    return `w-full flex items-center ${
      collapsed ? 'justify-center px-2 py-2' : 'justify-between px-2.5 py-1.5'
    } rounded-lg transition-colors text-left ${
      active
        ? 'bg-zinc-200/65 text-zinc-900 font-medium'
        : 'text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900'
    }`;
  };

  const iconClass = (tab: NavTab) =>
    `w-[17px] h-[17px] shrink-0 transition-colors ${
      activeTab === tab ? 'text-zinc-900' : 'text-zinc-400'
    }`;

  return (
    <aside
      className={`fixed left-0 top-0 h-screen bg-[#FAFAFA] flex flex-col justify-between z-30 select-none transition-all duration-200 ${
        collapsed ? 'w-[68px]' : 'w-[240px]'
      }`}
    >
      <div className={`flex flex-col flex-1 overflow-y-auto pt-3.5 pb-3 ${collapsed ? 'px-2.5' : 'px-3.5'}`}>
        {/* 顶部品牌区 */}
        {collapsed ? (
          <div className="flex flex-col items-center gap-2 mb-4">
            <button
              type="button"
              onClick={() => onSelectTab('overview')}
              title="ZOIKit"
              className="rounded-lg shrink-0 transition-opacity hover:opacity-85"
            >
              {!logoError ? (
                <img
                  src="/logo.png"
                  alt="ZOIKit"
                  onError={() => setLogoError(true)}
                  className="w-8 h-8 rounded-lg object-cover shrink-0 bg-zinc-900"
                />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <span className="text-[15px] font-bold tracking-tight">Z</span>
                </div>
              )}
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title="展开侧边栏"
              className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-700 transition-colors shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between px-1 h-[36px] mb-5">
            <button
              type="button"
              onClick={() => onSelectTab('overview')}
              className="flex items-center gap-2.5 min-w-0"
            >
              {!logoError ? (
                <img
                  src="/logo.png"
                  alt="ZOIKit"
                  onError={() => setLogoError(true)}
                  className="w-8 h-8 rounded-lg object-cover shrink-0 bg-zinc-900"
                />
              ) : (
                <div className="w-8 h-8 rounded-lg bg-zinc-900 text-white flex items-center justify-center shrink-0">
                  <span className="text-[15px] font-bold tracking-tight">Z</span>
                </div>
              )}
              <span className="text-[15px] font-semibold text-zinc-900 leading-tight tracking-tight truncate">
                ZOIKit
              </span>
            </button>
            <button
              type="button"
              onClick={onToggleCollapse}
              title="折叠侧边栏"
              className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-200/60 hover:text-zinc-700 transition-colors shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* 导航列表 */}
        <nav className="flex flex-col gap-5">
          {/* 顶部直达：总览 */}
          <div className="flex flex-col gap-0.5">
            <button
              type="button"
              onClick={() => onSelectTab('overview')}
              title={collapsed ? '总览' : undefined}
              className={navBtnClass('overview')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <LayoutDashboard className={iconClass('overview')} />
                {!collapsed && <span className="text-[13px] truncate">总览</span>}
              </div>
            </button>
          </div>

          {/* 分组：在线发现 */}
          <div className="flex flex-col gap-0.5">
            {!collapsed && (
              <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-400">在线发现</div>
            )}
            <button
              type="button"
              onClick={() => onSelectTab('canvas-community')}
              title={collapsed ? 'Canvas 社区' : undefined}
              className={navBtnClass('canvas-community')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Globe className={iconClass('canvas-community')} />
                {!collapsed && <span className="text-[13px] truncate">Canvas 社区</span>}
              </div>
              {!collapsed && (
                <span className="px-1.5 py-0.5 rounded bg-zinc-200/70 text-zinc-600 text-[10px] font-medium shrink-0">
                  内置
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('curseforge')}
              title={collapsed ? 'CurseForge 商店' : undefined}
              className={navBtnClass('curseforge')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Store className={iconClass('curseforge')} />
                {!collapsed && <span className="text-[13px] truncate">CurseForge 商店</span>}
              </div>
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('connect')}
              title={collapsed ? 'Connect 服装' : undefined}
              className={navBtnClass('connect')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Shirt className={iconClass('connect')} />
                {!collapsed && <span className="text-[13px] truncate">Connect 服装</span>}
              </div>
              {!collapsed && (
                <span className="px-1.5 py-0.5 rounded bg-zinc-200/70 text-zinc-500 text-[10px] font-medium shrink-0">
                  预留
                </span>
              )}
            </button>
          </div>

          {/* 分组：本地内容 */}
          <div className="flex flex-col gap-0.5">
            {!collapsed && (
              <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-400">本地内容</div>
            )}
            <button
              type="button"
              onClick={() => onSelectTab('local-mods')}
              title={collapsed ? `本地模组 (${counts.localMods})` : undefined}
              className={navBtnClass('local-mods')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Puzzle className={iconClass('local-mods')} />
                {!collapsed && <span className="text-[13px] truncate">本地模组</span>}
              </div>
              {!collapsed && (
                <span className="text-[12px] text-zinc-400 tabular-nums shrink-0">
                  {counts.localMods}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('canvas-presets')}
              title={collapsed ? `Canvas 预设 (${counts.presets})` : undefined}
              className={navBtnClass('canvas-presets')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Palette className={iconClass('canvas-presets')} />
                {!collapsed && <span className="text-[13px] truncate">Canvas 预设</span>}
              </div>
              {!collapsed && (
                <span className="text-[12px] text-zinc-400 tabular-nums shrink-0">
                  {counts.presets}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('saves')}
              title={collapsed ? `游戏存档 (${counts.saves})` : undefined}
              className={navBtnClass('saves')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <HardDrive className={iconClass('saves')} />
                {!collapsed && <span className="text-[13px] truncate">游戏存档</span>}
              </div>
              {!collapsed && (
                <span className="text-[12px] text-zinc-400 tabular-nums shrink-0">
                  {counts.saves}
                </span>
              )}
            </button>
          </div>

          {/* 分组：维护与方案 */}
          <div className="flex flex-col gap-0.5">
            {!collapsed && (
              <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-400">维护与方案</div>
            )}
            <button
              type="button"
              onClick={() => onSelectTab('missing')}
              title={collapsed ? `缺失补齐 (${counts.missing})` : undefined}
              className={`${navBtnClass('missing')} relative`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <SearchCheck className={iconClass('missing')} />
                {!collapsed && <span className="text-[13px] truncate">缺失补齐</span>}
              </div>
              {!collapsed && counts.missing > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600 text-[11px] font-medium tabular-nums shrink-0">
                  {counts.missing}
                </span>
              )}
              {collapsed && counts.missing > 0 && (
                <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-rose-500" />
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('profiles')}
              title={collapsed ? `Mod 配置集 (${counts.profiles})` : undefined}
              className={navBtnClass('profiles')}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Layers className={iconClass('profiles')} />
                {!collapsed && <span className="text-[13px] truncate">Mod 配置集</span>}
              </div>
              {!collapsed && (
                <span className="text-[12px] text-zinc-400 tabular-nums shrink-0">
                  {counts.profiles}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => onSelectTab('backup-repair')}
              title={collapsed ? '备份与修复' : undefined}
              className={`${navBtnClass('backup-repair')} relative`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <ShieldCheck className={iconClass('backup-repair')} />
                {!collapsed && <span className="text-[13px] truncate">备份与修复</span>}
              </div>
              {!collapsed && counts.repairCount > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 text-[11px] font-medium shrink-0">
                  待修复
                </span>
              )}
              {collapsed && counts.repairCount > 0 && (
                <span className="absolute top-1.5 right-2 w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          </div>

          {/* 分组：关于项目 */}
          <div className="flex flex-col gap-0.5">
            {!collapsed && (
              <div className="px-2.5 mb-1 text-[11px] font-medium text-zinc-400">关于项目</div>
            )}
            <a
              href="https://github.com/mason11112222/ZOIKit"
              target="_blank"
              rel="noopener noreferrer"
              title={collapsed ? 'GitHub 仓库' : undefined}
              className={`group flex items-center ${
                collapsed ? 'justify-center px-2 py-2' : 'justify-between px-2.5 py-1.5'
              } rounded-lg text-zinc-600 hover:bg-zinc-200/50 hover:text-zinc-900 transition-colors`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <svg
                  aria-hidden="true"
                  className="w-[17px] h-[17px] text-zinc-400 group-hover:text-zinc-700 transition-colors shrink-0"
                  fill="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    clipRule="evenodd"
                    d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                    fillRule="evenodd"
                  />
                </svg>
                {!collapsed && <span className="text-[13px] truncate">GitHub 仓库</span>}
              </div>
              {!collapsed && (
                <ExternalLink className="w-3.5 h-3.5 text-zinc-300 opacity-0 group-hover:opacity-100 group-hover:text-zinc-500 transition-all shrink-0" />
              )}
            </a>
          </div>
        </nav>
      </div>

      {/* 底部固定区 */}
      <div className={`py-3 flex flex-col gap-2 bg-[#FAFAFA] ${collapsed ? 'px-2.5' : 'px-3.5'}`}>
        {collapsed ? (
          <button
            type="button"
            disabled={watcherBusy}
            onClick={onToggleWatcher}
            title={`游戏${gameRunning ? '运行中' : '未运行'} · 下载目录${watcherRunning ? '监听中' : '未监听'}（点击切换监听）`}
            className="w-full h-8 rounded-lg bg-white border border-zinc-200/80 flex items-center justify-center gap-1 hover:border-zinc-300 transition-colors"
          >
            <FolderSync className={`w-3.5 h-3.5 ${watcherRunning ? 'text-emerald-600' : 'text-zinc-400'}`} />
          </button>
        ) : (
          <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-zinc-200/80 text-[11px] text-zinc-500">
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  gameRunning ? 'bg-amber-500' : 'bg-zinc-300'
                }`}
              />
              <span className={gameRunning ? 'text-amber-700 font-medium truncate' : 'truncate'}>
                {gameRunning ? '游戏运行中' : '游戏未运行'}
              </span>
            </div>
            <span className="text-zinc-200">|</span>
            <button
              type="button"
              disabled={watcherBusy}
              onClick={onToggleWatcher}
              title="点击快捷开关 Downloads 目录监听"
              className="flex items-center gap-1.5 hover:text-zinc-900 transition-colors disabled:opacity-50 shrink-0"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  watcherRunning ? 'bg-emerald-500' : 'bg-zinc-300'
                }`}
              />
              <span className={watcherRunning ? 'text-zinc-700 font-medium' : 'text-zinc-500'}>
                {watcherRunning ? '监听中' : '未监听'}
              </span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => onSelectTab('settings')}
          title={collapsed ? '设置' : undefined}
          className={navBtnClass('settings')}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Settings className={iconClass('settings')} />
            {!collapsed && <span className="text-[13px] truncate">设置</span>}
          </div>
        </button>
      </div>
    </aside>
  );
}
