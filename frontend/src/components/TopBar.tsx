import { AlertTriangle, Download, Play, RefreshCw } from 'lucide-react';
import type { DownloadStatusResponse, NavTab } from '../types';

const TAB_TITLES: Record<NavTab, string> = {
  overview: '总览',
  'canvas-community': 'Canvas 社区',
  curseforge: 'CurseForge 商店',
  connect: 'Connect 服装',
  'local-mods': '本地模组',
  'canvas-presets': 'Canvas 预设',
  saves: '游戏存档',
  missing: '缺失补齐',
  profiles: 'Mod 配置集',
  'backup-repair': '备份与修复',
  settings: '设置',
};

interface TopBarProps {
  activeTab: NavTab;
  scanning: boolean;
  launching: boolean;
  gameRunning: boolean;
  downloadStatus: DownloadStatusResponse | null;
  onRescan: () => void;
  onLaunchGame: () => void;
  onOpenMissing: () => void;
  updateVersion?: string | null;
  onOpenUpdate: () => void;
}

export function TopBar({
  activeTab,
  scanning,
  launching,
  gameRunning,
  downloadStatus,
  onRescan,
  onLaunchGame,
  onOpenMissing,
  updateVersion,
  onOpenUpdate,
}: TopBarProps) {
  const batch = downloadStatus?.batch;
  const activeDownload = Boolean(downloadStatus?.running && batch);

  return (
    <header className="sticky top-0 w-full h-[64px] bg-[#FAFAFA] px-7 flex items-center justify-between shrink-0 z-20">
      <div className="flex items-center gap-3 min-w-0">
        <h1 className="text-[18px] font-semibold tracking-tight text-zinc-900 truncate">
          {TAB_TITLES[activeTab]}
        </h1>
        {gameRunning && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 text-[11px] font-medium">
            <AlertTriangle className="w-3 h-3 text-amber-600" />
            inZOI 运行中 · 高风险写盘需二次确认
          </span>
        )}
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {updateVersion && (
          <button type="button" onClick={onOpenUpdate}
            className="h-8 rounded-full border border-zinc-200/90 bg-white px-3 text-[12px] font-medium text-zinc-700 tabular-nums hover:bg-zinc-100">
            发现新版本 v{updateVersion}
          </button>
        )}
        {activeDownload && batch && (
          <button
            type="button"
            onClick={onOpenMissing}
            className="h-[32px] px-3 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300 flex items-center gap-1.5 text-[12px] font-medium transition-colors tabular-nums"
          >
            <Download className="w-3.5 h-3.5 text-emerald-600 animate-pulse" />
            <span>
              下载中 {batch.completed}/{batch.total}
            </span>
          </button>
        )}

        <button
          type="button"
          disabled={scanning}
          onClick={onRescan}
          className="h-[32px] px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-50 hover:border-zinc-300 shadow-[0_1px_2px_rgba(0,0,0,0.02)] flex items-center gap-1.5 text-[12px] font-medium transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-zinc-500 ${scanning ? 'animate-spin' : ''}`} />
          <span>{scanning ? '扫描中...' : '重新扫描'}</span>
        </button>

        <button
          type="button"
          disabled={launching}
          onClick={onLaunchGame}
          className="h-[32px] px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white flex items-center gap-1.5 text-[12px] font-medium transition-colors disabled:opacity-60"
        >
          <Play className="w-3.5 h-3.5 fill-current" />
          <span>{launching ? '启动中...' : '启动 inZOI'}</span>
        </button>
      </div>
    </header>
  );
}
