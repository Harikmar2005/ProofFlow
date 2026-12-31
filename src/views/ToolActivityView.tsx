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
import { ChevronDown, ChevronRight, Loader2, Search } from 'lucide-react';
import type { ToolInvocationDTO, ToolStatDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDateTime, formatDuration } from '../lib/format.ts';
import { ExecutionStatusText } from '../components/StatusIndicator.tsx';

interface ToolActivityViewProps {
  onInspectExecution: (executionId: string) => void;
  refreshToken: number;
}

export function ToolActivityView({ onInspectExecution, refreshToken }: ToolActivityViewProps) {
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
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load tool activity.');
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
    load();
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
        <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Tool Activity</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Track external APIs, readers, and knowledge stores invoked by AI agents across all executions
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="pf-card p-5">
          <h2 className="text-sm font-semibold text-[#172033]">Tool Call Volume</h2>
          <p className="text-xs text-[#64748B] mb-4">Succeeded vs. failed invocations by tool</p>
          <div className="h-60 bg-white">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF1" vertical={false} />
                <XAxis dataKey="toolName" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5EAF1',
                    borderRadius: '10px',
                    boxShadow: '0 4px 12px rgba(23, 32, 51, 0.08)',
                    fontSize: '12px',
                    color: '#172033',
                  }}
                />
                <Bar dataKey="successCount" name="Succeeded" fill="#0D9488" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failedCount" name="Failed" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="pf-card p-5">
          <h2 className="text-sm font-semibold text-[#172033]">Average Latency (ms)</h2>
          <p className="text-xs text-[#64748B] mb-4">Mean execution duration per external tool</p>
          <div className="h-60 bg-white">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={stats} margin={{ top: 8, right: 12, left: -10, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF1" vertical={false} />
                <XAxis dataKey="toolName" tick={{ fill: '#64748B', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#64748B', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    border: '1px solid #E5EAF1',
                    borderRadius: '10px',
                    boxShadow: '0 4px 12px rgba(23, 32, 51, 0.08)',
                    fontSize: '12px',
                    color: '#172033',
                  }}
                />
                <Bar dataKey="avgDurationMs" name="Avg Latency (ms)" fill="#6366F1" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by tool, calling agent, or execution ID..."
            className="w-full rounded-xl bg-white border border-[#E5EAF1] pl-9 pr-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:outline-none shadow-2xs"
          />
        </div>
        <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#E5EAF1] shadow-2xs w-fit">
          {(['all', 'success', 'failed'] as const).map((st) => (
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

      {/* Invocation Log */}
      <div className="pf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-3 px-4 font-medium w-8" aria-label="Expand" />
                <th className="py-3 px-3 font-medium">Tool Name</th>
                <th className="py-3 px-3 font-medium">Calling Agent</th>
                <th className="py-3 px-3 font-medium">Execution</th>
                <th className="py-3 px-3 font-medium">Timestamp</th>
                <th className="py-3 px-3 font-medium text-right">Duration</th>
                <th className="py-3 px-5 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {loading ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-[#0D9488] mx-auto" />
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-[#94A3B8]">
                    No tool invocations match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((inv) => {
                  const isOpen = expandedId === inv.invocationId;
                  return (
                    <Fragment key={inv.invocationId}>
                      <tr
                        onClick={() => setExpandedId(isOpen ? null : inv.invocationId)}
                        className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                      >
                        <td className="py-3 px-4 text-[#94A3B8]">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5" />
                          )}
                        </td>
                        <td className="py-3 px-3 font-semibold text-[#172033] whitespace-nowrap">
                          {inv.toolName}
                        </td>
                        <td className="py-3 px-3 text-[#475569] whitespace-nowrap">
                          {inv.callingAgent}
                        </td>
                        <td className="py-3 px-3">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectExecution(inv.executionId);
                            }}
                            className="font-mono font-medium text-[#0D9488] hover:underline whitespace-nowrap"
                          >
                            {inv.executionId}
                          </button>
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                          {formatDateTime(inv.invokedAt)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-[#172033]">
                          {formatDuration(inv.durationMs)}
                        </td>
                        <td className="py-3 px-5">
                          <ExecutionStatusText status={inv.status} />
                        </td>
                      </tr>
                      {isOpen && (
                        <tr key={`${inv.invocationId}-detail`} className="bg-[#F8FAFC]">
                          <td colSpan={7} className="px-6 py-4">
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                              <div>
                                <div className="text-[#64748B] font-medium mb-1.5">Input Metadata</div>
                                <pre className="font-mono text-[11px] text-[#172033] bg-white border border-[#E5EAF1] rounded-lg p-3 overflow-x-auto">
                                  {JSON.stringify(inv.inputMetadata, null, 2)}
                                </pre>
                              </div>
                              <div>
                                <div className="text-[#64748B] font-medium mb-1.5">Output Metadata</div>
                                <pre className="font-mono text-[11px] text-[#172033] bg-white border border-[#E5EAF1] rounded-lg p-3 overflow-x-auto">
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
