import { CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';

export interface ToastItem {
  id: string;
  text: string;
  tone?: 'info' | 'success' | 'error';
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-full max-w-sm pointer-events-none px-4 sm:px-0"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((t) => {
        const tone = t.tone ?? 'info';
        const Icon =
          tone === 'success' ? CheckCircle2 : tone === 'error' ? ShieldAlert : Info;
        const borderClass =
          tone === 'success'
            ? 'border-pf-verified/35'
            : tone === 'error'
              ? 'border-pf-failed/35'
              : 'border-pf-accent/35';
        const iconColor =
          tone === 'success'
            ? 'text-pf-verified'
            : tone === 'error'
              ? 'text-pf-failed'
              : 'text-pf-accent';

        return (
          <div
            key={t.id}
            role="status"
            className={`pointer-events-auto rounded-lg bg-pf-card border ${borderClass} pf-shadow-elevated px-3.5 py-3 flex items-start gap-2.5 text-xs text-pf-text pf-page-enter`}
          >
            <Icon className={`h-4 w-4 shrink-0 mt-0.5 ${iconColor}`} aria-hidden="true" />
            <span className="flex-1 leading-relaxed">{t.text}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Dismiss notification"
              className="text-pf-muted hover:text-pf-text p-0.5 rounded cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
