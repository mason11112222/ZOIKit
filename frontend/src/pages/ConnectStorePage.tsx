import { ExternalLink, Layers, Shirt, Sparkles } from 'lucide-react';
import type { NavTab } from '../types';

const CONNECT_INZOI_URL = 'https://connect.clo-set.com/zh/gamewear/inzoi/contest';

interface ConnectStorePageProps {
  onNavigate: (tab: NavTab) => void;
}

export function ConnectStorePage({ onNavigate }: ConnectStorePageProps) {
  return (
    <div className="px-8 py-10">
      <div className="max-w-[780px] mx-auto bg-white border border-zinc-200/90 rounded-2xl p-8 flex flex-col gap-6">
        <div className="flex items-start gap-4">
          <div className="w-12 h-12 rounded-xl bg-zinc-100 flex items-center justify-center shrink-0 text-zinc-900">
            <Shirt className="w-6 h-6" />
          </div>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-[18px] font-semibold text-zinc-900">
                CLO-SET Connect · inZOI 服装专区
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[11px] font-medium">
                Phase 4 之后规划
              </span>
            </div>
            <p className="text-[13px] text-zinc-600 leading-relaxed">
              此入口已为官方合作数字服装平台{' '}
              <span className="font-mono text-zinc-800">connect.clo-set.com</span> 的 inZOI
              Gamewear / 服装大赛页面预留。待 Phase 4 Electron 桌面端完成后，将接入内嵌浏览与服装资产一键归档能力。
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Sparkles className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">官方服装与设计大赛</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              浏览 CLO-SET Connect 平台面向 inZOI 推出的高精度服装作品与官方大赛精选。
            </p>
          </div>
          <div className="p-4 rounded-xl bg-[#FAFAFA] border border-zinc-200/80 space-y-1.5">
            <Layers className="w-4 h-4 text-zinc-700" />
            <div className="text-[13px] font-semibold text-zinc-900">后续桌面端深度集成</div>
            <p className="text-[12px] text-zinc-500 leading-relaxed">
              将在 Phase 4 之后支持内置标签页浏览、下载自动拦截及与安全库联动管理。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 pt-2 border-t border-zinc-100">
          <a
            href={CONNECT_INZOI_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <span>在外部浏览器打开 Connect inZOI 专区</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button
            type="button"
            onClick={() => onNavigate('curseforge')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            浏览 CurseForge 商店
          </button>
          <button
            type="button"
            onClick={() => onNavigate('canvas-presets')}
            className="h-9 px-4 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors"
          >
            返回本地预设
          </button>
        </div>
      </div>
    </div>
  );
}
