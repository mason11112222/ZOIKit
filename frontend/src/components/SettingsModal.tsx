import { useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Eye, EyeOff, Loader2, X } from 'lucide-react';
import { getSettings, updateSettings } from '../api';
import type { DeployMode, SettingsPublic, SettingsUpdate } from '../types';

const DEPLOY_MODES: { value: DeployMode; label: string; hint: string }[] = [
  { value: 'copy', label: '复制', hint: '实体副本，兼容性最好' },
  { value: 'junction', label: '目录链接', hint: '零拷贝，同盘符可用' },
];

const INPUT_CLASS =
  'w-full rounded-lg border border-white/10 bg-[#111215] px-3 py-2 text-sm text-[#ECEEF2] outline-none transition placeholder:text-[#949BA8]/70 focus:border-[#E86F51]/60 focus:ring-2 focus:ring-[#E86F51]/20';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}

interface DraftState {
  inzoi_docs: string;
  cfcore_dir: string;
  paks_mods_dir: string;
  vault_dir: string;
  downloads_dir: string;
  main_save_id: string;
  deploy_mode: DeployMode;
  watcher_enabled: boolean;
  cf_api_key: string;
}

const EMPTY_DRAFT: DraftState = {
  inzoi_docs: '',
  cfcore_dir: '',
  paks_mods_dir: '',
  vault_dir: '',
  downloads_dir: '',
  main_save_id: '',
  deploy_mode: 'copy',
  watcher_enabled: true,
  cf_api_key: '',
};

function draftFromSettings(settings: SettingsPublic): DraftState {
  return {
    inzoi_docs: settings.inzoi_docs,
    cfcore_dir: settings.cfcore_dir,
    paks_mods_dir: settings.paks_mods_dir,
    vault_dir: settings.vault_dir,
    downloads_dir: settings.downloads_dir,
    main_save_id: settings.main_save_id,
    deploy_mode: settings.deploy_mode,
    watcher_enabled: settings.watcher_enabled,
    cf_api_key: '',
  };
}

function buildPatch(draft: DraftState, original: SettingsPublic): SettingsUpdate {
  const patch: SettingsUpdate = {};
  if (draft.inzoi_docs !== original.inzoi_docs) patch.inzoi_docs = draft.inzoi_docs.trim();
  if (draft.cfcore_dir !== original.cfcore_dir) patch.cfcore_dir = draft.cfcore_dir.trim();
  if (draft.paks_mods_dir !== original.paks_mods_dir) {
    patch.paks_mods_dir = draft.paks_mods_dir.trim();
  }
  if (draft.vault_dir !== original.vault_dir) patch.vault_dir = draft.vault_dir.trim();
  if (draft.downloads_dir !== original.downloads_dir) {
    patch.downloads_dir = draft.downloads_dir.trim();
  }
  if (draft.main_save_id !== original.main_save_id) {
    patch.main_save_id = draft.main_save_id.trim();
  }
  if (draft.deploy_mode !== original.deploy_mode) patch.deploy_mode = draft.deploy_mode;
  if (draft.watcher_enabled !== original.watcher_enabled) {
    patch.watcher_enabled = draft.watcher_enabled;
  }
  if (draft.cf_api_key.trim().length > 0) patch.cf_api_key = draft.cf_api_key.trim();
  return patch;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : '操作失败，请重试';
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={htmlFor} className="text-xs font-medium text-[#ECEEF2]">
          {label}
        </label>
        {hint ? <span className="truncate text-[11px] text-[#949BA8]">{hint}</span> : null}
      </div>
      {children}
    </div>
  );
}

function StatusLine({ status }: { status: { kind: 'success' | 'error'; message: string } | null }) {
  if (!status) return null;
  const success = status.kind === 'success';
  return (
    <p
      role={success ? 'status' : 'alert'}
      className={`flex items-start gap-1.5 text-xs ${success ? 'text-[#3FB984]' : 'text-[#E05A5A]'}`}
    >
      {success ? (
        <CheckCircle2 className="mt-px size-3.5 shrink-0" />
      ) : (
        <AlertCircle className="mt-px size-3.5 shrink-0" />
      )}
      <span className="break-all">{status.message}</span>
    </p>
  );
}

