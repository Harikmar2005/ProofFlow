import React, { useEffect, useRef, useState } from 'react';
import { Monitor, Moon, Sun, Check } from 'lucide-react';
import { useTheme, type ThemeMode } from '../../lib/theme';

const OPTIONS: Array<{ value: ThemeMode; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

interface ThemeSwitcherProps {
  variant?: 'segmented' | 'menu';
}

export const ThemeSwitcher: React.FC<ThemeSwitcherProps> = ({ variant = 'menu' }) => {
  const { mode, resolvedTheme, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (variant === 'segmented') {
    return (
      <div
        role="radiogroup"
        aria-label="Theme preference"
        className="inline-flex items-center gap-1 rounded-lg bg-pf-surface border border-pf-border p-1"
      >
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const active = mode === value;
          return (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => setMode(value)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'bg-pf-card text-pf-text shadow-sm border border-pf-border/80'
                  : 'text-pf-secondary hover:text-pf-text border border-transparent'
              }`}
            >
              <Icon className={`h-3.5 w-3.5 ${active ? 'text-pf-accent' : 'text-pf-muted'}`} aria-hidden="true" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const ActiveIcon = mode === 'system' ? Monitor : resolvedTheme === 'dark' ? Moon : Sun;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Theme: ${mode}. Change theme`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={`Theme: ${mode.charAt(0).toUpperCase() + mode.slice(1)}`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-pf-secondary hover:text-pf-text hover:bg-pf-surface hover:border-pf-border transition-colors cursor-pointer"
      >
        <ActiveIcon className="h-4 w-4" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Select theme"
          className="absolute right-0 mt-2 w-40 rounded-xl border border-pf-border bg-pf-card p-1.5 pf-shadow-elevated z-50"
        >
          {OPTIONS.map(({ value, label, icon: Icon }) => {
            const active = mode === value;
            return (
              <button
                key={value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => {
                  setMode(value);
                  setOpen(false);
                }}
                className={`w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-pf-nav-active text-pf-accent-text'
                    : 'text-pf-secondary hover:bg-pf-surface hover:text-pf-text'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                </span>
                {active && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};
