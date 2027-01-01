import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyToClipboard, formatShortHash } from '../../lib/format.ts';

interface HashDisplayProps {
  value: string;
  label?: string;
  truncate?: boolean;
  startChars?: number;
  endChars?: number;
  tone?: 'default' | 'verified' | 'failed' | 'accent';
  className?: string;
}

export function HashDisplay({
  value,
  label,
  truncate = false,
  startChars = 10,
  endChars = 8,
  tone = 'default',
  className = '',
}: HashDisplayProps) {
  const [copied, setCopied] = useState(false);

  const toneClasses = {
    default: 'bg-pf-code-bg border-pf-border text-pf-code-text',
    verified: 'bg-pf-verified-bg border-pf-verified/30 text-pf-verified-text',
    failed: 'bg-pf-failed-bg border-pf-failed/30 text-pf-failed-text',
    accent: 'bg-pf-nav-active border-pf-accent/30 text-pf-accent-text',
  }[tone];

  async function handleCopy() {
    const ok = await copyToClipboard(value);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    }
  }

  return (
    <div className={className}>
      {label && (
        <div className="flex items-center justify-between gap-2 mb-1.5 text-xs">
          <span className="text-pf-secondary font-medium">{label}</span>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-pf-secondary hover:text-pf-text transition-colors whitespace-nowrap cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3 w-3 text-pf-verified" aria-hidden="true" />
                <span className="text-pf-verified-text">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3" aria-hidden="true" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      )}
      <div
        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 font-mono text-[11px] tabular-nums ${toneClasses}`}
        title={truncate ? value : undefined}
      >
        <span className={truncate ? 'truncate' : 'break-all'}>
          {truncate ? formatShortHash(value, startChars, endChars) : value}
        </span>
        {!label && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={copied ? 'Copied hash' : 'Copy hash'}
            className="shrink-0 p-1 rounded hover:bg-pf-surface-hover/60 text-pf-secondary hover:text-pf-text transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="h-3 w-3 text-pf-verified" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
