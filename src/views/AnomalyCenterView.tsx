import { useEffect, useMemo, useState } from 'react';
import { Check, Loader2, Search } from 'lucide-react';
import type { AnomalyDTO, AnomalySeverity, AnomalyStatus } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatAnomalyTypeLabel, formatDateTime } from '../lib/format.ts';
import { AnomalyStatusText, SeverityText } from '../components/StatusIndicator.tsx';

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
    loadAlerts();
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
        <h1 className="text-2xl font-semibold tracking-tight text-white">Anomaly Center</h1>
        <p className="mt-1 text-sm text-slate-400">
          Explainable rule-based detection across unexpected tools, unknown agents, broken hash chains, missing parents, and execution failures
        </p>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 md:grid-cols-5 rounded-xl bg-[#111826] border border-slate-800/80 divide-y md:divide-y-0 md:divide-x divide-slate-800/70">
        <div className="p-4">
          <div className="text-xs text-slate-400">Open Alerts</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-white tabular-nums">{counts.open}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-400">Critical</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-rose-400 tabular-nums">{counts.critical}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-400">High</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-orange-400 tabular-nums">{counts.high}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-400">Medium</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-amber-400 tabular-nums">{counts.medium}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-slate-400">Low / Info</div>
          <div className="mt-1 text-2xl font-mono font-semibold text-sky-400 tabular-nums">{counts.low}</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search alert ID, execution, or detection reason..."
            className="w-full rounded-lg bg-[#111826] border border-slate-800 pl-9 pr-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | AnomalySeverity)}
            className="rounded-lg bg-[#111826] border border-slate-800 px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="informational">Informational</option>
          </select>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#111826] border border-slate-800">
            {(['all', 'open', 'investigating', 'acknowledged'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors ${
                  statusFilter === st ? 'bg-[#1E293B] text-white' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-[#111826] border border-rose-500/40 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Split Table + Investigation Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 rounded-xl bg-[#111826] border border-slate-800/80 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-3 px-4 font-medium">Alert ID</th>
                  <th className="py-3 px-3 font-medium">Severity</th>
                  <th className="py-3 px-3 font-medium">Description</th>
                  <th className="py-3 px-3 font-medium">Execution</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center">
                      <Loader2 className="h-5 w-5 animate-spin text-cyan-400 mx-auto" />
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-slate-500">
                      No anomaly alerts match your filter.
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
                          isActive ? 'bg-[#172133]' : 'hover:bg-[#172133]/60'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                          {alert.alertId}
                        </td>
                        <td className="py-3 px-3">
                          <SeverityText severity={alert.severity} />
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-medium text-white">
                            {formatAnomalyTypeLabel(alert.anomalyType)}
                          </div>
                          <p className="text-slate-400 truncate">{alert.description}</p>
                        </td>
                        <td className="py-3 px-3 font-mono text-cyan-400 whitespace-nowrap">
                          {alert.executionRef ?? '—'}
                        </td>
                        <td className="py-3 px-3">
                          <AnomalyStatusText status={alert.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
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

        {/* Investigation Panel */}
        <div className="xl:col-span-4 rounded-xl bg-[#111826] border border-slate-800/80 p-5">
          {!selected ? (
            <p className="text-xs text-slate-500 py-10 text-center">
              Select an alert row to view its detection rule rationale, jump to the affected execution, or acknowledge it.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="pb-3 border-b border-slate-800/80">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-slate-400">{selected.alertId}</span>
                  <SeverityText severity={selected.severity} />
                </div>
                <h2 className="mt-1.5 text-base font-semibold text-white">
                  {formatAnomalyTypeLabel(selected.anomalyType)}
                </h2>
                <p className="mt-1 text-slate-300 leading-relaxed">{selected.description}</p>
              </div>

              <div>
                <div className="text-slate-400 mb-1">Detection Reason</div>
                <p className="text-slate-200 bg-[#0B0F17] border border-slate-800 rounded-lg p-3 leading-relaxed">
                  {selected.detectionReason}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-slate-500">Status</div>
                  <div className="mt-0.5">
                    <AnomalyStatusText status={selected.status} />
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Affected Event</div>
                  <div className="mt-0.5 font-mono text-slate-300">{selected.eventId ?? '—'}</div>
                </div>
              </div>

              {selected.executionRef && (
                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectExecution(selected.executionRef!)}
                    className="text-xs font-medium text-cyan-400 hover:underline"
                  >
                    Inspect Execution
                  </button>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onVerifyExecution(selected.executionRef!)}
                    className="text-xs font-medium text-emerald-400 hover:underline"
                  >
                    Verify Chain
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
                <label htmlFor="res-notes" className="block text-slate-400">
                  Investigation / Resolution Notes
                </label>
                <textarea
                  id="res-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Document findings or remediation steps..."
                  className="w-full rounded-lg bg-[#0B0F17] border border-slate-800 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => updateAlertStatus(selected.alertId, 'investigating', notes)}
                    className="flex-1 px-3 py-2 text-xs font-medium text-cyan-300 bg-cyan-500/10 border border-cyan-500/35 rounded-lg hover:bg-cyan-500/20 disabled:opacity-60 transition-colors"
                  >
                    Investigate
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => updateAlertStatus(selected.alertId, 'acknowledged', notes)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-500 disabled:opacity-60 transition-colors"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Acknowledge</span>
                  </button>
                </div>
              </div>

              {selected.acknowledgedBy && (
                <p className="text-[11px] text-slate-500">
                  Acknowledged by {selected.acknowledgedBy} · {formatDateTime(selected.acknowledgedAt)}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
