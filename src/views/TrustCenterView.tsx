import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  HelpCircle,
  Info,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Stamp,
  XCircle,
} from 'lucide-react';
import type { ExecutionSummary, TrustScoreDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { ErrorState } from '../components/ui/StatePanels.tsx';

interface TrustCenterViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onOpenIntegrity: (executionId: string) => void;
  onOpenPassport: (executionId: string) => void;
}

export function TrustCenterView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onOpenIntegrity,
  onOpenPassport,
}: TrustCenterViewProps) {
  const activeExec = useMemo(
    () => executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
    [executions, selectedExecutionId],
  );

  const [score, setScore] = useState<TrustScoreDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeExec) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/trust-score`,
        );
        const data = await parseJsonResponse<{ trustScore: TrustScoreDTO }>(
          res,
          'Failed to compute Trust Score',
        );
        if (!cancelled) setScore(data.trustScore);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load Trust Score.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeExec?.executionId]);

  const levelTone = (level: TrustScoreDTO['assuranceLevel']) => {
    switch (level) {
      case 'high':
        return 'text-pf-verified-text';
      case 'moderate':
        return 'text-pf-accent-text';
      case 'failed':
        return 'text-pf-failed-text';
      case 'low':
        return 'text-pf-warning-text';
      default:
        return 'text-pf-secondary';
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Trust Center</h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Explainable execution assurance score (0–100) built from verifiable cryptographic evidence
          </p>
        </div>

        <select
          aria-label="Select execution for Trust Score"
          value={activeExec?.executionId ?? ''}
          onChange={(e) => onSelectExecution(e.target.value)}
          className="pf-input px-3 py-2 text-xs font-mono max-w-xs"
        >
          {executions.map((ex) => (
            <option key={ex.executionId} value={ex.executionId}>
              {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
            </option>
          ))}
        </select>
      </div>

      {/* Scope Disclaimer */}
      <div className="pf-card bg-pf-nav-active border-pf-accent/25 px-4 py-3 flex items-start gap-2.5 text-xs text-pf-secondary">
        <Info className="h-4 w-4 text-pf-accent-text shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-pf-text font-medium">Assurance Scope Disclaimer:</strong> The
          ProofFlow Trust Score measures <strong className="text-pf-text">execution assurance</strong>{' '}
          — cryptographic integrity, signatures, completeness, sequence consistency, and agent
          identity. It does <strong className="text-pf-text">not</strong> measure AI intelligence,
          factual accuracy, safety, or overall trustworthiness.
        </p>
      </div>

      {error && <ErrorState message={error} />}

      {loading ? (
        <div className="pf-card py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
        </div>
      ) : score ? (
        <>
          {score.criticalFailure && (
            <div
              role="alert"
              className="rounded-xl bg-pf-failed-bg border border-pf-failed/45 p-5 flex items-start gap-3"
            >
              <ShieldAlert className="h-5 w-5 text-pf-failed-text shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1.5">
                <h2 className="text-xs font-semibold text-pf-failed-text uppercase tracking-wider">
                  Verification Failure Override
                </h2>
                <p className="text-xs text-pf-text">
                  A failed cryptographic integrity or signature check triggers an automatic failure
                  status regardless of the aggregate point total.
                </p>
                <ul className="list-disc pl-4 text-xs text-pf-failed-text pt-1 space-y-0.5">
                  {score.failureReasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          {/* Aggregate Score Card */}
          <div className="pf-card p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-4 flex flex-col items-center justify-center text-center border-b lg:border-b-0 lg:border-r border-pf-border pb-5 lg:pb-0 lg:pr-6">
              <div
                className={`h-32 w-32 rounded-full border-[6px] flex flex-col items-center justify-center bg-pf-bg ${
                  score.criticalFailure
                    ? 'border-pf-failed text-pf-failed-text'
                    : score.overallScore >= 85 && !score.hasUnknownEvidence
                      ? 'border-pf-verified text-pf-verified-text'
                      : score.overallScore >= 60
                        ? 'border-pf-accent text-pf-accent-text'
                        : 'border-pf-warning text-pf-warning-text'
                }`}
              >
                <span className="text-3xl font-semibold font-mono tabular-nums">
                  {score.overallScore}
                </span>
                <span className="text-[11px] font-mono text-pf-muted">/ 100</span>
              </div>
              <span
                className={`mt-3 text-xs font-semibold uppercase tracking-wider ${levelTone(
                  score.assuranceLevel,
                )}`}
              >
                {score.assuranceLevel} assurance
              </span>
            </div>

            <div className="lg:col-span-8 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                  <div className="text-pf-muted">Known Points</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                    {score.knownPoints} / 100
                  </div>
                </div>
                <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                  <div className="text-pf-muted">Evidence Cap</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                    {score.maxVerifiablePoints} pts
                  </div>
                </div>
                <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                  <div className="text-pf-muted">Evidence Status</div>
                  <div className="mt-1 font-medium text-sm text-pf-text">
                    {score.hasUnknownEvidence ? 'Unverified factors' : 'All evaluated'}
                  </div>
                </div>
              </div>

              <p className="text-pf-secondary leading-relaxed">
                Missing or unverified evidence is explicitly flagged as{' '}
                <strong className="text-pf-text">Unknown</strong> instead of silently awarding
                full points. Finalize an execution with an Ed25519 key to unlock signature points.
              </p>

              {activeExec && (
                <div className="flex flex-wrap gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => onOpenIntegrity(activeExec.executionId)}
                    className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Open Integrity Verification</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenPassport(activeExec.executionId)}
                    className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                  >
                    <Stamp className="h-3.5 w-3.5 text-pf-accent-text" aria-hidden="true" />
                    <span>Export Proof Passport</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* 5-Factor Breakdown */}
          <div className="space-y-3">
            <h2 className="text-sm font-semibold text-pf-text">Factor Breakdown &amp; Deductions</h2>
            <div className="grid grid-cols-1 gap-3">
              {score.factors.map((f) => {
                const pct =
                  f.awardedPoints === null ? 0 : Math.round((f.awardedPoints / f.maxPoints) * 100);
                return (
                  <div key={f.id} className="pf-card p-5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        {f.status === 'passed' ? (
                          <CheckCircle2 className="h-4 w-4 text-pf-verified-text shrink-0" aria-hidden="true" />
                        ) : f.status === 'failed' ? (
                          <XCircle className="h-4 w-4 text-pf-failed-text shrink-0" aria-hidden="true" />
                        ) : f.status === 'unknown' ? (
                          <HelpCircle className="h-4 w-4 text-pf-muted shrink-0" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-4 w-4 text-pf-warning-text shrink-0" aria-hidden="true" />
                        )}
                        <span className="text-sm font-medium text-pf-text">{f.label}</span>
                      </div>
                      <div className="font-mono text-xs tabular-nums">
                        {f.awardedPoints === null ? (
                          <span className="text-pf-muted font-medium uppercase">
                            Unknown (max {f.maxPoints})
                          </span>
                        ) : (
                          <span
                            className={`font-semibold ${
                              f.status === 'failed'
                                ? 'text-pf-failed-text'
                                : f.status === 'passed'
                                  ? 'text-pf-verified-text'
                                  : 'text-pf-warning-text'
                            }`}
                          >
                            {f.awardedPoints} / {f.maxPoints} pts
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="w-full h-1.5 rounded-full bg-pf-surface overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          f.status === 'passed'
                            ? 'bg-pf-verified'
                            : f.status === 'failed'
                              ? 'bg-pf-failed'
                              : f.status === 'unknown'
                                ? 'bg-pf-border-hover'
                                : 'bg-pf-warning'
                        }`}
                        style={{ width: `${f.awardedPoints === null ? 0 : pct}%` }}
                      />
                    </div>

                    <p className="text-xs text-pf-secondary">{f.explanation}</p>
                    {f.deductions.length > 0 && (
                      <ul className="list-disc pl-4 text-[11px] text-pf-failed-text space-y-0.5">
                        {f.deductions.map((d, i) => (
                          <li key={i}>{d}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
