import { ArrowLeftRight, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import type {
  ModProfileRecord,
  ProfileCreateMode,
  ProfileDiffResult,
  ScanSnapshot,
} from '../types';

interface ProfilesPageProps {
  snapshot: ScanSnapshot;
  profiles: ModProfileRecord[];
  busyAction: string | null;
  onCreateProfile: (name: string, description: string, mode: ProfileCreateMode) => Promise<void>;
  onCaptureProfile: (profile: ModProfileRecord) => Promise<void>;
  onApplyProfile: (profile: ModProfileRecord) => Promise<void>;
  onDeleteProfile: (profile: ModProfileRecord) => Promise<void>;
  onPreviewDiff: (profile: ModProfileRecord) => Promise<ProfileDiffResult | null>;
}

function formatUpdated(iso: string): string {
  if (!iso) return '未知时间';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes(),
  ).padStart(2, '0')}`;
}

export function ProfilesPage({
  snapshot,
  profiles,
  busyAction,
  onCreateProfile,
  onCaptureProfile,
  onApplyProfile,
  onDeleteProfile,
  onPreviewDiff,
}: ProfilesPageProps) {
  const [mode, setMode] = useState<ProfileCreateMode>('current');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [diffPreview, setDiffPreview] = useState<ProfileDiffResult | null>(null);
  const [pendingDelete, setPendingDelete] = useState<ModProfileRecord | null>(null);

  const enabledCount = useMemo(
    () => snapshot.mods.filter((m) => m.presence !== 'missing' && m.enabled).length,
    [snapshot.mods],
  );

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    await onCreateProfile(trimmed, description.trim(), mode);
    setName('');
    setDescription('');
  };

  const handleDiff = async (profile: ModProfileRecord) => {
    const res = await onPreviewDiff(profile);
    if (res) setDiffPreview(res);
  };

  const templates: { id: ProfileCreateMode; title: string; desc: string }[] = [
    {
      id: 'current',
      title: '从当前状态保存',
      desc: `完整捕获当前 ${enabledCount} 个已启用模组与加载顺序。`,
    },
    {
      id: 'main_save',
      title: '仅主存档 Mod',
      desc: `仅启用主存档${
        snapshot.health.main_save_id ? `「${snapshot.health.main_save_id}」` : ''
      }必需的 ${snapshot.health.main_save_total_mods} 个模组。`,
    },
    {
      id: 'vanilla',
      title: '纯净排查 (0 Mod)',
      desc: '全部停用以排查游戏闪退或版本更新冲突。',
    },
  ];

  return (
    <div className="px-8 py-6">
      <div className="max-w-[1160px] mx-auto flex flex-col gap-5">
        {/* 1. 新建配置集引导卡 */}
        <section className="bg-white border border-zinc-200/90 rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-zinc-900">新建配置集</h2>
            <span className="px-2 py-0.5 rounded bg-zinc-100 text-zinc-600 text-[11px] font-medium">
              目标文件：modstate.json
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {templates.map((tpl) => {
              const selected = mode === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => setMode(tpl.id)}
                  className={`text-left p-3.5 rounded-xl border transition-all duration-150 flex flex-col gap-1.5 ${
                    selected
                      ? 'border-zinc-900 bg-[#FAFAFA]'
                      : 'border-zinc-200/90 bg-white hover:border-zinc-400'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-zinc-900">{tpl.title}</span>
                    {selected && (
                      <span className="px-2 py-0.5 rounded-full bg-zinc-900 text-white text-[10px] font-medium">
                        已选
                      </span>
                    )}
                  </div>
                  <p className="text-[12px] text-zinc-500 leading-relaxed">{tpl.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate();
              }}
              placeholder="输入新配置集名称，如：日常主存档"
              className="flex-1 min-w-[220px] h-8 px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
            />
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="备注说明（可选）"
              className="w-64 h-8 px-3 rounded-xl bg-white border border-zinc-200/90 text-[13px] text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-zinc-900 transition-colors"
            />
            <button
              type="button"
              disabled={!name.trim() || busyAction !== null}
              onClick={() => void handleCreate()}
              className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              创建配置集
            </button>
          </div>
        </section>

        {/* 2. 已保存的配置集列表 */}
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[14px] font-semibold text-zinc-900 tabular-nums">
              已保存的配置集 ({profiles.length})
            </h2>
            <span className="text-[12px] text-zinc-400">安全库自动备份 · 切换前写入快照</span>
          </div>

          {profiles.length === 0 ? (
            <div className="bg-white border border-zinc-200/90 rounded-xl px-5 py-10 text-center text-[13px] text-zinc-400">
              尚未创建任何 Mod 配置集，可在上方选择模板并保存当前状态。
            </div>
          ) : (
            profiles.map((profile) => (
              <div
                key={profile.profile_id}
                className="bg-white border border-zinc-200/90 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:border-zinc-300 transition-colors"
              >
                <div className="flex flex-col gap-1 min-w-0">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[14px] font-semibold text-zinc-900 truncate">
                      {profile.name}
                    </span>
                    {profile.is_active && (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-medium whitespace-nowrap">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                        <span>当前生效</span>
                      </span>
                    )}
                  </div>
                  {profile.description && (
                    <p className="text-[13px] text-zinc-600 truncate">{profile.description}</p>
                  )}
                  <div className="text-[12px] text-zinc-400 tabular-nums">
                    {profile.enabled_mods} / {profile.total_mods} 已启用
                    {profile.game_version ? ` · 版本 ${profile.game_version}` : ''} · 更新于{' '}
                    {formatUpdated(profile.updated_at)}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0 flex-wrap">
                  {profile.is_active ? (
                    <span className="h-8 px-3.5 rounded-full bg-zinc-100 text-zinc-600 text-[12px] font-medium inline-flex items-center whitespace-nowrap">
                      已应用
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void onApplyProfile(profile)}
                      className="h-8 px-4 rounded-full bg-zinc-900 hover:bg-zinc-800 text-white text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                    >
                      设为生效
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void onCaptureProfile(profile)}
                    className="h-8 px-3.5 rounded-full bg-white border border-zinc-200/90 text-zinc-700 hover:bg-zinc-100 hover:text-zinc-900 text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    覆盖捕获当前状态
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleDiff(profile)}
                    className="h-8 px-3.5 rounded-full bg-zinc-100 text-zinc-800 hover:bg-zinc-200/70 text-[12px] font-medium transition-colors whitespace-nowrap disabled:opacity-50"
                  >
                    预览差异
                  </button>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setPendingDelete(profile)}
                    title="删除配置集"
                    className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:bg-rose-50 hover:text-rose-600 transition-colors disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))
          )}
        </section>

        {/* 3. 底部内联差异预览条 */}
        {diffPreview && (
          <section className="bg-[#FAFAFA] border border-zinc-200/90 rounded-xl px-4 py-3.5 flex flex-col gap-2">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-2.5 min-w-0">
                <ArrowLeftRight className="w-4 h-4 text-zinc-600 shrink-0" />
                <p className="text-[12px] text-zinc-600 truncate tabular-nums">
                  <span className="font-semibold text-zinc-900">
                    预览「{diffPreview.name}」：
                  </span>
                  将启用 <strong className="text-emerald-700">{diffPreview.to_enable.length}</strong>{' '}
                  个 · 将停用 <strong className="text-rose-600">{diffPreview.to_disable.length}</strong>{' '}
                  个 · 保持启用 {diffPreview.unchanged_enabled} 个 · 切换前自动写入 modstate.json 快照
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDiffPreview(null)}
                className="text-[11px] text-zinc-400 hover:text-zinc-800 shrink-0"
              >
                收起
              </button>
            </div>
            {(diffPreview.to_enable.length > 0 || diffPreview.to_disable.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-zinc-200/60 text-[11px]">
                <div>
                  <div className="text-emerald-700 font-medium mb-1">
                    将启用 ({diffPreview.to_enable.length})
                  </div>
                  <div className="text-zinc-600 font-mono truncate">
                    {diffPreview.to_enable.slice(0, 6).join('、') || '无'}
                    {diffPreview.to_enable.length > 6 ? ` 等 ${diffPreview.to_enable.length} 项` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-rose-600 font-medium mb-1">
                    将停用 ({diffPreview.to_disable.length})
                  </div>
                  <div className="text-zinc-600 font-mono truncate">
                    {diffPreview.to_disable.slice(0, 6).join('、') || '无'}
                    {diffPreview.to_disable.length > 6 ? ` 等 ${diffPreview.to_disable.length} 项` : ''}
                  </div>
                </div>
              </div>
            )}
          </section>
        )}
      </div>

      <ConfirmDialog
        open={pendingDelete !== null}
        title={`删除配置集「${pendingDelete?.name ?? ''}」`}
        description="仅删除已保存的配置快照，不会删除任何安全库或游戏目录中的模组文件。"
        confirmLabel="确认删除"
        confirmTone="danger"
        busy={busyAction !== null}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (!pendingDelete) return;
          const target = pendingDelete;
          setPendingDelete(null);
          void onDeleteProfile(target);
        }}
      />
    </div>
  );
}
