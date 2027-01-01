import { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onCancel();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center pf-overlay backdrop-blur-[2px] p-4"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="pf-confirm-title"
      aria-describedby="pf-confirm-desc"
    >
      <div className="w-full max-w-md rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            {destructive && (
              <div className="h-8 w-8 rounded-lg bg-pf-failed-bg border border-pf-failed/25 flex items-center justify-center shrink-0">
                <AlertTriangle className="h-4 w-4 text-pf-failed" aria-hidden="true" />
              </div>
            )}
            <div>
              <h2 id="pf-confirm-title" className="text-sm font-semibold text-pf-text">
                {title}
              </h2>
              <p id="pf-confirm-desc" className="mt-1 text-xs text-pf-secondary leading-relaxed">
                {description}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close dialog"
            className="p-1 rounded-md text-pf-muted hover:text-pf-text hover:bg-pf-surface cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-pf-border">
          <button
            type="button"
            onClick={onCancel}
            className="pf-btn-secondary px-3.5 py-2 text-xs whitespace-nowrap cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={onConfirm}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer ${
              destructive
                ? 'bg-pf-failed text-white hover:opacity-90'
                : 'pf-btn-primary'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
