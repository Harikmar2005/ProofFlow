import { useEffect, useState } from 'react';
import {
  GitCompareArrows,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { ExecutionSummary, WorkflowComparisonDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDuration, formatShortHash } from '../lib/format.ts';
import { IntegrityStatusText } from '../components/StatusIndicator.tsx';
import { ErrorState } from '../components/ui/StatePanels.tsx';

interface WorkflowComparisonViewProps {
  executions: ExecutionSummary[];
  initialLeftId?: string | null;
  onInspectExecution: (executionId: string) => void;
}

export function WorkflowComparisonView({
  executions,
  initialLeftId,
  onInspectExecution,
}: WorkflowComparisonViewProps) {
  const [leftId, setLeftId] = useState<string>('');
  const [rightId, setRightId] = useState<string>('');
  const [comparison, setComparison] = useState<WorkflowComparisonDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (executions.length === 0) return;
    const first =
      executions.find((e) => e.executionId === initialLeftId)?.executionId ??
      executions[0].executionId;
    const second = executions.find((e) => e.executionId !== first)?.executionId ?? first;
    setLeftId((curr) => (curr && executions.some((e) => e.executionId === curr) ? curr : first));
    setRightId((curr) => (curr && executions.some((e) => e.executionId === curr) ? curr : second));
  }, [executions, initialLeftId]);

  useEffect(() => {
    if (!leftId || !rightId) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/v1/compare?leftId=${encodeURIComponent(leftId)}&rightId=${encodeURIComponent(rightId)}`,
        );
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to compare executions.');
        if (!cancelled) setComparison(data.comparison);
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
  }, [leftId, rightId]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
          Workflow Comparison
        </h1>
        <p className="mt-1 text-sm text-pf-secondary">
          Compare agent sequences, durations, tool calls, output diffs, and Trust Scores side by side
        </p>
      </div>

      <div className="pf-card bg-pf-nav-active border-pf-accent/25 px-4 py-2.5 flex items-start gap-2.5 text-xs text-pf-secondary">
        <Info className="h-4 w-4 text-pf-accent-text shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong className="text-pf-text font-medium">Non-Determinism Note:</strong> Differences
          between two AI executions are not necessarily tampering. Evaluate cryptographic integrity
          separately from behavioral or output diffs.
        </p>
      </div>

      {/* Pickers */}
      <div className="pf-card p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <label htmlFor="cmp-left-view" className="text-xs font-medium text-pf-verified-text">
            Baseline Execution (A)
          </label>
          <select
            id="cmp-left-view"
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
          <label htmlFor="cmp-right-view" className="text-xs font-medium text-pf-accent-text">
            Target Execution (B)
          </label>
          <select
            id="cmp-right-view"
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

      {error && <ErrorState message={error} />}

      {loading ? (
        <div className="pf-card py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
        </div>
      ) : comparison ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-xs">
            <div className="pf-card p-4">
              <div className="text-pf-muted">Trust Score (A vs B)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                {comparison.leftTrustScore.overallScore} vs {comparison.rightTrustScore.overallScore}
              </div>
              <div className="text-[11px] text-pf-muted mt-0.5 uppercase">
                {comparison.leftTrustScore.assuranceLevel} /{' '}
                {comparison.rightTrustScore.assuranceLevel}
              </div>
            </div>
            <div className="pf-card p-4">
              <div className="text-pf-muted">Duration Delta (B − A)</div>
              <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                {comparison.durationDeltaMs >= 0 ? '+' : ''}
                {formatDuration(comparison.durationDeltaMs)}
              </div>
              <div className="text-[11px] text-pf-muted mt-0.5 font-mono">
                {formatDuration(comparison.leftExecution.durationMs)} →{' '}
                {formatDuration(comparison.rightExecution.durationMs)}
              </div>
            </div>
            <div className="pf-card p-4">
              <div className="text-pf-muted">Agent Sequence</div>
              <div
                className={`mt-1 font-semibold text-sm ${
                  comparison.agentSequenceMatch ? 'text-pf-verified-text' : 'text-pf-warning-text'
                }`}
              >
                {comparison.agentSequenceMatch ? 'Identical Sequence' : 'Sequence Diverged'}
              </div>
              <div className="text-[11px] text-pf-muted mt-0.5">
                {comparison.sameWorkflow ? 'Same workflow' : 'Different workflows'}
              </div>
            </div>
            <div className="pf-card p-4">
              <div className="text-pf-muted">Integrity (A / B)</div>
              <div className="mt-1.5 flex items-center gap-2 flex-wrap">
                <IntegrityStatusText status={comparison.leftExecution.integrityStatus} />
                <span className="text-pf-border-hover">/</span>
                <IntegrityStatusText status={comparison.rightExecution.integrityStatus} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="pf-card p-4 space-y-1.5">
              <div className="font-medium text-pf-text">Tool Call Changes</div>
              <div className="text-pf-secondary">
                Added in B:{' '}
                <span className="font-mono text-pf-text">
                  {comparison.toolCallSummary.addedInRight.length > 0
                    ? comparison.toolCallSummary.addedInRight.join(', ')
                    : 'None'}
                </span>
              </div>
              <div className="text-pf-secondary">
                Removed from A:{' '}
                <span className="font-mono text-pf-text">
                  {comparison.toolCallSummary.removedFromLeft.length > 0
                    ? comparison.toolCallSummary.removedFromLeft.join(', ')
                    : 'None'}
                </span>
              </div>
            </div>
            <div className="pf-card p-4 space-y-1.5">
              <div className="font-medium text-pf-text">Recorded Failures</div>
              <div className="font-mono text-sm text-pf-text tabular-nums">
                A: {comparison.failureSummary.leftFailures} · B:{' '}
                {comparison.failureSummary.rightFailures}
              </div>
              <div className="flex gap-4 pt-1">
                <button
                  type="button"
                  onClick={() => onInspectExecution(comparison.leftExecution.executionId)}
                  className="text-pf-verified-text font-medium hover:underline"
                >
                  Inspect A
                </button>
                <button
                  type="button"
                  onClick={() => onInspectExecution(comparison.rightExecution.executionId)}
                  className="text-pf-accent-text font-medium hover:underline"
                >
                  Inspect B
                </button>
              </div>
            </div>
          </div>

          <div className="pf-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-pf-border flex items-center gap-2">
              <GitCompareArrows className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-pf-text">Step-by-Step Diff</h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-pf-surface border-b border-pf-border text-pf-muted">
                  <tr>
                    <th className="py-2.5 px-4 font-medium w-14">#</th>
                    <th className="py-2.5 px-3 font-medium text-pf-verified-text">Execution A</th>
                    <th className="py-2.5 px-3 font-medium text-pf-accent-text">Execution B</th>
                    <th className="py-2.5 px-3 font-medium">Diff Keys</th>
                    <th className="py-2.5 px-4 font-medium text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pf-border">
                  {comparison.stepDiffs.map((row) => (
                    <tr key={row.stepIndex} className="hover:bg-pf-surface">
                      <td className="py-3 px-4 font-mono text-pf-muted tabular-nums">
                        #{row.stepIndex + 1}
                      </td>
                      <td className="py-3 px-3">
                        {row.left ? (
                          <div>
                            <div className="font-medium text-pf-text">{row.left.label}</div>
                            <div className="text-[11px] font-mono text-pf-muted">
                              {row.left.agentName} · {formatDuration(row.left.durationMs)} ·{' '}
                              {formatShortHash(row.left.eventHash, 6, 4)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-pf-border-hover">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3">
                        {row.right ? (
                          <div>
                            <div className="font-medium text-pf-text">{row.right.label}</div>
                            <div className="text-[11px] font-mono text-pf-muted">
                              {row.right.agentName} · {formatDuration(row.right.durationMs)} ·{' '}
                              {formatShortHash(row.right.eventHash, 6, 4)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-pf-border-hover">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-pf-secondary">
                        {row.outputDiffKeys.length > 0
                          ? row.outputDiffKeys.join(', ')
                          : row.changedFields.length > 0
                            ? row.changedFields.join(', ')
                            : '—'}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        {row.status === 'match' ? (
                          <span className="inline-flex items-center gap-1 text-pf-verified-text font-medium">
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Match</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-pf-warning-text font-medium capitalize">
                            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{row.status}</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
