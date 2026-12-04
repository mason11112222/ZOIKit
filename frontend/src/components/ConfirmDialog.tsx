import { X } from 'lucide-react';
import type { ReactNode } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  children?: ReactNode;
  confirmLabel?: string;
  secondaryLabel?: string;
  cancelLabel?: string;
  confirmTone?: 'primary' | 'amber' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onSecondary?: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  children,
  confirmLabel = '确认',
  secondaryLabel,
  cancelLabel = '取消',
  confirmTone = 'primary',
  busy = false,
  onConfirm,
  onSecondary,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  const confirmClass =
    confirmTone === 'amber'
      ? 'bg-amber-600 hover:bg-amber-700 text-white'
      : confirmTone === 'danger'
        ? 'bg-rose-600 hover:bg-rose-700 text-white'
        : 'bg-zinc-900 hover:bg-zinc-800 text-white';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/35 backdrop-blur-[1px] p-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-white border border-zinc-200/90 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between gap-3">
          <h3 className="text-[15px] font-semibold text-zinc-900">{title}</h3>
          <button
            type="button"
            onClick={onCancel}
            className="w-7 h-7 rounded-full flex items-center justify-center text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 transition-colors"
            aria-label="关闭弹窗"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3 text-[13px] text-zinc-600">
          {description && <p className="leading-relaxed">{description}</p>}
          {children}
        </div>

        <div className="px-5 py-3.5 bg-[#FAFAFA] border-t border-zinc-100 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="h-8 px-3.5 rounded-full bg-white border border-zinc-200 text-zinc-700 hover:bg-zinc-50 text-[12px] font-medium transition-colors disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              disabled={busy}
              className="h-8 px-3.5 rounded-full bg-white border border-zinc-300 text-zinc-900 hover:bg-zinc-50 text-[12px] font-medium transition-colors disabled:opacity-50"
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={`h-8 px-4 rounded-full text-[12px] font-medium transition-colors disabled:opacity-50 ${confirmClass}`}
          >
            {busy ? '处理中...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ToggleSwitch({
  checked,
  disabled,
  onChange,
  ariaLabel,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-150 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
        checked ? 'bg-zinc-900' : 'bg-zinc-200'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition duration-150 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  );
}
