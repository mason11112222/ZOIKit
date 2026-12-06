import { useRef, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { getDesktopApi, openExternalUrl } from '../desktop';
import type { ModRecord, PresetRecord, ScanSnapshot, WatcherStatus } from '../types';

const SUBSCRIBED_KEY = 'zoikit:missing:subscribed-ids';
const BATCH_SIZE = 5;
const BUTTON = 'inline-flex h-8 shrink-0 items-center rounded-full border border-zinc-200 bg-white px-3 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50';
const CARD = 'rounded-xl border border-zinc-200 bg-white';
const FILTERS = [
  ['all', '全部'],
  ['pending', '待订阅'],
  ['subscribed', '已标记订阅'],
] as const;

interface MissingCenterPageProps {
  snapshot: ScanSnapshot;
  watcherStatus: WatcherStatus | null;
  busyAction: string | null;
  onSyncMetadata: () => Promise<void>;
  onOpenCanvasUrl: (url: string) => void;
  onDeletePreset: (preset: PresetRecord) => Promise<void>;
  onToggleWatcher: (enabled: boolean) => Promise<void>;
  onScanWatcherNow: () => Promise<void>;
  onUploadBindMod: (file: File, mod: ModRecord) => Promise<void>;
  onOpenPath: (path: string) => Promise<void>;
}

function readSubscribed(): Set<number> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SUBSCRIBED_KEY) ?? '[]');
    return new Set(Array.isArray(stored) ? stored.filter((id) => Number.isSafeInteger(id) && id > 0) : []);
  } catch {
    return new Set();
  }
}

function subscriptionUrl(mod: ModRecord & { ugc_id: number }): string {
  const fallback = `https://www.curseforge.com/projects/${mod.ugc_id}`;
  if (!mod.cf_url) return fallback;
  try {
    const url = new URL(mod.cf_url);
    return /^https?:$/.test(url.protocol) && /^(?:www\.)?curseforge\.com$/.test(url.hostname)
      && !url.username && !url.password ? url.href : fallback;
  } catch {
    return fallback;
  }
}

function referenceCount(mod: ModRecord) {
  return mod.preset_refs.length + mod.save_refs.length;
}

function pill(active: boolean) {
  return `h-8 rounded-full px-3 text-xs font-medium ${active ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'}`;
}

