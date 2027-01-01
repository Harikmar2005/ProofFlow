import type { LucideIcon } from 'lucide-react';
import { AlertCircle, Inbox, RefreshCw } from 'lucide-react';

interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyState({
  icon: Icon = Inbox,
  title,
  description,
  actionLabel,
  onAction,
}: EmptyStateProps) {
  return (
    <div className="py-14 px-6 text-center flex flex-col items-center justify-center gap-3">
      <div className="h-10 w-10 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center">
        <Icon className="h-5 w-5 text-pf-muted" aria-hidden="true" />
      </div>
      <div className="space-y-1 max-w-sm">
        <h3 className="text-sm font-semibold text-pf-text">{title}</h3>
        <p className="text-xs text-pf-secondary leading-relaxed">{description}</p>
      </div>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-1 pf-btn-primary px-4 py-2 text-xs whitespace-nowrap cursor-pointer"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

interface ErrorStateProps {
  title?: string;
  message: string;
  onRetry?: () => void;
}

export function ErrorState({
  title = 'Unable to load data',
  message,
  onRetry,
}: ErrorStateProps) {
  return (
    <div
      role="alert"
      className="pf-card border-pf-failed/30 bg-pf-failed-bg p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="h-5 w-5 text-pf-failed shrink-0 mt-0.5" aria-hidden="true" />
        <div>
          <h3 className="text-sm font-semibold text-pf-text">{title}</h3>
          <p className="mt-0.5 text-xs text-pf-failed-text">{message}</p>
        </div>
      </div>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}

export function SkeletonCard({ className = 'h-28' }: { className?: string }) {
  return (
    <div
      className={`rounded-xl bg-pf-card border border-pf-border animate-pulse ${className}`}
      aria-hidden="true"
    />
  );
}

export function SkeletonRows({ rows = 5, columns = 6 }: { rows?: number; columns?: number }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, rIdx) => (
        <tr key={rIdx} className="border-b border-pf-border/70">
          {Array.from({ length: columns }).map((__, cIdx) => (
            <td key={cIdx} className="py-3.5 px-4">
              <div className="h-3.5 rounded bg-pf-surface animate-pulse" />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
