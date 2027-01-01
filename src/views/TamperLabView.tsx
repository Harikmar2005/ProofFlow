import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FlaskConical,
  Info,
  Loader2,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  TamperLabRunResultDTO,
  TamperLabScenarioMetaDTO,
} from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

export function TamperLabView() {
  const [scenarios, setScenarios] = useState<TamperLabScenarioMetaDTO[]>([]);
  const [selectedId, setSelectedId] =
    useState<TamperLabScenarioMetaDTO['scenarioId']>('modified_payload');
  const [result, setResult] = useState<TamperLabRunResultDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await apiFetch('/api/v1/tamper-lab/scenarios');
        const data = await parseJsonResponse<{ scenarios?: TamperLabScenarioMetaDTO[] }>(
          res,
          'Unable to load tamper scenarios',
        );
        if (!cancelled) {
          setScenarios(data.scenarios ?? []);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load tamper scenarios.');
        }
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function runScenario(scenarioId: TamperLabScenarioMetaDTO['scenarioId']) {
    setSelectedId(scenarioId);
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/tamper-lab/run', {
        method: 'POST',
        body: JSON.stringify({ scenarioId }),
      });
      const data = await parseJsonResponse<{ result: TamperLabRunResultDTO }>(
        res,
        'Failed to run tamper scenario',
      );
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute scenario.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            Tamper Detection Lab
          </h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Execute 7 isolated cryptographic attack scenarios against ephemeral signed workflows
          </p>
        </div>
        {result && (
          <button
            type="button"
            onClick={() => setResult(null)}
            className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reset Comparison</span>
          </button>
        )}
      </div>

      <div className="pf-card bg-pf-nav-active border-pf-accent/25 px-4 py-3 flex items-start gap-2.5 text-xs text-pf-secondary">
        <Info className="h-4 w-4 text-pf-accent-text shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong className="text-pf-text font-medium">100% Isolated Sandbox:</strong> Each run
          generates a fresh Ed25519 key pair and signed 4-agent trace purely in memory, mutates a
          cloned copy, and invokes the real ProofFlow verifier. Production data is never touched.
        </p>
      </div>

      {error && <ErrorState message={error} />}

      {/* Scenario Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
        {scenarios.map((sc) => {
          const active = selectedId === sc.scenarioId;
          return (
            <button
              key={sc.scenarioId}
              type="button"
              disabled={loading}
              onClick={() => void runScenario(sc.scenarioId)}
              className={`pf-card p-4 text-left flex flex-col justify-between gap-3 transition-colors disabled:opacity-60 ${
                active
                  ? 'border-pf-accent bg-pf-nav-active'
                  : 'hover:border-pf-border-hover hover:bg-pf-subtle'
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-xs font-semibold text-pf-text">{sc.label}</span>
                  {sc.testsTrustBoundary && (
                    <span className="text-[10px] font-mono text-pf-warning-text shrink-0">Boundary</span>
                  )}
                </div>
                <p className="text-[11px] text-pf-secondary leading-relaxed">{sc.shortDescription}</p>
              </div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-pf-accent-text">
                <Play className="h-3 w-3" aria-hidden="true" />
                <span>Run Scenario</span>
              </div>
            </button>
          );
        })}
      </div>

      {loading && (
        <div className="pf-card py-14 flex items-center justify-center gap-2.5 text-xs text-pf-secondary">
          <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
          <span>Running isolated cryptographic attack &amp; verification…</span>
        </div>
      )}

      {!loading && !result && (
        <div className="pf-card">
          <EmptyState
            icon={FlaskConical}
            title="Select an attack scenario above"
            description="Try Recomputed Hash Chain to see why trusted public-key pinning matters for detecting forged chains."
          />
        </div>
      )}

      {!loading && result && (
        <div className="space-y-5">
          {/* Side-by-side Original vs Modified */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl bg-pf-verified-bg border border-pf-verified/30 p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-pf-verified-text">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Original Record · VERIFIED</span>
              </div>
              <p className="text-xs text-pf-text leading-relaxed">{result.original.summary}</p>
              <div className="text-[11px] font-mono text-pf-secondary tabular-nums">
                Events: {result.original.eventCount} · Key Trust: {result.original.keyTrustLevel}
              </div>
            </div>

            <div className="rounded-xl bg-pf-failed-bg border border-pf-failed/35 p-5 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-pf-failed-text">
                <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Modified Clone ·{' '}
                  {result.tampered.verified ? 'BYPASSED' : result.tampered.status.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-pf-text leading-relaxed">{result.tampered.summary}</p>
              <div className="text-[11px] font-mono text-pf-secondary tabular-nums">
                Events: {result.tampered.eventCount} · Key Trust: {result.tampered.keyTrustLevel}
              </div>
            </div>
          </div>

          {/* Diff & Evidence Card */}
          <div className="pf-card p-6 space-y-5">
            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-pf-failed-text">
                First Detected Inconsistency
              </h3>
              <p className="mt-1.5 text-sm font-medium text-pf-text">
                {result.firstDetectedInconsistency}
              </p>
            </div>

            {result.eventChanges.length > 0 && (
              <div className="space-y-3">
                <h4 className="text-xs font-medium text-pf-secondary">Affected Events &amp; Diff</h4>
                <div className="overflow-x-auto rounded-lg border border-pf-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-pf-surface border-b border-pf-border text-pf-muted">
                      <tr>
                        <th className="py-2.5 px-3 font-medium">Event ID</th>
                        <th className="py-2.5 px-3 font-medium">Field</th>
                        <th className="py-2.5 px-3 font-medium">Original</th>
                        <th className="py-2.5 px-3 font-medium">Modified Clone</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-pf-border font-mono text-[11px]">
                      {result.eventChanges.map((ch, idx) => (
                        <tr key={idx} className="hover:bg-pf-surface">
                          <td className="py-2.5 px-3 text-pf-text whitespace-nowrap">
                            {ch.eventId}
                          </td>
                          <td className="py-2.5 px-3 text-pf-secondary whitespace-nowrap">
                            {ch.field}
                          </td>
                          <td className="py-2.5 px-3 text-pf-verified-text max-w-xs break-all">
                            {ch.before}
                          </td>
                          <td className="py-2.5 px-3 text-pf-failed-text max-w-xs break-all">
                            {ch.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {result.eventChanges.some((c) => c.field.toLowerCase().includes('hash')) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {result.eventChanges
                      .filter((c) => c.field.toLowerCase().includes('hash'))
                      .slice(0, 1)
                      .map((c, idx) => (
                        <div key={idx} className="contents">
                          <HashDisplay label={`Original ${c.field}`} value={c.before} tone="verified" />
                          <HashDisplay label={`Tampered ${c.field}`} value={c.after} tone="failed" />
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="rounded-lg bg-pf-bg border border-pf-border p-4 space-y-2">
                <div className="flex items-center gap-1.5 font-medium text-pf-text">
                  <ShieldCheck className="h-4 w-4 text-pf-verified-text" aria-hidden="true" />
                  <span>Supporting Cryptographic Evidence</span>
                </div>
                <ul className="list-disc pl-4 text-pf-secondary space-y-1">
                  {result.cryptographicEvidence.map((ev, i) => (
                    <li key={i}>{ev}</li>
                  ))}
                </ul>
              </div>
              <div className="rounded-lg bg-pf-warning-bg border border-pf-warning/30 p-4 space-y-2">
                <div className="font-medium text-pf-warning-text">Verification Limitations</div>
                <p className="text-pf-text leading-relaxed">{result.verificationLimitations}</p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