export function MissingCenterPage({
  snapshot, watcherStatus, busyAction, onSyncMetadata, onOpenCanvasUrl, onDeletePreset,
  onToggleWatcher, onScanWatcherNow, onUploadBindMod, onOpenPath,
}: MissingCenterPageProps) {
  const [view, setView] = useState<'groups' | 'mods'>('groups');
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('all');
  const [subscribed, setSubscribed] = useState(readSubscribed);
  const subscribedRef = useRef(subscribed);
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<PresetRecord | null>(null);
  const [uploadTarget, setUploadTarget] = useState<ModRecord | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const hasCanvasView = Boolean(getDesktopApi()?.canvas);

  const mods = snapshot.mods
    .filter((mod): mod is ModRecord & { ugc_id: number } => mod.presence === 'missing' && mod.ugc_id !== null)
    .sort((a, b) => referenceCount(b) - referenceCount(a) || a.name.localeCompare(b.name));

  const presetMods = new Map<string, ModRecord[]>();
  const saveMods = new Map<string, ModRecord[]>();
  for (const mod of mods) {
    for (const key of mod.preset_refs) presetMods.set(key, [...(presetMods.get(key) ?? []), mod]);
    for (const key of mod.save_refs) saveMods.set(key, [...(saveMods.get(key) ?? []), mod]);
  }
  const groups = [
    ...snapshot.presets.map((preset) => ({
      key: `preset:${preset.preset_key}`, title: preset.title, preset, mods: presetMods.get(preset.preset_key) ?? [],
    })),
    ...snapshot.saves.map((save) => ({
      key: `save:${save.save_id}`, title: save.save_id, preset: null, mods: saveMods.get(save.save_id) ?? [],
    })),
  ].filter((group) => group.mods.length > 0).sort((a, b) => b.mods.length - a.mods.length);
  const shown = mods.filter((mod) => filter === 'all' || subscribed.has(mod.ugc_id) === (filter === 'subscribed'));
  const batch = mods.filter((mod) => !subscribed.has(mod.ugc_id)).slice(0, BATCH_SIZE);
  const subscribedCount = mods.filter((mod) => subscribed.has(mod.ugc_id)).length;

  function toggleSubscribed(id: number, checked: boolean) {
    const next = new Set(subscribedRef.current);
    if (checked) next.add(id);
    else next.delete(id);
    try {
      localStorage.setItem(SUBSCRIBED_KEY, JSON.stringify([...next]));
      subscribedRef.current = next;
      setSubscribed(next);
      setNotice('');
    } catch {
      setNotice('无法保存订阅标记，请检查本地存储权限。');
    }
  }

  async function openSubscription(mod: (typeof mods)[number]) {
    try {
      const url = subscriptionUrl(mod);
      if (getDesktopApi()) {
        await openExternalUrl(url);
      } else {
        const tab = window.open('about:blank', '_blank');
        if (!tab) return false;
        tab.opener = null;
        tab.location.replace(url);
      }
      toggleSubscribed(mod.ugc_id, true);
      return true;
    } catch {
      return false;
    }
  }

  async function openBatch() {
    setOpening(true);
    setNotice('');
    const results: boolean[] = [];
    if (getDesktopApi()) {
      for (const mod of batch) results.push(await openSubscription(mod));
    } else {
      results.push(...await Promise.all(batch.map(openSubscription)));
    }
    const failed = results.filter((opened) => !opened).length;
    setOpening(false);
    if (failed) setNotice(`有 ${failed} 个网页未打开，可重试。`);
  }

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 p-5">
        <section className={`${CARD} space-y-4 p-4`}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-zinc-900">缺失治理与批量订阅中心</h2>
              <p className="mt-1 text-xs tabular-nums text-zinc-600">
                {mods.length} 个缺失模组 · 涉及 {presetMods.size} 个预设、{saveMods.size} 个存档 · {subscribedCount} 个已订阅（待进游戏同步）
              </p>
            </div>
            <button type="button" className={BUTTON} disabled={busyAction !== null} onClick={() => void onSyncMetadata()}>
              同步缺失元数据
            </button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="查看方式" className="flex flex-wrap gap-2">
              <button type="button" className={pill(view === 'groups')} aria-pressed={view === 'groups'} onClick={() => setView('groups')}>按所属预设/存档</button>
              <button type="button" className={pill(view === 'mods')} aria-pressed={view === 'mods'} onClick={() => setView('mods')}>按缺失模组</button>
            </div>
            {view === 'mods' && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={`${BUTTON} tabular-nums`} disabled={opening || !batch.length} onClick={() => void openBatch()}>
                  {opening ? '正在打开网页…' : `批量去网页订阅（下一批 ${batch.length || BATCH_SIZE} 个）`}
                </button>
              </div>
            )}
          </div>
          <div className="space-y-1 rounded-lg bg-zinc-50 px-3 py-2 text-xs leading-relaxed text-zinc-600">
            <p><strong className="font-medium text-zinc-800">按所属预设/存档</strong> · 分组查看缺失总数和独占缺失。可在内置 Canvas 打开预设原帖重新预约，进入游戏后会弹窗批量拉取前置。也可删除不需要的预设。</p>
            <p><strong className="font-medium text-zinc-800">按缺失模组</strong> · 按被引用次数从高到低排序，优先补齐共享模组。单个或批量打开订阅网页后会自动勾选「已订阅」，可手动取消。</p>
          </div>
          {notice && <p role="status" className="text-xs text-zinc-600">{notice}</p>}
          {view === 'mods' && !getDesktopApi() && <p className="text-xs text-zinc-500">批量订阅需要浏览器允许此站点打开多个标签页。</p>}
        </section>

        <section className={`${CARD} flex flex-wrap items-center justify-between gap-3 p-4`}>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-zinc-900">第三方包下载目录监听</h2>
            <p className="mt-1 text-xs text-zinc-500">识别并自动入库从 Patreon 或社区手动下载的 inZOI .zip / .pak 模组包。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-zinc-600">{watcherStatus?.running ? '监听中' : '已暂停'}</span>
            <button type="button" className={BUTTON} disabled={busyAction !== null} onClick={() => void onToggleWatcher(!watcherStatus?.running)}>
              {watcherStatus?.running ? '暂停监听' : '开启监听'}
            </button>
            <button type="button" className={BUTTON} disabled={busyAction !== null} onClick={() => void onScanWatcherNow()}>手动扫描</button>
            {watcherStatus?.downloads_dir && (
              <button type="button" className={BUTTON} onClick={() => void onOpenPath(watcherStatus.downloads_dir)}>打开目录</button>
            )}
          </div>
        </section>

        {view === 'groups' ? (
          <ul className={`${CARD} divide-y divide-zinc-100`}>
            {!groups.length && <li className="p-6 text-center text-sm text-zinc-500">没有预设或存档引用缺失模组。</li>}
            {groups.map((group) => {
              const preset = group.preset;
              const canvasUrl = preset && /^gal-/i.test(preset.preset_id)
                ? `https://canvas.playinzoi.com/zh-CN/creation/${encodeURIComponent(preset.preset_id)}` : '';
              return (
                <li key={group.key} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <h3 className="break-words text-sm font-medium text-zinc-900">{group.title}</h3>
                    <p className="mt-1 text-xs tabular-nums text-zinc-500">
                      {preset ? '预设' : '存档'} · 缺失 {group.mods.length} 个 · 独占缺失 {group.mods.filter((mod) => referenceCount(mod) === 1).length} 个
                    </p>
                  </div>
                  {preset && (
                    <div className="flex flex-wrap gap-2">
                      {canvasUrl && (
                        <button type="button" className={BUTTON} onClick={() => {
                          if (hasCanvasView) onOpenCanvasUrl(canvasUrl);
                          else void openExternalUrl(canvasUrl);
                        }}>{hasCanvasView ? '在内置 Canvas 打开原帖' : '在 Canvas 打开原帖'}</button>
                      )}
                      <button type="button" className={`${BUTTON} text-rose-700`} disabled={busyAction !== null} onClick={() => setDeleteTarget(preset)}>删除预设</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        ) : (
          <>
            <div role="group" aria-label="按订阅状态筛选" className="flex flex-wrap gap-2">
              {FILTERS.map(([id, label]) => (
                <button type="button" key={id} className={pill(filter === id)} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>
              ))}
            </div>
            <ul className={`${CARD} divide-y divide-zinc-100`}>
              {!shown.length && <li className="p-6 text-center text-sm text-zinc-500">当前筛选下没有缺失模组。</li>}
              {shown.map((mod) => (
                <li key={mod.key} className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <h3 className="break-words text-sm font-medium text-zinc-900">{mod.name}</h3>
                    <span className="mt-1 inline-block rounded-full bg-zinc-100 px-2 py-0.5 text-xs tabular-nums text-zinc-600">
                      被 {mod.preset_refs.length} 个预设和 {mod.save_refs.length} 个存档引用
                    </span>
                  </div>
                  <label className="inline-flex shrink-0 items-center gap-1.5 text-xs text-zinc-700">
                    <input type="checkbox" className="accent-zinc-900" checked={subscribed.has(mod.ugc_id)}
                      aria-label={`${mod.name} 已订阅（待进游戏同步）`}
                      onChange={(event) => toggleSubscribed(mod.ugc_id, event.target.checked)} />
                    已订阅
                  </label>
                  <button type="button" className={BUTTON} onClick={() => {
                    void openSubscription(mod).then((opened) => {
                      if (!opened) setNotice('无法打开订阅网页，请重试。');
                    });
                  }}>去网页订阅</button>
                  <button type="button" className={BUTTON} disabled={busyAction !== null} onClick={() => {
                    setUploadTarget(mod);
                    uploadInput.current?.click();
                  }}>上传第三方包</button>
                </li>
              ))}
            </ul>
          </>
        )}
        <input ref={uploadInput} type="file" accept=".zip,.pak" hidden onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file && uploadTarget) void onUploadBindMod(file, uploadTarget);
        }} />
        <ConfirmDialog
          open={deleteTarget !== null}
          title="删除预设"
          description={`确定删除本地预设「${deleteTarget?.title ?? ''}」？删除后不可恢复。`}
          confirmLabel="删除预设"
          confirmTone="danger"
          busy={busyAction !== null}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget) void onDeletePreset(deleteTarget);
            setDeleteTarget(null);
          }}
        />
      </div>
    </div>
  );
}