export function SettingsModal({ open, onClose, onSaved }: ModalProps) {
  const idPrefix = useId();
  const [settings, setSettings] = useState<SettingsPublic | null>(null);
  const [draft, setDraft] = useState<DraftState>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [showKey, setShowKey] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setStatus(null);
    setShowKey(false);
    setDraft(EMPTY_DRAFT);
    getSettings()
      .then((data) => {
        if (cancelled) return;
        setSettings(data);
        setDraft(draftFromSettings(data));
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setSettings(null);
        setLoadError(errorText(error));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement as HTMLElement | null;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus?.();
    };
  }, [open]);

  if (!open) return null;

  const patch = (next: Partial<DraftState>) => setDraft((current) => ({ ...current, ...next }));
  const busy = saving || clearing || loading || settings === null;
  const fieldId = (name: string) => `${idPrefix}-${name}`;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!settings || saving) return;
    const update = buildPatch(draft, settings);
    if (Object.keys(update).length === 0) {
      setStatus({ kind: 'error', message: '没有需要保存的改动' });
      return;
    }
    setSaving(true);
    setStatus(null);
    try {
      const saved = await updateSettings(update);
      setSettings(saved);
      setDraft(draftFromSettings(saved));
      setStatus({ kind: 'success', message: '设置已保存' });
      onSaved();
      onClose();
    } catch (error) {
      setStatus({ kind: 'error', message: `保存失败：${errorText(error)}` });
    } finally {
      setSaving(false);
    }
  };

  const handleClearKey = async () => {
    if (!settings || clearing) return;
    setClearing(true);
    setStatus(null);
    try {
      const saved = await updateSettings({ cf_api_key: '' });
      setSettings(saved);
      setDraft((current) => ({ ...current, cf_api_key: '' }));
      setShowKey(false);
      setStatus({ kind: 'success', message: 'API Key 已清除' });
      onSaved();
    } catch (error) {
      setStatus({ kind: 'error', message: `清除失败：${errorText(error)}` });
    } finally {
      setClearing(false);
    }
  };

  const keyPlaceholder =
    settings?.cf_api_key_configured && settings.cf_api_key_masked
      ? `已配置 ${settings.cf_api_key_masked}`
      : '粘贴 CurseForge API Key';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        className="absolute inset-0 bg-black/60 backdrop-blur-sm"
        aria-hidden="true"
        onClick={onClose}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${idPrefix}-title`}
        tabIndex={-1}
        className="relative flex max-h-[calc(100dvh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181A1F] shadow-2xl shadow-black/40 outline-none"
      >
        <header className="flex items-start justify-between gap-4 border-b border-white/10 px-5 py-4">
          <div className="space-y-1">
            <h2 id={`${idPrefix}-title`} className="text-sm font-semibold text-[#ECEEF2]">
              设置
            </h2>
            <p className="text-xs text-[#949BA8]">路径、部署方式与 CurseForge 凭据</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-[#949BA8] transition hover:bg-[#20232A] hover:text-[#ECEEF2]"
            aria-label="关闭设置"
          >
            <X className="size-4" />
          </button>
        </header>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#949BA8]">
                <Loader2 className="size-4 animate-spin" />
                正在读取设置
              </div>
            ) : loadError ? (
              <div className="flex items-start gap-2 rounded-lg border border-[#E05A5A]/30 bg-[#E05A5A]/10 px-3 py-2.5 text-xs text-[#E05A5A]">
                <AlertCircle className="mt-px size-3.5 shrink-0" />
                <span className="break-all">读取失败：{loadError}</span>
              </div>
            ) : settings ? (
              <>
                <section className="space-y-4 rounded-xl border border-white/10 bg-[#20232A]/60 p-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#949BA8]">
                    路径
                  </h3>
                  <Field label="inZOI 文档目录" htmlFor={fieldId('inzoi-docs')}>
                    <input
                      id={fieldId('inzoi-docs')}
                      className={`${INPUT_CLASS} font-mono`}
                      value={draft.inzoi_docs}
                      onChange={(event) => patch({ inzoi_docs: event.target.value })}
                      placeholder="C:\Users\<用户>\Documents\inZOI"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </Field>
                  <Field label="88849 CF Core 目录" htmlFor={fieldId('cfcore-dir')}>
                    <input
                      id={fieldId('cfcore-dir')}
                      className={`${INPUT_CLASS} font-mono`}
                      value={draft.cfcore_dir}
                      onChange={(event) => patch({ cfcore_dir: event.target.value })}
                      placeholder="…\User_data\88849"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </Field>
                  <Field label="游戏 Paks ~mods 目录" htmlFor={fieldId('paks-mods-dir')}>
                    <input
                      id={fieldId('paks-mods-dir')}
                      className={`${INPUT_CLASS} font-mono`}
                      value={draft.paks_mods_dir}
                      onChange={(event) => patch({ paks_mods_dir: event.target.value })}
                      placeholder="…\inZOI\BlueClient\Content\Paks\~mods"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </Field>
                  <Field
                    label="Vault 目录"
                    hint={settings.resolved_vault_dir ? '留空则使用默认路径' : undefined}
                    htmlFor={fieldId('vault-dir')}
                  >
                    <input
                      id={fieldId('vault-dir')}
                      className={`${INPUT_CLASS} font-mono`}
                      value={draft.vault_dir}
                      onChange={(event) => patch({ vault_dir: event.target.value })}
                      placeholder={settings.resolved_vault_dir}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {settings.resolved_vault_dir ? (
                      <p className="truncate font-mono text-[11px] text-[#949BA8]">
                        实际生效：{settings.resolved_vault_dir}
                      </p>
                    ) : null}
                  </Field>
                  <Field
                    label="Downloads 监听目录"
                    hint={settings.resolved_downloads_dir ? '留空则使用默认路径' : undefined}
                    htmlFor={fieldId('downloads-dir')}
                  >
                    <input
                      id={fieldId('downloads-dir')}
                      className={`${INPUT_CLASS} font-mono`}
                      value={draft.downloads_dir}
                      onChange={(event) => patch({ downloads_dir: event.target.value })}
                      placeholder={settings.resolved_downloads_dir}
                      spellCheck={false}
                      autoComplete="off"
                    />
                    {settings.resolved_downloads_dir ? (
                      <p className="truncate font-mono text-[11px] text-[#949BA8]">
                        实际生效：{settings.resolved_downloads_dir}
                      </p>
                    ) : null}
                  </Field>
                </section>

                <section className="space-y-4 rounded-xl border border-white/10 bg-[#20232A]/60 p-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#949BA8]">
                    存档与部署
                  </h3>
                  <Field label="主存档 ID" htmlFor={fieldId('main-save-id')}>
                    <input
                      id={fieldId('main-save-id')}
                      className={`${INPUT_CLASS} font-mono tabular-nums`}
                      value={draft.main_save_id}
                      onChange={(event) => patch({ main_save_id: event.target.value })}
                      placeholder="20261203-094305"
                      spellCheck={false}
                      autoComplete="off"
                    />
                  </Field>
                  <fieldset className="space-y-1.5">
                    <legend className="mb-1.5 text-xs font-medium text-[#ECEEF2]">部署方式</legend>
                    <div className="grid grid-cols-2 gap-2">
                      {DEPLOY_MODES.map((mode) => {
                        const active = draft.deploy_mode === mode.value;
                        return (
                          <label
                            key={mode.value}
                            className={`cursor-pointer rounded-lg border px-3 py-2 transition ${
                              active
                                ? 'border-[#E86F51]/60 bg-[#E86F51]/10'
                                : 'border-white/10 bg-[#111215] hover:border-white/20'
                            }`}
                          >
                            <input
                              type="radio"
                              name={fieldId('deploy-mode')}
                              value={mode.value}
                              checked={active}
                              onChange={() => patch({ deploy_mode: mode.value })}
                              className="sr-only"
                            />
                            <span
                              className={`block text-sm font-medium ${active ? 'text-[#E86F51]' : 'text-[#ECEEF2]'}`}
                            >
                              {mode.label}
                            </span>
                            <span className="block text-[11px] text-[#949BA8]">{mode.hint}</span>
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-[#111215] px-3 py-2">
                    <div className="min-w-0 space-y-0.5">
                      <label
                        htmlFor={fieldId('watcher-enabled')}
                        className="block cursor-pointer text-xs font-medium text-[#ECEEF2]"
                      >
                        自动监听 Downloads 目录
                      </label>
                      <p className="text-[11px] text-[#949BA8]">下载完成自动识别并入库 Vault</p>
                    </div>
                    <button
                      id={fieldId('watcher-enabled')}
                      type="button"
                      role="switch"
                      aria-checked={draft.watcher_enabled}
                      aria-label="自动监听 Downloads 目录"
                      onClick={() => patch({ watcher_enabled: !draft.watcher_enabled })}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition ${
                        draft.watcher_enabled
                          ? 'border-[#E86F51]/60 bg-[#E86F51]'
                          : 'border-white/10 bg-[#20232A]'
                      }`}
                    >
                      <span
                        className={`inline-block size-3.5 rounded-full bg-white shadow transition ${
                          draft.watcher_enabled ? 'translate-x-[18px]' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>
                </section>

                <section className="space-y-3 rounded-xl border border-white/10 bg-[#20232A]/60 p-4">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-[#949BA8]">
                    CurseForge
                  </h3>
                  <Field
                    label="API Key"
                    hint={settings.cf_api_key_configured ? '已配置' : '未配置'}
                    htmlFor={fieldId('cf-api-key')}
                  >
                    <div className="flex items-center gap-2">
                      <div className="relative flex-1">
                        <input
                          id={fieldId('cf-api-key')}
                          type={showKey ? 'text' : 'password'}
                          className={`${INPUT_CLASS} pr-9 font-mono`}
                          value={draft.cf_api_key}
                          onChange={(event) => patch({ cf_api_key: event.target.value })}
                          placeholder={keyPlaceholder}
                          spellCheck={false}
                          autoComplete="off"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((value) => !value)}
                          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-[#949BA8] transition hover:text-[#ECEEF2]"
                          aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                        >
                          {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={handleClearKey}
                        disabled={clearing || !settings.cf_api_key_configured}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E05A5A]/30 px-3 text-xs font-medium text-[#E05A5A] transition hover:bg-[#E05A5A]/10 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        {clearing ? <Loader2 className="size-3.5 animate-spin" /> : null}
                        清除
                      </button>
                    </div>
                  </Field>
                </section>
              </>
            ) : null}
          </div>

          <footer className="space-y-2 border-t border-white/10 px-5 py-3">
            <StatusLine status={status} />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 rounded-lg px-3.5 text-sm text-[#949BA8] transition hover:bg-[#20232A] hover:text-[#ECEEF2]"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E86F51] px-4 text-sm font-medium text-white transition hover:bg-[#E86F51]/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? <Loader2 className="size-4 animate-spin" /> : null}
                保存
              </button>
            </div>
          </footer>
        </form>
      </div>
    </div>
  );
}
