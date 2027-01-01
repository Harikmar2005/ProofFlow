import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Loader2,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { IncidentRecordDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { copyToClipboard, formatDateTime } from '../lib/format.ts';
import { SeverityText } from '../components/StatusIndicator.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

interface IncidentInvestigationViewProps {
  onOpenTimeMachine: (executionId: string) => void;
  onOpenIntegrity: (executionId: string) => void;
  refreshToken: number;
}

export function IncidentInvestigationView({
  onOpenTimeMachine,
  onOpenIntegrity,
  refreshToken,
}: IncidentInvestigationViewProps) {
  const [incidents, setIncidents] = useState<IncidentRecordDTO[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'cryptographic' | 'heuristic'>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | 'critical' | 'high' | 'medium' | 'low'>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  async function loadInvestigations() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/investigations');
      const data = await parseJsonResponse<{ incidents?: IncidentRecordDTO[] }>(
        res,
        'Failed to load incident investigations',
      );
      const list = data.incidents ?? [];
      setIncidents(list);
      setSelectedId((curr) =>
        curr && list.some((i) => i.incidentId === curr) ? curr : (list[0]?.incidentId ?? null),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run investigations.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInvestigations();
  }, [refreshToken]);

  const filtered = useMemo(() => {
    return incidents.filter((i) => {
      if (categoryFilter !== 'all' && i.category !== categoryFilter) return false;
      if (severityFilter !== 'all' && i.severity !== severityFilter) return false;
      return true;
    });
  }, [incidents, categoryFilter, severityFilter]);

  const active = useMemo(
    () => filtered.find((i) => i.incidentId === selectedId) ?? filtered[0] ?? null,
    [filtered, selectedId],
  );

  const cryptoCount = incidents.filter((i) => i.category === 'cryptographic').length;
  const heuristicCount = incidents.filter((i) => i.category === 'heuristic').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            Incident Investigation
          </h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Triage cryptographically confirmed integrity violations and heuristic anomalies
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadInvestigations()}
          className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs shrink-0"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Re-scan</span>
        </button>
      </div>

      {/* Category Summary Filter Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          className={`pf-card p-4 text-left transition-colors ${
            categoryFilter === 'all'
              ? 'border-pf-accent bg-pf-nav-active'
              : 'hover:border-pf-border-hover'
          }`}
        >
          <div className="text-xs text-pf-secondary">Total Findings</div>
          <div className="mt-1 font-mono text-2xl font-semibold text-pf-text tabular-nums">
            {incidents.length}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setCategoryFilter('cryptographic')}
          className={`pf-card p-4 text-left transition-colors ${
            categoryFilter === 'cryptographic'
              ? 'border-pf-failed bg-pf-failed-bg'
              : 'hover:border-pf-border-hover'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-pf-failed-text">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Cryptographic Violations</span>
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-pf-failed-text tabular-nums">
            {cryptoCount}
          </div>
        </button>
        <button
          type="button"
          onClick={() => setCategoryFilter('heuristic')}
          className={`pf-card p-4 text-left transition-colors ${
            categoryFilter === 'heuristic'
              ? 'border-pf-warning bg-pf-warning-bg'
              : 'hover:border-pf-border-hover'
          }`}
        >
          <div className="flex items-center gap-1.5 text-xs font-medium text-pf-warning-text">
            <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Heuristic Anomalies</span>
          </div>
          <div className="mt-1 font-mono text-2xl font-semibold text-pf-warning-text tabular-nums">
            {heuristicCount}
          </div>
        </button>
      </div>

      {/* Severity Filter */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-pf-muted">Severity:</span>
        {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
          <button
            key={sev}
            type="button"
            onClick={() => setSeverityFilter(sev)}
            className={`px-2.5 py-1 rounded-md capitalize border transition-colors ${
              severityFilter === sev
                ? 'bg-pf-surface border-pf-border-hover text-pf-text'
                : 'border-transparent text-pf-secondary hover:text-pf-text'
            }`}
          >
            {sev}
          </button>
        ))}
      </div>

      {error && <ErrorState message={error} onRetry={() => void loadInvestigations()} />}

      {loading ? (
        <div className="pf-card py-16 flex justify-center">
          <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="pf-card">
          <EmptyState
            icon={ShieldCheck}
            title="No incidents match your filter"
            description="All inspected execution records passed checks without flagged violations in this category."
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Incident List */}
          <div className="lg:col-span-5 space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
            {filtered.map((inc) => {
              const isSelected = active?.incidentId === inc.incidentId;
              const isCrypto = inc.category === 'cryptographic';
              return (
                <button
                  key={inc.incidentId}
                  type="button"
                  onClick={() => setSelectedId(inc.incidentId)}
                  className={`w-full pf-card p-4 text-left space-y-1.5 transition-colors ${
                    isSelected
                      ? 'border-pf-accent bg-pf-surface'
                      : 'hover:border-pf-border-hover hover:bg-pf-subtle'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-[11px] font-medium ${
                        isCrypto ? 'text-pf-failed-text' : 'text-pf-warning-text'
                      }`}
                    >
                      {isCrypto ? 'Cryptographic' : 'Heuristic'}
                    </span>
                    <SeverityText severity={inc.severity} />
                  </div>
                  <div className="text-xs font-medium text-pf-text">{inc.title}</div>
                  <div className="text-[11px] font-mono text-pf-muted truncate">
                    {inc.executionId} · {inc.workflowName}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail Pane */}
          {active && (
            <div className="lg:col-span-7 pf-card p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-pf-border pb-4">
                <div className="space-y-1 min-w-0">
                  <div
                    className={`text-[11px] font-semibold uppercase tracking-wider ${
                      active.category === 'cryptographic' ? 'text-pf-failed-text' : 'text-pf-warning-text'
                    }`}
                  >
                    {active.category === 'cryptographic'
                      ? 'Cryptographically Confirmed Violation'
                      : 'Heuristic Anomaly (Not Proof of Tampering)'}
                  </div>
                  <h2 className="text-lg font-semibold text-pf-text">{active.title}</h2>
                  <div className="text-xs font-mono text-pf-muted">
                    {active.workflowName} ({active.workflowId}) · {active.executionId}
                  </div>
                </div>
                <SeverityText severity={active.severity} />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                  <div className="font-medium text-pf-text">First Detected Inconsistency</div>
                  <p className="mt-1 text-pf-secondary leading-relaxed">{active.firstInconsistency}</p>
                </div>
                <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                  <div className="font-medium text-pf-text">Affected Agents</div>
                  <div className="mt-1.5 text-[11px] font-mono text-pf-accent-text">
                    {active.affectedAgents.length > 0
                      ? active.affectedAgents.join(' · ')
                      : 'None identified'}
                  </div>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-medium text-pf-text">Supporting Evidence</div>
                <ul className="space-y-1.5">
                  {active.evidence.map((ev, i) => (
                    <li
                      key={i}
                      className="rounded-lg bg-pf-bg border border-pf-border px-3 py-2 font-mono text-[11px] text-pf-text flex items-start justify-between gap-2"
                    >
                      <span className="break-words min-w-0">{ev}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await copyToClipboard(ev);
                          setCopiedIdx(i);
                          setTimeout(() => setCopiedIdx(null), 1500);
                        }}
                        aria-label="Copy evidence line"
                        className="shrink-0 p-1 rounded hover:bg-pf-surface text-pf-muted hover:text-pf-text"
                      >
                        {copiedIdx === i ? (
                          <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-pf-failed-bg border border-pf-failed/30 p-3.5">
                  <div className="font-medium text-pf-failed-text">Potential Impact</div>
                  <p className="mt-1 text-pf-text leading-relaxed">{active.potentialImpact}</p>
                </div>
                <div className="rounded-lg bg-pf-verified-bg border border-pf-verified/30 p-3.5">
                  <div className="font-medium text-pf-verified-text">Recommended Remediation</div>
                  <p className="mt-1 text-pf-text leading-relaxed">{active.remediation}</p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <button
                  type="button"
                  onClick={() => onOpenTimeMachine(active.executionId)}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                >
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Replay in Time Machine</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenIntegrity(active.executionId)}
                  className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
                  <span>Inspect Hash Chain</span>
                </button>
              </div>

              <div className="space-y-2 pt-3 border-t border-pf-border">
                <h3 className="text-xs font-semibold text-pf-text">Investigation Timeline</h3>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {active.timeline.map((t, idx) => (
                    <div
                      key={idx}
                      className={`rounded-lg border px-3 py-2 text-[11px] flex items-start justify-between gap-3 ${
                        t.kind === 'violation'
                          ? 'bg-pf-failed-bg border-pf-failed/35 text-pf-failed-text'
                          : t.kind === 'anomaly'
                            ? 'bg-pf-warning-bg border-pf-warning/35 text-pf-warning-text'
                            : 'bg-pf-bg border-pf-border text-pf-secondary'
                      }`}
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-pf-text">{t.label}</span>
                        {t.agentName && (
                          <span className="ml-1.5 font-mono text-[10px] text-pf-muted">
                            [{t.agentName}]
                          </span>
                        )}
                        <div className="truncate">{t.detail}</div>
                      </div>
                      <span className="font-mono text-[10px] text-pf-muted shrink-0">
                        {formatDateTime(t.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
