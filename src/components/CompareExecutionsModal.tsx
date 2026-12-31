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
    const second =
      executions.find((e) => e.executionId !== first)?.executionId ?? first;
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
    load();
    return () => {
      cancelled = true;
    };
  }, [open, leftId, rightId]);

  if (!open) return null;

  const leftExec = executions.find((e) => e.executionId === leftId);
  const rightExec = executions.find((e) => e.executionId === rightId);
  const maxSteps = Math.max(leftEvents.length, rightEvents.length);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/35 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-exec-title"
    >
      <div className="w-full max-w-5xl max-h-[88vh] flex flex-col rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E5EAF1] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <GitCompareArrows className="h-5 w-5 text-[#0D9488]" aria-hidden="true" />
            <div>
              <h2 id="compare-exec-title" className="text-base font-semibold text-[#172033]">
                Compare Executions
              </h2>
              <p className="text-xs text-[#64748B]">
                Side-by-side comparison of real PostgreSQL traces, step hashes, and integrity states
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison dialog"
            className="p-2 rounded-lg text-[#64748B] hover:bg-slate-100 hover:text-[#172033] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label htmlFor="compare-left" className="block text-xs font-medium text-[#0D9488]">
                Baseline Execution (A)
              </label>
              <select
                id="compare-left"
                value={leftId}
                onChange={(e) => setLeftId(e.target.value)}
                className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs font-mono text-[#172033] focus:border-[#0D9488] focus:outline-none"
              >
                {executions.map((ex) => (
                  <option key={ex.executionId} value={ex.executionId}>
                    {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-2">
              <label htmlFor="compare-right" className="block text-xs font-medium text-[#6366F1]">
                Target Execution (B)
              </label>
              <select
                id="compare-right"
                value={rightId}
                onChange={(e) => setRightId(e.target.value)}
                className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs font-mono text-[#172033] focus:border-[#6366F1] focus:outline-none"
              >
                {executions.map((ex) => (
                  <option key={ex.executionId} value={ex.executionId}>
                    {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <p className="text-xs text-[#EF4444]">{error}</p>}

          {leftExec && rightExec && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-3.5">
                <div className="text-[#64748B]">Duration Delta</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#172033] tabular-nums">
                  {formatDuration(leftExec.durationMs)} vs {formatDuration(rightExec.durationMs)}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-3.5">
                <div className="text-[#64748B]">Event Count</div>
                <div className="mt-1 font-mono text-sm font-semibold text-[#172033] tabular-nums">
                  {leftExec.totalEvents} vs {rightExec.totalEvents}
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-3.5">
                <div className="text-[#64748B]">Status (A / B)</div>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <ExecutionStatusText status={leftExec.status} />
                  <span className="text-[#CBD5E1]">/</span>
                  <ExecutionStatusText status={rightExec.status} />
                </div>
              </div>
              <div className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-3.5">
                <div className="text-[#64748B]">Integrity (A / B)</div>
                <div className="mt-1 flex items-center gap-2 flex-wrap">
                  <IntegrityStatusText status={leftExec.integrityStatus} />
                  <span className="text-[#CBD5E1]">/</span>
                  <IntegrityStatusText status={rightExec.integrityStatus} />
                </div>
              </div>
            </div>
          )}

          {loading ? (
            <div className="py-12 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
            </div>
          ) : (
            <div className="rounded-xl border border-[#E5EAF1] overflow-hidden">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8FAFC]">
                  <tr className="border-b border-[#E5EAF1] text-[#64748B]">
                    <th className="py-2.5 px-3 font-medium w-14">Step</th>
                    <th className="py-2.5 px-3 font-medium text-[#0D9488]">Execution A ({leftId})</th>
                    <th className="py-2.5 px-3 font-medium text-[#6366F1]">Execution B ({rightId})</th>
                    <th className="py-2.5 px-3 font-medium w-28 text-right">Match</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF1]">
                  {Array.from({ length: maxSteps }).map((_, idx) => {
                    const lEv = leftEvents[idx];
                    const rEv = rightEvents[idx];
                    const sameLabel = Boolean(lEv && rEv && lEv.label === rEv.label && lEv.status === rEv.status);
                    return (
                      <tr key={idx} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 px-3 font-mono text-[#94A3B8] tabular-nums">#{idx + 1}</td>
                        <td className="py-2.5 px-3">
                          {lEv ? (
                            <div>
                              <div className="text-[#172033] font-medium">{lEv.label}</div>
                              <div className="text-[11px] font-mono text-[#64748B]">
                                {formatDuration(lEv.durationMs)} · {formatShortHash(lEv.eventHash, 6, 4)}
                                {lEv.isTamperedDemo ? ' · Modified' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#CBD5E1]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {rEv ? (
                            <div>
                              <div className="text-[#172033] font-medium">{rEv.label}</div>
                              <div className="text-[11px] font-mono text-[#64748B]">
                                {formatDuration(rEv.durationMs)} · {formatShortHash(rEv.eventHash, 6, 4)}
                                {rEv.isTamperedDemo ? ' · Modified' : ''}
                              </div>
                            </div>
                          ) : (
                            <span className="text-[#CBD5E1]">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {sameLabel && !lEv?.isTamperedDemo && !rEv?.isTamperedDemo ? (
                            <span className="inline-flex items-center gap-1 text-[#0D9488] font-medium">
                              <ShieldCheck className="h-3.5 w-3.5" />
                              <span>Same step</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#D97706] font-medium">
                              <ShieldAlert className="h-3.5 w-3.5" />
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

          <div className="flex items-center justify-end gap-3 pt-2">
            {leftExec && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onInspectExecution(leftExec.executionId);
                }}
                className="px-3.5 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 border border-teal-200 rounded-lg hover:bg-teal-100 transition-colors"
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
                className="px-3.5 py-2 text-xs font-medium text-[#4338CA] bg-indigo-50 border border-indigo-200 rounded-lg hover:bg-indigo-100 transition-colors"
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
