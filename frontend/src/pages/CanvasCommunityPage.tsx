import { ExternalLink, Globe, Layers, Palette, Sparkles } from 'lucide-react';
import type { NavTab } from '../types';

interface CanvasCommunityPageProps {
  presetsCount: number;
  onNavigate: (tab: NavTab) => void;
}

export function CanvasCommunityPage({ presetsCount, onNavigate }: CanvasCommunityPageProps) {
  return (
    <div className="px-8 py-10">
      <div className="max-w-[780px] mx-auto bg-white border border-zinc-200/90 rounded-2xl p-8 flex flex-col gap-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-zinc-100 flex items-center justify-center shrink-0 text-zinc-900">
            <Globe className="w-6 h-6" />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[18px] font-semibold text-zinc-900">
                Canvas 社区内置浏览器（桌面端专属能力）
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                Phase 4 Electron 桌面版
              </span>
            </div>
            <p className="text-[13px] text-zinc-600 leading-relaxed">
              当前运行在 Web 管理面板模式。在即将推出的 ZOIKit 独立桌面端中，此标签页将直接内嵌官方{' '}
              <span className="font-mono text-zinc-800">canvas.playinzoi.com</span>{' '}
              社区视图，支持持久化登录态、实时嗅探作品前置模组并在右侧伴随栏一键补齐全部缺失依赖。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Sparkles className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">实时前置嗅探</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              打开任意作品页即可自动比对本地安全库，列出已安装与缺失前置清单。
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Layers className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">下载拦截直通安全库</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              点击网页下载自动拦截入库安全库并完成防清空部署，无需手动解压。
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Palette className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">本地预设已就绪</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed tabular-nums">
              已扫描到本地 {presetsCount} 套 Canvas 预设，可先在「Canvas 预设」页检查缺失。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-zinc-100">
          <a
            href="https://canvas.playinzoi.com"
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <span>在外部浏览器打开 Canvas 社区</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onNavigate('canvas-presets')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            查看本地 Canvas 预设 ({presetsCount})
          </button>
          <button
            type="button"
            onClick={() => onNavigate('curseforge')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            浏览 CurseForge 商店
          </button>
        </div>
      </div>
    </div>
  );
}
