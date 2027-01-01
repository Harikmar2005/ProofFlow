import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Search, ShieldCheck } from 'lucide-react';
import type { AnomalyDTO, AnomalySeverity, AnomalyStatus } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatAnomalyTypeLabel, formatDateTime } from '../lib/format.ts';
import { AnomalyStatusText, SeverityText } from '../components/StatusIndicator.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

interface AnomalyCenterViewProps {
  onInspectExecution: (executionId: string) => void;
  onVerifyExecution: (executionId: string) => void;
  onDataChanged: () => void;
  refreshToken: number;
}

export function AnomalyCenterView({
  onInspectExecution,
  onVerifyExecution,
  onDataChanged,
  refreshToken,
}: AnomalyCenterViewProps) {
  const [alerts, setAlerts] = useState<AnomalyDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [severityFilter, setSeverityFilter] = useState<'all' | AnomalySeverity>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AnomalyStatus>('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AnomalyDTO | null>(null);
  const [notes, setNotes] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  async function loadAlerts() {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/anomalies');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load anomalies.');
      setAlerts(data.anomalies ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load anomaly center.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAlerts();
  }, [refreshToken]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (!q) return true;
      return (
        a.alertId.toLowerCase().includes(q) ||
        a.description.toLowerCase().includes(q) ||
        a.detectionReason.toLowerCase().includes(q) ||
        (a.executionRef ?? '').toLowerCase().includes(q)
      );
    });
  }, [alerts, severityFilter, statusFilter, search]);

  async function updateAlertStatus(alertId: string, nextStatus: AnomalyStatus, noteText?: string) {
    setUpdatingId(alertId);
    setError(null);
    try {
      const res = await apiFetch(`/api/v1/anomalies/${encodeURIComponent(alertId)}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus, resolutionNotes: noteText }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update alert.');
      setAlerts((prev) => prev.map((a) => (a.alertId === alertId ? data.anomaly : a)));
      if (selected?.alertId === alertId) {
        setSelected(data.anomaly);
      }
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update alert status.');
    } finally {
      setUpdatingId(null);
    }
  }

  const counts = useMemo(
    () => ({
      critical: alerts.filter((a) => a.severity === 'critical').length,
      high: alerts.filter((a) => a.severity === 'high').length,
      medium: alerts.filter((a) => a.severity === 'medium').length,
      low: alerts.filter((a) => a.severity === 'low' || a.severity === 'informational').length,
      open: alerts.filter((a) => a.status === 'open').length,
    }),
    [alerts],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Anomaly Center</h1>
        <p className="mt-1 text-sm text-pf-secondary">
          Rule-based alerts across unexpected tools, unregistered agents, broken hash chains, and
          failures
        </p>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 md:grid-cols-5 pf-card divide-y md:divide-y-0 md:divide-x divide-pf-border">
        <div className="p-4">
          <div className="text-xs text-pf-muted">Open Alerts</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-pf-text tabular-nums">
            {counts.open}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-pf-muted">Critical</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-pf-failed-text tabular-nums">
            {counts.critical}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-pf-muted">High</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-orange-700 dark:text-orange-400 tabular-nums">
            {counts.high}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-pf-muted">Medium</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-pf-warning-text tabular-nums">
            {counts.medium}
          </div>
        </div>
        <div className="p-4">
          <div className="text-xs text-pf-muted">Low / Info</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-pf-accent-text tabular-nums">
            {counts.low}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-3.5 w-3.5 text-pf-muted absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search alert ID, execution, or rationale..."
            aria-label="Search anomalies"
            className="pf-input w-full pl-8 pr-3 py-2 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | AnomalySeverity)}
            className="pf-input px-3 py-2 text-xs"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="informational">Informational</option>
          </select>

          <div className="flex items-center gap-0.5 p-1 rounded-lg bg-pf-card border border-pf-border">
            {(['all', 'open', 'investigating', 'acknowledged'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === st
                    ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                    : 'text-pf-secondary border border-transparent hover:text-pf-text'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => void loadAlerts()} />}

      {/* Table + Investigation Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 pf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                  <th className="py-2.5 px-4 font-medium">Alert ID</th>
                  <th className="py-2.5 px-3 font-medium">Severity</th>
                  <th className="py-2.5 px-3 font-medium">Description</th>
                  <th className="py-2.5 px-3 font-medium">Execution</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pf-border">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center">
                      <Loader2 className="h-5 w-5 animate-spin text-pf-accent mx-auto" />
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-0">
                      <EmptyState
                        icon={ShieldCheck}
                        title="No matching alerts"
                        description="Adjust your search or severity filters to view other alerts."
                      />
                    </td>
                  </tr>
                ) : (
                  filtered.map((alert) => {
                    const isActive = selected?.alertId === alert.alertId;
                    return (
                      <tr
                        key={alert.alertId}
                        onClick={() => {
                          setSelected(alert);
                          setNotes(alert.resolutionNotes ?? '');
                        }}
                        className={`transition-colors cursor-pointer ${
                          isActive ? 'bg-pf-nav-active' : 'hover:bg-pf-surface'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-pf-secondary whitespace-nowrap">
                          {alert.alertId}
                        </td>
                        <td className="py-3 px-3">
                          <SeverityText severity={alert.severity} />
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-medium text-pf-text">
                            {formatAnomalyTypeLabel(alert.anomalyType)}
                          </div>
                          <p className="text-pf-muted truncate">{alert.description}</p>
                        </td>
                        <td className="py-3 px-3 font-mono font-medium text-pf-accent-text whitespace-nowrap">
                          {alert.executionRef ?? '—'}
                        </td>
                        <td className="py-3 px-3">
                          <AnomalyStatusText status={alert.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-pf-muted whitespace-nowrap">
                          {formatDateTime(alert.detectedAt)}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Detail Pane */}
        <div className="xl:col-span-4 pf-card p-5">
          {!selected ? (
            <p className="text-xs text-pf-muted py-10 text-center">
              Select an alert row to view its rationale, inspect the execution, or acknowledge it.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="pb-3 border-b border-pf-border">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-pf-muted">{selected.alertId}</span>
                  <SeverityText severity={selected.severity} />
                </div>
                <h2 className="mt-1.5 text-base font-semibold text-pf-text">
                  {formatAnomalyTypeLabel(selected.anomalyType)}
                </h2>
                <p className="mt-1 text-pf-secondary leading-relaxed">{selected.description}</p>
              </div>

              <div>
                <div className="text-pf-secondary font-medium mb-1">Detection Rationale</div>
                <p className="text-pf-text bg-pf-bg border border-pf-border rounded-lg p-3 leading-relaxed">
                  {selected.detectionReason}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-pf-muted">Status</div>
                  <div className="mt-0.5">
                    <AnomalyStatusText status={selected.status} />
                  </div>
                </div>
                <div>
                  <div className="text-pf-muted">Affected Event</div>
                  <div className="mt-0.5 font-mono text-pf-secondary">{selected.eventId ?? '—'}</div>
                </div>
              </div>

              {selected.executionRef && (
                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectExecution(selected.executionRef!)}
                    className="text-xs font-medium text-pf-accent-text hover:text-pf-accent"
                  >
                    Inspect Execution
                  </button>
                  <span className="text-pf-border-hover" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onVerifyExecution(selected.executionRef!)}
                    className="text-xs font-medium text-pf-verified-text hover:underline"
                  >
                    Verify Chain
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-pf-border space-y-2.5">
                <label htmlFor="res-notes" className="block font-medium text-pf-secondary">
                  Investigation Notes
                </label>
                <textarea
                  id="res-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Document findings or remediation..."
                  className="pf-input w-full px-3 py-2 text-xs"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => void updateAlertStatus(selected.alertId, 'investigating', notes)}
                    className="pf-btn-secondary flex-1 px-3 py-2 text-xs disabled:opacity-50"
                  >
                    Investigate
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => void updateAlertStatus(selected.alertId, 'acknowledged', notes)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-pf-verified hover:opacity-90 rounded-lg disabled:opacity-50 transition-colors"
                  >
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Acknowledge</span>
                  </button>
                </div>
              </div>

              {selected.acknowledgedBy && (
                <p className="text-[11px] text-pf-muted">
                  Acknowledged by {selected.acknowledgedBy} ·{' '}
                  {formatDateTime(selected.acknowledgedAt)}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
