import { ExternalLink, Eye, EyeOff, HelpCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as api from '../api';
import { ToggleSwitch } from '../components/ConfirmDialog';
import { openExternalUrl } from '../desktop';
import { version } from '../../package.json';
import type {
  DeployMode,
  PathsStatus,
  SaveRecord,
  SettingsPublic,
  SettingsUpdate,
  UpdateCheckResult,
} from '../types';

interface SettingsPageProps {
  settings: SettingsPublic | null;
  paths: PathsStatus | null;
  saves: SaveRecord[];
  busyAction: string | null;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  onCheckUpdate: () => void;
  onSaveSettings: (patch: SettingsUpdate) => Promise<void>;
  onNotify: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

interface FormState {
  inzoi_docs: string;
  cfcore_dir: string;
  paks_mods_dir: string;
  vault_dir: string;
  deploy_mode: DeployMode;
  main_save_id: string;
  cf_api_key: string;
  canvas_sniffer_logging: boolean;
  watcher_enabled: boolean;
  downloads_dir: string;
  game_executable: string;
  prelaunch_check_enabled: boolean;
  orphan_mod_alerts: boolean;
  lock_writes_when_running: boolean;
}

const SECTIONS = [
  { id: 'section-paths', label: '目录与路径' },
  { id: 'section-api', label: 'CurseForge API' },
  { id: 'section-download', label: '下载与监听' },
  { id: 'section-safety', label: '启动与安全' },
  { id: 'section-about', label: '关于与更新' },
] as const;

function formFromSettings(s: SettingsPublic): FormState {
  return {
    inzoi_docs: s.inzoi_docs,
    cfcore_dir: s.cfcore_dir,
    paks_mods_dir: s.paks_mods_dir,
    vault_dir: s.vault_dir,
    deploy_mode: s.deploy_mode,
    main_save_id: s.main_save_id,
    cf_api_key: '',
    canvas_sniffer_logging: Boolean(s.canvas_sniffer_logging),
    watcher_enabled: s.watcher_enabled,
    downloads_dir: s.downloads_dir,
    game_executable: s.game_executable || '',
    prelaunch_check_enabled: s.prelaunch_check_enabled,
    orphan_mod_alerts: s.orphan_mod_alerts ?? true,
    lock_writes_when_running: s.lock_writes_when_running,
  };
}

export function SettingsPage({
  settings,
  paths,
  saves,
  busyAction,
  updateInfo,
  checkingUpdate,
  onCheckUpdate,
  onSaveSettings,
  onNotify,
}: SettingsPageProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const clickLockUntilRef = useRef(0);
  const [activeAnchor, setActiveAnchor] = useState<string>('section-paths');
  const [form, setForm] = useState<FormState | null>(
    settings ? formFromSettings(settings) : null,
  );
  const [clearApiKey, setClearApiKey] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    if (settings) {
      setForm(formFromSettings(settings));
      setClearApiKey(false);
    }
  }, [settings]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || !form) return;

    let scrollParent: HTMLElement | Window = window;
    let node: HTMLElement | null = root.parentElement;
    while (node) {
      const style = window.getComputedStyle(node);
      if (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
        scrollParent = node;
        break;
      }
      node = node.parentElement;
    }

    const updateActive = () => {
      if (Date.now() < clickLockUntilRef.current) return;
      const sections = SECTIONS.map((a) => ({
        id: a.id,
        el: document.getElementById(a.id),
      })).filter((item): item is { id: (typeof SECTIONS)[number]['id']; el: HTMLElement } => item.el !== null);
      if (sections.length === 0) return;

      const isWindow = scrollParent === window;
      const containerTop = isWindow ? 0 : (scrollParent as HTMLElement).getBoundingClientRect().top;
      const atBottom = isWindow
        ? window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 8
        : (scrollParent as HTMLElement).scrollTop + (scrollParent as HTMLElement).clientHeight >=
          (scrollParent as HTMLElement).scrollHeight - 8;

      if (atBottom) {
        setActiveAnchor(sections[sections.length - 1].id);
        return;
      }

      const threshold = 96;
      let current: string = sections[0].id;
      for (const item of sections) {
        const offsetTop = item.el.getBoundingClientRect().top - containerTop;
        if (offsetTop <= threshold) {
          current = item.id;
        } else {
          break;
        }
      }
      setActiveAnchor(current);
    };

    updateActive();
    scrollParent.addEventListener('scroll', updateActive, { passive: true });
    window.addEventListener('resize', updateActive, { passive: true });
    return () => {
      scrollParent.removeEventListener('scroll', updateActive);
      window.removeEventListener('resize', updateActive);
    };
  }, [form !== null]);

  const modifiedCount = useMemo(() => {
    if (!settings || !form) return 0;
    let count = 0;
    if (form.inzoi_docs !== settings.inzoi_docs) count++;
    if (form.cfcore_dir !== settings.cfcore_dir) count++;
    if (form.paks_mods_dir !== settings.paks_mods_dir) count++;
    if (form.vault_dir !== settings.vault_dir) count++;
    if (form.deploy_mode !== settings.deploy_mode) count++;
    if (form.main_save_id !== settings.main_save_id) count++;
    if (form.cf_api_key.trim() !== '' || clearApiKey) count++;
    if (form.canvas_sniffer_logging !== Boolean(settings.canvas_sniffer_logging)) count++;
    if (form.watcher_enabled !== settings.watcher_enabled) count++;
    if (form.downloads_dir !== settings.downloads_dir) count++;
    if (form.game_executable !== (settings.game_executable || '')) count++;
    if (form.prelaunch_check_enabled !== settings.prelaunch_check_enabled) count++;
    if (form.orphan_mod_alerts !== (settings.orphan_mod_alerts ?? true)) count++;
    if (form.lock_writes_when_running !== settings.lock_writes_when_running) count++;
    return count;
  }, [settings, form, clearApiKey]);

  if (!settings || !form) {
    return (
      <div className="px-8 py-12 text-center text-[13px] text-zinc-400">正在加载设置...</div>
    );
  }

  const handleTestConnection = async () => {
    setTestingApi(true);
    setTestResult(null);
    try {
      if (form.cf_api_key.trim()) {
        await onSaveSettings({ cf_api_key: form.cf_api_key.trim() });
      }
      const res = await api.testCurseForgeConnection();
      setTestResult({ ok: res.ok, message: res.message });
      onNotify(res.message, res.ok ? 'success' : 'error');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '连接测试失败';
      setTestResult({ ok: false, message: msg });
      onNotify(msg, 'error');
    } finally {
      setTestingApi(false);
    }
  };

  const handleSave = async () => {
    const patch: SettingsUpdate = {
      inzoi_docs: form.inzoi_docs,
      cfcore_dir: form.cfcore_dir,
      paks_mods_dir: form.paks_mods_dir,
      vault_dir: form.vault_dir,
      deploy_mode: form.deploy_mode,
      main_save_id: form.main_save_id,
      canvas_sniffer_logging: form.canvas_sniffer_logging,
      watcher_enabled: form.watcher_enabled,
      downloads_dir: form.downloads_dir,
      game_executable: form.game_executable,
      prelaunch_check_enabled: form.prelaunch_check_enabled,
      orphan_mod_alerts: form.orphan_mod_alerts,
      lock_writes_when_running: form.lock_writes_when_running,
    };
    if (clearApiKey) {
      patch.cf_api_key = '';
    } else if (form.cf_api_key.trim()) {
      patch.cf_api_key = form.cf_api_key.trim();
    }
    await onSaveSettings(patch);
  };

  const handleReset = () => {
    setForm(formFromSettings(settings));
    setClearApiKey(false);
    setTestResult(null);
  };

  return (
    <div ref={containerRef} className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto flex items-start gap-8">
        {/* 左侧页内锚点导航 (~180px) */}
        <aside className="hidden md:flex w-[180px] shrink-0 sticky top-6 flex-col gap-1">
          {SECTIONS.map((anchor) => {
            const active = activeAnchor === anchor.id;
            return (
              <a
                key={anchor.id}
                href={`#${anchor.id}`}
                onClick={(e) => {
                  e.preventDefault();
                  clickLockUntilRef.current = Date.now() + 400;
                  setActiveAnchor(anchor.id);
                  document.getElementById(anchor.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }}
                className={`px-3 py-2 rounded-xl text-[13px] transition-colors ${
                  active
                    ? 'bg-zinc-200/70 text-zinc-900 font-semibold'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
                }`}
              >
                {anchor.label}
              </a>
            );
          })}
        </aside>

        {/* 右侧设置表单列 */}
        <div className="flex-1 flex flex-col gap-5 min-w-0">
          {/* 卡片 1：目录与路径 */}
          <section
            id="section-paths"
            className="bg-white border border-zinc-200/90 rounded-xl p-5 flex flex-col gap-4"
          >
            <div className="pb-3 border-b border-zinc-100">
              <h2 className="text-[14px] font-semibold text-zinc-900">目录与路径</h2>
            </div>

            {/* inZOI 用户文档目录 */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-medium text-zinc-900">inZOI 用户文档目录</label>
                {paths && (
                  <span
                    className={`flex items-center gap-1.5 text-[12px] font-medium ${
                      paths.docs_exists ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        paths.docs_exists ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                    />
                    <span>{paths.docs_exists ? '路径有效' : '目录不存在'}</span>
                  </span>
                )}
              </div>
              <input
                type="text"
                value={form.inzoi_docs}
                title={form.inzoi_docs}
                onChange={(e) => setForm({ ...form, inzoi_docs: e.target.value })}
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>

            {/* 游戏官方模组索引目录 */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-medium text-zinc-900">
                  游戏官方模组索引目录（诊断）
                </label>
                {paths && (
                  <span
                    className={`flex items-center gap-1.5 text-[12px] font-medium ${
                      paths.cfcore_exists ? 'text-emerald-700' : 'text-zinc-400'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        paths.cfcore_exists ? 'bg-emerald-500' : 'bg-zinc-300'
                      }`}
                    />
                    <span>{paths.cfcore_exists ? '路径有效' : '未检测到'}</span>
                  </span>
                )}
              </div>
              <input
                type="text"
                value={form.cfcore_dir}
                title={form.cfcore_dir}
                onChange={(e) => setForm({ ...form, cfcore_dir: e.target.value })}
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>

            {/* 游戏 ~mods 目录 */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[13px] font-medium text-zinc-900">
                  游戏 ~mods 目录（独立 .pak 模组）
                </label>
                {paths && (
                  <span
                    className={`flex items-center gap-1.5 text-[12px] font-medium ${
                      paths.paks_exists ? 'text-emerald-700' : 'text-zinc-400'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        paths.paks_exists ? 'bg-emerald-500' : 'bg-zinc-300'
                      }`}
                    />
                    <span>{paths.paks_exists ? '路径有效' : '未检测到'}</span>
                  </span>
                )}
              </div>
              <input
                type="text"
                value={form.paks_mods_dir}
                title={form.paks_mods_dir}
                onChange={(e) => setForm({ ...form, paks_mods_dir: e.target.value })}
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>

            {/* 安全库本地存储路径 */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-zinc-900">安全库本地存储路径</label>
              <input
                type="text"
                value={form.vault_dir}
                title={form.vault_dir || settings.resolved_vault_dir}
                onChange={(e) => setForm({ ...form, vault_dir: e.target.value })}
                placeholder={`默认：${settings.resolved_vault_dir}`}
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>

            {/* 主存档选择 */}
            {saves.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <label className="text-[13px] font-medium text-zinc-900">主存档标识</label>
                <select
                  value={form.main_save_id}
                  onChange={(e) => setForm({ ...form, main_save_id: e.target.value })}
                  className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 focus:outline-none focus:border-zinc-900"
                >
                  {saves.map((s) => (
                    <option key={s.save_id} value={s.save_id}>
                      {s.save_id} ({s.mod_count} 模组)
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* 安全库部署模式 */}
            <div className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center gap-1.5">
                <label className="text-[13px] font-medium text-zinc-900">安全库防清空部署模式</label>
                {/* 部署模式说明问号悬浮卡 */}
                <div className="relative group inline-flex items-center">
                  <button
                    type="button"
                    aria-label="查看安全库防清空部署模式说明"
                    className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
                  >
                    <HelpCircle className="w-4 h-4" />
                  </button>
                  <div className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-2 z-30 w-[360px] rounded-xl bg-white border border-zinc-200/90 shadow-lg p-3.5 text-[12px] text-zinc-600 space-y-2.5">
                    <div className="font-semibold text-zinc-900">防清空部署模式说明</div>
                    <div className="space-y-2 leading-relaxed">
                      <div className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                        <div>
                          <span className="font-medium text-zinc-900">Junction 目录映射（推荐）：</span>
                          通过 Windows NTFS 目录联接将安全库直接映射到游戏独立模组目录，几乎不占双倍空间、部署秒级完成；要求安全库与游戏目录均位于本地 NTFS 磁盘（不支持部分非 NTFS 移动盘或网络共享盘）。
                        </div>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-400 mt-1.5 shrink-0" />
                        <div>
                          <span className="font-medium text-zinc-900">文件复制：</span>
                          将安全库原件完整复制一份到游戏独立模组目录，兼容所有文件系统（含 exFAT、移动硬盘、网络共享盘等），但会占用双倍磁盘空间且大模组部署更耗时。
                        </div>
                      </div>
                    </div>
                    <div className="text-[11px] text-zinc-400 pt-2 border-t border-zinc-100 leading-relaxed">
                      两种模式均部署至防清空独立目录，游戏内清理校验不会误删，且安全库原件始终保留。
                    </div>
                  </div>
                </div>
              </div>
              <div
                className="inline-flex p-1 rounded-full bg-zinc-100 border border-zinc-200/80 w-fit"
                role="group"
              >
                <button
                  type="button"
                  onClick={() => setForm({ ...form, deploy_mode: 'junction' })}
                  className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-colors ${
                    form.deploy_mode === 'junction'
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Junction 目录映射
                </button>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, deploy_mode: 'copy' })}
                  className={`px-3.5 py-1.5 rounded-full text-[12px] font-medium transition-colors ${
                    form.deploy_mode === 'copy'
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  文件复制
                </button>
              </div>
            </div>
          </section>

          {/* 卡片 2：CurseForge API */}
          <section
            id="section-api"
            className="bg-white border border-zinc-200/90 rounded-xl p-5 flex flex-col gap-4"
          >
            <div className="pb-3 border-b border-zinc-100">
              <h2 className="text-[14px] font-semibold text-zinc-900">CurseForge API</h2>
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5">
                  <label className="text-[13px] font-medium text-zinc-900">CurseForge API Key</label>
                  {/* API Key 获取方法问号悬浮卡 */}
                  <div className="relative group inline-flex items-center">
                    <button
                      type="button"
                      aria-label="查看 CurseForge API Key 获取方法"
                      className="w-6 h-6 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100 transition-colors"
                    >
                      <HelpCircle className="w-4 h-4" />
                    </button>
                    <div className="pointer-events-none opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0 transition-all duration-150 absolute left-1/2 -translate-x-1/2 top-full mt-2 z-30 w-[380px] rounded-xl bg-white border border-zinc-200/90 shadow-lg p-3.5 text-[12px] text-zinc-600 space-y-2.5">
                      <div className="font-semibold text-zinc-900">如何免费获取 CurseForge API Key</div>
                      <ol className="space-y-1.5 leading-relaxed list-decimal list-inside marker:text-zinc-400 marker:font-medium">
                        <li>
                          访问 <span className="font-mono text-zinc-900">console.curseforge.com</span>，使用 Google、Overwolf 或 Twitch 账号登录。
                        </li>
                        <li>
                          首次进入按提示创建一个组织（Organization，名称可随意填写）。
                        </li>
                        <li>
                          在左侧菜单打开 <span className="font-medium text-zinc-900">API Keys</span>，复制生成的密钥（通常以 <span className="font-mono text-zinc-900">$2a$10$</span> 开头）。
                        </li>
                        <li>
                          粘贴到下方输入框，点击「测试连通性」验证通过后保存设置即可。
                        </li>
                      </ol>
                      <div className="text-[11px] text-zinc-400 pt-2 border-t border-zinc-100 leading-relaxed">
                        密钥仅保存在本机，用于访问 CurseForge 官方 API 浏览商店、解析模组名称与封面。
                      </div>
                    </div>
                  </div>
                </div>
                <span
                  className={`flex items-center gap-1.5 text-[12px] font-medium ${
                    testResult
                      ? testResult.ok
                        ? 'text-emerald-700'
                        : 'text-rose-600'
                      : settings.cf_api_key_configured
                        ? 'text-emerald-700'
                        : 'text-zinc-400'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      testResult
                        ? testResult.ok
                          ? 'bg-emerald-500'
                          : 'bg-rose-500'
                        : settings.cf_api_key_configured
                          ? 'bg-emerald-500'
                          : 'bg-zinc-300'
                    }`}
                  />
                  <span>
                    {testResult
                      ? testResult.message
                      : settings.cf_api_key_configured
                        ? `已配置 (${settings.cf_api_key_masked})`
                        : '尚未配置'}
                  </span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showApiKey ? 'text' : 'password'}
                    value={form.cf_api_key}
                    onChange={(e) => {
                      setClearApiKey(false);
                      setForm({ ...form, cf_api_key: e.target.value });
                    }}
                    placeholder={
                      settings.cf_api_key_configured
                        ? `已保存 ${settings.cf_api_key_masked}（输入新 Key 以替换）`
                        : '粘贴 CurseForge API Key...'
                    }
                    className="w-full h-[34px] pl-3 pr-9 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowApiKey((v) => !v)}
                    title="显示/隐藏 API Key"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-800"
                  >
                    {showApiKey ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  disabled={testingApi || busyAction !== null}
                  onClick={() => void handleTestConnection()}
                  className="h-8 px-3.5 rounded-full bg-white border border-zinc-200/90 text-[12px] font-medium text-zinc-800 hover:bg-zinc-100 transition-colors shrink-0 disabled:opacity-50"
                >
                  {testingApi ? '测试中...' : '测试连通性'}
                </button>
                {settings.cf_api_key_configured && (
                  <button
                    type="button"
                    onClick={() => {
                      setClearApiKey(true);
                      setForm({ ...form, cf_api_key: '' });
                    }}
                    className="h-8 px-3 rounded-full bg-white border border-zinc-200/90 text-[12px] text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
                  >
                    清除
                  </button>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap pt-0.5 text-[11px] text-zinc-500">
                <span>免费申请并仅保存在本机，用于商店浏览、模组元数据与缺失依赖解析。</span>
                <a
                  href="https://console.curseforge.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-900 font-medium shrink-0 transition-colors"
                >
                  <span>前往 CurseForge 控制台获取</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </section>

          {/* 卡片 3：下载与监听 */}
          <section
            id="section-download"
            className="bg-white border border-zinc-200/90 rounded-xl p-5 flex flex-col gap-4"
          >
            <div className="pb-3 border-b border-zinc-100">
              <h2 className="text-[14px] font-semibold text-zinc-900">下载与监听</h2>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[13px] font-medium text-zinc-900">Canvas 嗅探诊断日志</p>
                <p className="mt-1 text-xs text-zinc-500">默认关闭。仅在排查 Canvas 作品前置识别异常时开启，开启后记录脱敏诊断日志并在「作品助手」底部显示复制入口。</p>
              </div>
              <ToggleSwitch
                checked={form.canvas_sniffer_logging}
                onChange={(next) => setForm({ ...form, canvas_sniffer_logging: next })}
                ariaLabel="Canvas 嗅探诊断日志"
              />
            </div>

            <div className="pt-3 border-t border-zinc-100 flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-medium text-zinc-900">
                  Downloads 目录自动监听
                </span>
                <ToggleSwitch
                  checked={form.watcher_enabled}
                  onChange={(next) => setForm({ ...form, watcher_enabled: next })}
                  ariaLabel="切换 Downloads 目录自动监听"
                />
              </div>
              <input
                type="text"
                value={form.downloads_dir}
                title={form.downloads_dir || settings.resolved_downloads_dir}
                onChange={(e) => setForm({ ...form, downloads_dir: e.target.value })}
                placeholder={`默认：${settings.resolved_downloads_dir}`}
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
              />
              <p className="text-[12px] text-zinc-500">
                自动识别手动下载的 Patreon 或社区 .zip 与 .pak 模组包并备份至安全库。
              </p>
            </div>
          </section>

          {/* 卡片 4：启动与安全 */}
          <section
            id="section-safety"
            className="bg-white border border-zinc-200/90 rounded-xl p-5 flex flex-col gap-4"
          >
            <div className="pb-3 border-b border-zinc-100">
              <h2 className="text-[14px] font-semibold text-zinc-900">启动与安全</h2>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-zinc-900">
                  启动 inZOI 前自动检查安全库待修复项
                </span>
                <span className="text-[12px] text-zinc-500">
                  若存在丢失部署，弹出「修复并启动」预检确认。
                </span>
              </div>
              <ToggleSwitch
                checked={form.prelaunch_check_enabled}
                onChange={(next) => setForm({ ...form, prelaunch_check_enabled: next })}
                ariaLabel="启动前自动检查安全库"
              />
            </div>

            <div className="pt-3 border-t border-zinc-100 flex items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-zinc-900">零引用模组提醒</span>
                <span className="text-[12px] text-zinc-500">
                  开启时在总览页展示零引用模组数量提醒；关闭后隐藏提醒，仍可在「备份与修复」页手动查看与清理。
                </span>
              </div>
              <ToggleSwitch
                checked={form.orphan_mod_alerts}
                onChange={(next) => setForm({ ...form, orphan_mod_alerts: next })}
                ariaLabel="零引用模组提醒"
              />
            </div>

            <div className="pt-3 border-t border-zinc-100 flex items-center justify-between gap-4">
              <div className="flex flex-col gap-0.5">
                <span className="text-[13px] font-medium text-zinc-900">
                  游戏运行时锁定高风险写盘操作
                </span>
                <span className="text-[12px] text-zinc-500">
                  检测到 inZOI-Win64-Shipping.exe 运行时触发二次确认。
                </span>
              </div>
              <ToggleSwitch
                checked={form.lock_writes_when_running}
                onChange={(next) => setForm({ ...form, lock_writes_when_running: next })}
                ariaLabel="游戏运行时锁定高风险写盘"
              />
            </div>

            <div className="pt-3 border-t border-zinc-100 flex flex-col gap-1.5">
              <label className="text-[13px] font-medium text-zinc-900">
                自定义游戏启动程序（可选）
              </label>
              <input
                type="text"
                value={form.game_executable}
                title={form.game_executable}
                onChange={(e) => setForm({ ...form, game_executable: e.target.value })}
                placeholder="留空则默认通过 Steam (steam://run/2456740) 启动"
                className="w-full h-[34px] px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 font-mono placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
              />
            </div>
          </section>

          <section id="section-about" className="flex flex-col gap-4 rounded-xl border border-zinc-200/90 bg-white p-5">
            <h2 className="border-b border-zinc-100 pb-3 text-[14px] font-semibold text-zinc-900">关于与更新</h2>
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 tabular-nums">
                <p className="text-[13px] font-medium text-zinc-900">ZOIKit v{updateInfo?.current_version ?? version}</p>
                <p className="text-[12px] text-zinc-500" aria-live="polite">
                  {updateInfo?.error ?? (updateInfo?.has_update
                    ? `最新版本 v${updateInfo.latest_version}`
                    : updateInfo?.latest_version ? '当前已是最新版本' : '尚未获取最新版本信息')}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={checkingUpdate} onClick={onCheckUpdate}
                  className="h-8 rounded-full border border-zinc-200/90 px-3.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50">
                  {checkingUpdate ? '正在检查…' : '检查更新'}
                </button>
                <button type="button" onClick={() => void openExternalUrl(api.GITHUB_RELEASES_PAGE)
                  .catch(() => onNotify('无法打开 GitHub Releases', 'error'))}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full border border-zinc-200/90 px-3.5 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100">
                  <ExternalLink size={14} /> 前往 GitHub Releases
                </button>
              </div>
            </div>
          </section>

          {/* 底部保存操作行 */}
          <div className="flex items-center justify-between pt-1 pb-6 gap-4">
            <div className="text-[13px]">
              {modifiedCount > 0 ? (
                <span className="flex items-center gap-2 text-amber-700 font-medium tabular-nums">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>已修改 {modifiedCount} 项设置，尚未保存</span>
                </span>
              ) : (
                <span className="text-zinc-400">所有设置均已保存</span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={modifiedCount === 0 || busyAction !== null}
                onClick={handleReset}
                className="h-8 px-4 rounded-full bg-white border border-zinc-200/90 text-[12px] font-medium text-zinc-700 hover:bg-zinc-100 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                撤销修改
              </button>
              <button
                type="button"
                disabled={modifiedCount === 0 || busyAction !== null}
                onClick={() => void handleSave()}
                className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors disabled:bg-zinc-200 disabled:text-zinc-400 disabled:hover:bg-zinc-200 disabled:cursor-not-allowed"
              >
                {busyAction === 'save-settings' ? '保存中...' : '保存设置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
