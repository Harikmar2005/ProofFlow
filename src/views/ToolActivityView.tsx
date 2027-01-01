import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronDown, ChevronRight, Loader2, Search, Wrench } from 'lucide-react';
import type { ToolInvocationDTO, ToolStatDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { formatDateTime, formatDuration } from '../lib/format.ts';
import { ExecutionStatusText } from '../components/StatusIndicator.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';
import { useChartTheme } from '../lib/theme.tsx';

interface ToolActivityViewProps {
  onInspectExecution: (executionId: string) => void;
  refreshToken: number;
}

export function ToolActivityView({ onInspectExecution, refreshToken }: ToolActivityViewProps) {
  const chartTheme = useChartTheme();
  const [invocations, setInvocations] = useState<ToolInvocationDTO[]>([]);
  const [stats, setStats] = useState<ToolStatDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'failed'>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch('/api/v1/tools');
        const data = await parseJsonResponse<{
          invocations?: ToolInvocationDTO[];
          stats?: ToolStatDTO[];
        }>(res, 'Failed to load tool activity');
        if (!cancelled) {
          setInvocations(data.invocations ?? []);
          setStats(data.stats ?? []);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load tool calls.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invocations.filter((inv) => {
      if (statusFilter !== 'all' && inv.status !== statusFilter) return false;
      if (!q) return true;
      return (
        inv.toolName.toLowerCase().includes(q) ||
        inv.callingAgent.toLowerCase().includes(q) ||
        inv.executionId.toLowerCase().includes(q)
      );
    });
  }, [invocations, search, statusFilter]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Tool Activity</h1>
        <p className="mt-1 text-sm text-pf-secondary">
          External APIs, readers, and knowledge stores invoked by AI agents across executions
        </p>
      </div>

      {error && <ErrorState message={error} />}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="pf-card p-5">
          <h2 className="text-sm font-semibold text-pf-text">Tool Call Volume</h2>
          <p className="text-xs text-pf-secondary mb-4">Succeeded vs. failed invocations</p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} vertical={false} />
                <XAxis
                  dataKey="toolName"
                  tick={{ fill: chartTheme.axis, fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: chartTheme.axis, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: chartTheme.tooltipBg,
                    border: `1px solid ${chartTheme.tooltipBorder}`,
                    borderRadius: '8px',
                    boxShadow: 'var(--pf-shadow-elevated)',
                    fontSize: '12px',
                    color: chartTheme.tooltipText,
                  }}
                  itemStyle={{ color: chartTheme.tooltipSubtext }}
                />
                <Bar dataKey="successCount" name="Succeeded" fill={chartTheme.verified} radius={[4, 4, 0, 0]} />
                <Bar dataKey="failedCount" name="Failed" fill={chartTheme.failed} radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="pf-card p-5">
          <h2 className="text-sm font-semibold text-pf-text">Average Latency (ms)</h2>
          <p className="text-xs text-pf-secondary mb-4">Mean execution duration per tool</p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} vertical={false} />
                <XAxis
                  dataKey="toolName"
                  tick={{ fill: chartTheme.axis, fontSize: 10 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: chartTheme.axis, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: chartTheme.tooltipBg,
                    border: `1px solid ${chartTheme.tooltipBorder}`,
                    borderRadius: '8px',
                    boxShadow: 'var(--pf-shadow-elevated)',
                    fontSize: '12px',
                    color: chartTheme.tooltipText,
                  }}
                  itemStyle={{ color: chartTheme.tooltipSubtext }}
                />
                <Bar
                  dataKey="avgDurationMs"
                  name="Avg Latency (ms)"
                  fill={chartTheme.primary}
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="h-3.5 w-3.5 text-pf-muted absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by tool, calling agent, or execution ID..."
            aria-label="Filter tool activity"
            className="pf-input w-full pl-8 pr-3 py-2 text-xs"
          />
        </div>
        <div className="flex items-center gap-0.5 p-1 rounded-lg bg-pf-card border border-pf-border w-fit">
          {(['all', 'success', 'failed'] as const).map((st) => (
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

      {/* Log Table */}
      <div className="pf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-4 font-medium w-8" aria-label="Expand" />
                <th className="py-2.5 px-3 font-medium">Tool Name</th>
                <th className="py-2.5 px-3 font-medium">Calling Agent</th>
                <th className="py-2.5 px-3 font-medium">Execution</th>
                <th className="py-2.5 px-3 font-medium">Timestamp</th>
                <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                <th className="py-2.5 px-5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-pf-accent mx-auto" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-0">
                    <EmptyState
                      icon={Wrench}
                      title="No tool invocations found"
                      description="Adjust your search query or status filter."
                    />
                  </td>
                </tr>
              ) : (
                filtered.map((inv) => {
                  const isOpen = expandedId === inv.invocationId;
                  return (
                    <Fragment key={inv.invocationId}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : inv.invocationId)}
                        className="hover:bg-pf-surface transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 text-pf-muted">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </td>
                        <td className="py-3 px-3 font-medium text-pf-text whitespace-nowrap">
                          {inv.toolName}
                        </td>
                        <td className="py-3 px-3 text-pf-secondary whitespace-nowrap">
                          {inv.callingAgent}
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectExecution(inv.executionId);
                            }}
                            className="font-mono font-medium text-pf-accent-text hover:underline whitespace-nowrap"
                          >
                            {inv.executionId}
                          </button>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-pf-muted whitespace-nowrap">
                          {formatDateTime(inv.invokedAt)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-text">
                          {formatDuration(inv.durationMs)}
                        </td>
                        <td className="py-3 px-5">
                          <ExecutionStatusText status={inv.status} />
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-pf-surface">
                          <td colSpan={7} className="px-6 py-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                              <div>
                                <div className="text-pf-secondary font-medium mb-1.5">
                                  Input Metadata
                                </div>
                                <pre className="font-mono text-[11px] text-pf-text bg-pf-code-bg border border-pf-border rounded-lg p-3 overflow-x-auto">
                                  {JSON.stringify(inv.inputMetadata, null, 2)}
                                </pre>
                              </div>
                              <div>
                                <div className="text-pf-secondary font-medium mb-1.5">
                                  Output Metadata
                                </div>
                                <pre className="font-mono text-[11px] text-pf-text bg-pf-code-bg border border-pf-border rounded-lg p-3 overflow-x-auto">
                                  {JSON.stringify(inv.outputMetadata, null, 2)}
                                </pre>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
