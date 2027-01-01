import { useEffect, useState } from 'react';
import { GitCompareArrows, Loader2, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import type { ExecutionEventDTO, ExecutionSummary } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDuration, formatShortHash } from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText } from './StatusIndicator.tsx';

interface CompareExecutionsModalProps {
  open: boolean;
  executions: ExecutionSummary[];
  initialLeftId?: string | null;
  onClose: () => void;
  onInspectExecution: (executionId: string) => void;
}

export function CompareExecutionsModal({
  open,
  executions,
  initialLeftId,
  onClose,
  onInspectExecution,
}: CompareExecutionsModalProps) {
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');
  const [leftEvents, setLeftEvents] = useState<ExecutionEventDTO[]>([]);
  const [rightEvents, setRightEvents] = useState<ExecutionEventDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || executions.length === 0) return;
    const first =
      executions.find((e) => e.executionId === initialLeftId)?.executionId ??
      executions[0].executionId;
    const second = executions.find((e) => e.executionId !== first)?.executionId ?? first;
    setLeftId((curr) => (curr && executions.some((e) => e.executionId === curr) ? curr : first));
    setRightId((curr) => (curr && executions.some((e) => e.executionId === curr) ? curr : second));
  }, [open, executions, initialLeftId]);

  useEffect(() => {
    if (!open || !leftId || !rightId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const [lRes, rRes] = await Promise.all([
          apiFetch(`/api/v1/executions/${encodeURIComponent(leftId)}/events`),
          apiFetch(`/api/v1/executions/${encodeURIComponent(rightId)}/events`),
        ]);
        const [lData, rData] = await Promise.all([lRes.json(), rRes.json()]);
        if (!lRes.ok || !rRes.ok) {
          throw new Error('Failed to load execution events for comparison.');
        }
        if (!cancelled) {
          setLeftEvents(lData.events ?? []);
          setRightEvents(rData.events ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to compare executions.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [open, leftId, rightId]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const leftExec = executions.find((e) => e.executionId === leftId);
  const rightExec = executions.find((e) => e.executionId === rightId);
  const maxSteps = Math.max(leftEvents.length, rightEvents.length);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center pf-overlay backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-exec-title"
    >
      <div className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated  overflow-hidden">
        <div className="px-6 py-4 border-b border-pf-border bg-pf-surface flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <GitCompareArrows className="h-5 w-5 text-pf-accent-text" aria-hidden="true" />
            <div>
              <h2 id="compare-exec-title" className="text-base font-semibold text-pf-text">
                Compare Executions
              </h2>
              <p className="text-xs text-pf-secondary">
                Side-by-side comparison of step hashes, durations, and integrity states
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison dialog"
            className="p-2 rounded-md text-pf-secondary hover:bg-pf-surface hover:text-pf-text transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="compare-left" className="block text-xs font-medium text-pf-verified-text">
                Baseline Execution (A)
              </label>
              <select
                id="compare-left"
                value={leftId}
                onChange={(e) => setLeftId(e.target.value)}
                className="pf-input w-full px-3 py-2 text-xs font-mono"
              >
                {executions.map((ex) => (
                  <option key={ex.executionId} value={ex.executionId}>
                    {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="compare-right" className="block text-xs font-medium text-pf-accent-text">
                Target Execution (B)
              </label>
              <select
                id="compare-right"
                value={rightId}
                onChange={(e) => setRightId(e.target.value)}
                className="pf-input w-full px-3 py-2 text-xs font-mono"
              >
                {executions.map((ex) => (
                  <option key={ex.executionId} value={ex.executionId}>
                    {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <p className="text-xs text-pf-failed-text">{error}</p>}

          {leftExec && rightExec && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Duration</div>
                <div className="mt-1 font-mono text-sm font-semibold text-pf-text tabular-nums">
                  {formatDuration(leftExec.durationMs)} vs {formatDuration(rightExec.durationMs)}
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Events</div>
                <div className="mt-1 font-mono text-sm font-semibold text-pf-text tabular-nums">
                  {leftExec.totalEvents} vs {rightExec.totalEvents}
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Status (A / B)</div>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <ExecutionStatusText status={leftExec.status} />
                  <span className="text-pf-border-hover">/</span>
                  <ExecutionStatusText status={rightExec.status} />
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Integrity (A / B)</div>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <IntegrityStatusText status={leftExec.integrityStatus} />
                  <span className="text-pf-border-hover">/</span>
                  <IntegrityStatusText status={rightExec.integrityStatus} />
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
            </div>
          ) : (
            <div className="rounded-lg border border-pf-border overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-pf-surface">
                  <tr className="border-b border-pf-border text-pf-muted">
                    <th className="py-2.5 px-3 font-medium w-14">Step</th>
                    <th className="py-2.5 px-3 font-medium text-pf-verified-text">
                      Execution A ({leftId})
                    </th>
                    <th className="py-2.5 px-3 font-medium text-pf-accent-text">
                      Execution B ({rightId})
                    </th>
                    <th className="py-2.5 px-3 font-medium w-28 text-right">Match</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pf-border">
                  {Array.from({ length: maxSteps }).map((_, idx) => {
                    const lEv = leftEvents[idx];
                    const rEv = rightEvents[idx];
                    const sameLabel = Boolean(
                      lEv && rEv && lEv.label === rEv.label && lEv.status === rEv.status,
                    );
                    return (
                      <tr key={idx} className="hover:bg-pf-surface">
                        <td className="py-2.5 px-3 font-mono text-pf-muted tabular-nums">
                          #{idx + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          {lEv ? (
                            <div>
                              <div className="text-pf-text font-medium">{lEv.label}</div>
                              <div className="text-[11px] font-mono text-pf-muted">
                                {formatDuration(lEv.durationMs)} ·{' '}
                                {formatShortHash(lEv.eventHash, 6, 4)}
                                {lEv.isTamperedDemo ? ' · Modified' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-pf-border-hover">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {rEv ? (
                            <div>
                              <div className="text-pf-text font-medium">{rEv.label}</div>
                              <div className="text-[11px] font-mono text-pf-muted">
                                {formatDuration(rEv.durationMs)} ·{' '}
                                {formatShortHash(rEv.eventHash, 6, 4)}
                                {rEv.isTamperedDemo ? ' · Modified' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-pf-border-hover">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {sameLabel && !lEv?.isTamperedDemo && !rEv?.isTamperedDemo ? (
                            <span className="inline-flex items-center gap-1 text-pf-verified-text font-medium">
                              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Match</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-pf-warning-text font-medium">
                              <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Divergent</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            {leftExec && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onInspectExecution(leftExec.executionId);
                }}
                className="pf-btn-secondary px-3.5 py-2 text-xs text-pf-verified-text"
              >
                Inspect {leftExec.executionId}
              </button>
            )}
            {rightExec && rightExec.executionId !== leftExec?.executionId && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onInspectExecution(rightExec.executionId);
                }}
                className="pf-btn-primary px-3.5 py-2 text-xs"
              >
                Inspect {rightExec.executionId}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
