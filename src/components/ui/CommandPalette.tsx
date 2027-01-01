import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, CornerDownLeft, Search, ShieldCheck, X } from 'lucide-react';
import type { ExecutionSummary, NavSection } from '../../shared/types.ts';

export interface PaletteNavItem {
  id: NavSection;
  label: string;
  group: string;
  shortcut?: string;
}

interface CommandPaletteProps {
  open: boolean;
  navItems: PaletteNavItem[];
  executions: ExecutionSummary[];
  onClose: () => void;
  onNavigate: (section: NavSection) => void;
  onSelectExecution: (executionId: string, target: 'inspector' | 'timemachine' | 'passport') => void;
  onRunDemo: () => void;
  onOpenLanding: () => void;
}

type PaletteEntry = {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  shortcut?: string;
  run: () => void;
};

export function CommandPalette({
  open,
  navItems,
  executions,
  onClose,
  onNavigate,
  onSelectExecution,
  onRunDemo,
  onOpenLanding,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteEntry[] = [
      {
        id: 'action-run-demo',
        group: 'Quick Actions',
        label: 'Run Multi-Agent Demo Execution',
        subtitle: 'Execute 5-agent workflow or tamper demonstration',
        run: () => {
          onClose();
          onRunDemo();
        },
      },
      {
        id: 'action-landing',
        group: 'Quick Actions',
        label: 'Open Public Landing Page',
        subtitle: 'Preview ProofFlow product showcase',
        run: () => {
          onClose();
          onOpenLanding();
        },
      },
      ...navItems.map((item) => ({
        id: `nav-${item.id}`,
        group: item.group,
        label: item.label,
        shortcut: item.shortcut,
        run: () => {
          onClose();
          onNavigate(item.id);
        },
      })),
      ...executions.slice(0, 8).map((ex) => ({
        id: `exec-${ex.executionId}`,
        group: 'Recent Executions',
        label: ex.executionId,
        subtitle: `${ex.workflowName} · ${ex.integrityStatus}`,
        run: () => {
          onClose();
          onSelectExecution(ex.executionId, 'inspector');
        },
      })),
    ];

    if (!q) return list;
    return list.filter(
      (entry) =>
        entry.label.toLowerCase().includes(q) ||
        entry.group.toLowerCase().includes(q) ||
        (entry.subtitle ?? '').toLowerCase().includes(q),
    );
  }, [query, navItems, executions, onClose, onNavigate, onSelectExecution, onRunDemo, onOpenLanding]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((i) => (entries.length === 0 ? 0 : (i + 1) % entries.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((i) =>
          entries.length === 0 ? 0 : (i - 1 + entries.length) % entries.length,
        );
      } else if (e.key === 'Enter' && entries[activeIndex]) {
        e.preventDefault();
        entries[activeIndex].run();
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, entries, activeIndex, onClose]);

  if (!open) return null;

  const grouped = new Map<string, Array<{ entry: PaletteEntry; idx: number }>>();
  entries.forEach((entry, idx) => {
    const arr = grouped.get(entry.group) ?? [];
    arr.push({ entry, idx });
    grouped.set(entry.group, arr);
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[12vh] pf-overlay backdrop-blur-[2px] px-4"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <button
        type="button"
        aria-label="Close command palette"
        className="fixed inset-0 cursor-default"
        onClick={onClose}
      />
      <div className="relative z-10 w-full max-w-xl rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated overflow-hidden pf-page-enter">
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-pf-border">
          <Search className="h-4 w-4 text-pf-muted shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a page, execution ID, or action..."
            className="flex-1 bg-transparent text-sm text-pf-text placeholder:text-pf-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 rounded text-pf-muted hover:text-pf-text cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="max-h-[380px] overflow-y-auto py-2">
          {entries.length === 0 ? (
            <div className="py-10 text-center text-xs text-pf-muted">
              No matching commands or executions found.
            </div>
          ) : (
            Array.from(grouped.entries()).map(([groupName, groupItems]) => (
              <div key={groupName} className="mb-2 last:mb-0">
                <div className="px-4 py-1.5 text-[11px] font-medium text-pf-muted">
                  {groupName}
                </div>
                {groupItems.map(({ entry, idx }) => {
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={entry.run}
                      className={`w-full px-4 py-2 text-left flex items-center justify-between gap-3 text-xs transition-colors cursor-pointer ${
                        active
                          ? 'bg-pf-nav-active text-pf-text'
                          : 'text-pf-secondary hover:bg-pf-surface'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {groupName === 'Recent Executions' ? (
                          <ShieldCheck className="h-3.5 w-3.5 text-pf-accent shrink-0" aria-hidden="true" />
                        ) : (
                          <ArrowRight className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-pf-accent' : 'text-pf-muted'}`} aria-hidden="true" />
                        )}
                        <span className={`truncate ${groupName === 'Recent Executions' ? 'font-mono' : 'font-medium'}`}>
                          {entry.label}
                        </span>
                        {entry.subtitle && (
                          <span className="text-[11px] text-pf-muted truncate hidden sm:inline">
                            {entry.subtitle}
                          </span>
                        )}
                      </div>
                      {entry.shortcut ? (
                        <kbd className="font-mono text-[10px] text-pf-muted border border-pf-border bg-pf-surface rounded px-1.5 py-0.5 shrink-0">
                          {entry.shortcut}
                        </kbd>
                      ) : active ? (
                        <CornerDownLeft className="h-3.5 w-3.5 text-pf-accent shrink-0" aria-hidden="true" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="px-4 py-2 border-t border-pf-border bg-pf-surface flex items-center justify-between text-[11px] text-pf-muted">
          <span>Use arrow keys to navigate, Enter to select</span>
          <span className="font-mono">Esc to close</span>
        </div>
      </div>
    </div>
  );
}
