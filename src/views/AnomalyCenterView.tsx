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
        <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Anomaly Center</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Explainable rule-based detection across unexpected tools, unknown agents, broken hash chains, missing parents, and execution failures
        </p>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 md:grid-cols-5 pf-card divide-y md:divide-y-0 md:divide-x divide-[#E5EAF1]">
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Open Alerts</div>
          <div className="mt-1 text-2xl font-mono font-bold text-[#172033] tabular-nums">{counts.open}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Critical</div>
          <div className="mt-1 text-2xl font-mono font-bold text-[#DC2626] tabular-nums">{counts.critical}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">High</div>
          <div className="mt-1 text-2xl font-mono font-bold text-[#C2410C] tabular-nums">{counts.high}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Medium</div>
          <div className="mt-1 text-2xl font-mono font-bold text-[#B45309] tabular-nums">{counts.medium}</div>
        </div>
        <div className="p-4">
          <div className="text-xs text-[#64748B]">Low / Info</div>
          <div className="mt-1 text-2xl font-mono font-bold text-[#4338CA] tabular-nums">{counts.low}</div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search alert ID, execution, or detection reason..."
            className="w-full rounded-xl bg-white border border-[#E5EAF1] pl-9 pr-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:outline-none shadow-2xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | AnomalySeverity)}
            className="rounded-xl bg-white border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] focus:border-[#0D9488] focus:outline-none shadow-2xs"
          >
            <option value="all">All severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
            <option value="informational">Informational</option>
          </select>

          <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#E5EAF1] shadow-2xs">
            {(['all', 'open', 'investigating', 'acknowledged'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors ${
                  statusFilter === st
                    ? 'bg-teal-50 text-[#0F766E] border border-teal-100'
                    : 'text-[#64748B] border border-transparent hover:text-[#172033] hover:bg-slate-50'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Split Table + Investigation Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-8 pf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                  <th className="py-3 px-4 font-medium">Alert ID</th>
                  <th className="py-3 px-3 font-medium">Severity</th>
                  <th className="py-3 px-3 font-medium">Description</th>
                  <th className="py-3 px-3 font-medium">Execution</th>
                  <th className="py-3 px-3 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium text-right">Detected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF1]">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center">
                      <Loader2 className="h-5 w-5 animate-spin text-[#0D9488] mx-auto" />
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-12 text-center text-[#94A3B8]">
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
                          isActive ? 'bg-teal-50/60' : 'hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <td className="py-3 px-4 font-mono text-[#475569] whitespace-nowrap">
                          {alert.alertId}
                        </td>
                        <td className="py-3 px-3">
                          <SeverityText severity={alert.severity} />
                        </td>
                        <td className="py-3 px-3 max-w-xs">
                          <div className="font-semibold text-[#172033]">
                            {formatAnomalyTypeLabel(alert.anomalyType)}
                          </div>
                          <p className="text-[#64748B] truncate">{alert.description}</p>
                        </td>
                        <td className="py-3 px-3 font-mono font-medium text-[#0D9488] whitespace-nowrap">
                          {alert.executionRef ?? '—'}
                        </td>
                        <td className="py-3 px-3">
                          <AnomalyStatusText status={alert.status} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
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
        <div className="xl:col-span-4 pf-card p-5">
          {!selected ? (
            <p className="text-xs text-[#94A3B8] py-10 text-center">
              Select an alert row to view its detection rule rationale, jump to the affected execution, or acknowledge it.
            </p>
          ) : (
            <div className="space-y-4 text-xs">
              <div className="pb-3 border-b border-[#E5EAF1]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[#64748B]">{selected.alertId}</span>
                  <SeverityText severity={selected.severity} />
                </div>
                <h2 className="mt-1.5 text-base font-semibold text-[#172033]">
                  {formatAnomalyTypeLabel(selected.anomalyType)}
                </h2>
                <p className="mt-1 text-[#475569] leading-relaxed">{selected.description}</p>
              </div>

              <div>
                <div className="text-[#64748B] font-medium mb-1">Detection Reason</div>
                <p className="text-[#172033] bg-[#F8FAFC] border border-[#E5EAF1] rounded-lg p-3 leading-relaxed">
                  {selected.detectionReason}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[#94A3B8]">Status</div>
                  <div className="mt-0.5">
                    <AnomalyStatusText status={selected.status} />
                  </div>
                </div>
                <div>
                  <div className="text-[#94A3B8]">Affected Event</div>
                  <div className="mt-0.5 font-mono text-[#475569]">{selected.eventId ?? '—'}</div>
                </div>
              </div>

              {selected.executionRef && (
                <div className="flex items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => onInspectExecution(selected.executionRef!)}
                    className="text-xs font-semibold text-[#0D9488] hover:underline"
                  >
                    Inspect Execution
                  </button>
                  <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onVerifyExecution(selected.executionRef!)}
                    className="text-xs font-semibold text-[#15803D] hover:underline"
                  >
                    Verify Chain
                  </button>
                </div>
              )}

              <div className="pt-3 border-t border-[#E5EAF1] space-y-2.5">
                <label htmlFor="res-notes" className="block font-medium text-[#475569]">
                  Investigation / Resolution Notes
                </label>
                <textarea
                  id="res-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Document findings or remediation steps..."
                  className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => updateAlertStatus(selected.alertId, 'investigating', notes)}
                    className="flex-1 px-3 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 disabled:opacity-60 transition-colors"
                  >
                    Investigate
                  </button>
                  <button
                    type="button"
                    disabled={updatingId === selected.alertId}
                    onClick={() => updateAlertStatus(selected.alertId, 'acknowledged', notes)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-[#16A34A] rounded-xl hover:bg-[#15803D] disabled:opacity-60 transition-colors"
                  >
                    <Check className="h-3.5 w-3.5" />
                    <span>Acknowledge</span>
                  </button>
                </div>
              </div>

              {selected.acknowledgedBy && (
                <p className="text-[11px] text-[#94A3B8]">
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
