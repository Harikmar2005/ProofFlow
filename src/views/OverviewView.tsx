import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight, Play, ShieldCheck } from 'lucide-react';
import type { NavSection, OverviewStatsDTO } from '../shared/types.ts';
import { formatAnomalyTypeLabel, formatDuration, formatRelativeTime } from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText, SeverityText } from '../components/StatusIndicator.tsx';

interface OverviewViewProps {
  data: OverviewStatsDTO | null;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onNavigate: (section: NavSection) => void;
  onInspectExecution: (executionId: string) => void;
  onVerifyExecution: (executionId: string) => void;
  onOpenDemoModal: () => void;
}

const CHART_COLORS = ['#3B82F6', '#22D3EE', '#8B5CF6', '#6366F1', '#14B8A6'];

export function OverviewView({
  data,
  loading,
  error,
  onRetry,
  onNavigate,
  onInspectExecution,
  onVerifyExecution,
  onOpenDemoModal,
}: OverviewViewProps) {
  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="h-24 rounded-xl bg-[#111826] border border-slate-800/70 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="h-72 rounded-xl bg-[#111826] border border-slate-800/70 animate-pulse" />
          <div className="h-72 rounded-xl bg-[#111826] border border-slate-800/70 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="rounded-xl bg-[#111826] border border-slate-800 p-8 text-center">
        <p className="text-sm text-rose-400">{error || 'Unable to load ProofFlow metrics.'}</p>
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  const metrics = [
    { label: 'Total Workflows', value: data.totalWorkflows.toLocaleString(), sub: 'Registered pipelines' },
    { label: 'Total Executions', value: data.totalExecutions.toLocaleString(), sub: 'PostgreSQL recorded traces' },
    { label: 'Successful Executions', value: data.successfulExecutions.toLocaleString(), sub: 'Completed normally', accent: 'text-emerald-400' },
    { label: 'Failed Executions', value: data.failedExecutions.toLocaleString(), sub: 'Error or timeout exit', accent: data.failedExecutions > 0 ? 'text-rose-400' : 'text-slate-200' },
    { label: 'Recorded Events', value: data.recordedEvents.toLocaleString(), sub: 'SHA-256 chained records' },
    {
      label: 'Integrity Verification Rate',
      value: `${data.integrityVerificationRate}%`,
      sub: `${data.verifiedExecutions} verified · ${data.tamperedExecutions} tampered`,
      accent: data.tamperedExecutions > 0 ? 'text-amber-400' : 'text-cyan-400',
    },
    {
      label: 'Detected Anomalies',
      value: data.detectedAnomalies.toLocaleString(),
      sub: `${data.openCriticalAnomalies} open critical or high`,
      accent: data.openCriticalAnomalies > 0 ? 'text-rose-400' : 'text-slate-200',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header summary strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Verifiable AI Workflow Overview
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Every AI action, tool call, and handoff recorded with cryptographic hash chaining · Demo dataset labeled inline
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('integrity')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#111826] border border-slate-700/70 rounded-lg hover:bg-[#172133] transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
            <span>Verify Integrity</span>
          </button>
          <button
            type="button"
            onClick={onOpenDemoModal}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run Demo Trace</span>
          </button>
        </div>
      </div>

      {/* KPI Metrics — single hairline container divided cleanly, no card soup */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 rounded-xl bg-[#111826] border border-slate-800/80 divide-y md:divide-y-0 md:divide-x divide-slate-800/70 overflow-hidden">
        {metrics.map((m) => (
          <div key={m.label} className="p-4 flex flex-col justify-between min-w-0">
            <span className="text-xs text-slate-400 leading-snug">{m.label}</span>
            <span className={`mt-2.5 text-2xl font-semibold font-mono tabular-nums tracking-tight ${m.accent ?? 'text-white'}`}>
              {m.value}
            </span>
            <span className="mt-1 text-[11px] text-slate-500 truncate">{m.sub}</span>
          </div>
        ))}
      </div>

      {/* Charts Row 1 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Workflow Execution Activity</h2>
              <p className="text-xs text-slate-400">Recorded events and runs across recent days</p>
            </div>
            <span className="text-xs font-mono text-cyan-400 tabular-nums">
              {data.recordedEvents} total events
            </span>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.activitySeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="pfEventsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22D3EE" stopOpacity={0.32} />
                    <stop offset="95%" stopColor="#22D3EE" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                <XAxis dataKey="label" tick={{ fill: '#8B9BB4', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#8B9BB4', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0F17',
                    border: '1px solid rgba(148,163,184,0.22)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#E6ECF5',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="events"
                  name="Recorded Events"
                  stroke="#22D3EE"
                  strokeWidth={2}
                  fill="url(#pfEventsGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Successful vs. Failed Executions</h2>
              <p className="text-xs text-slate-400">Outcome distribution per day</p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="text-emerald-400">Success: {data.successfulExecutions}</span>
              <span aria-hidden="true">·</span>
              <span className="text-rose-400">Failed: {data.failedExecutions}</span>
            </div>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.activitySeries} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.1)" />
                <XAxis dataKey="label" tick={{ fill: '#8B9BB4', fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: '#8B9BB4', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0F17',
                    border: '1px solid rgba(148,163,184,0.22)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#E6ECF5',
                  }}
                />
                <Bar dataKey="success" name="Successful" fill="#10B981" radius={[4, 4, 0, 0]} />
                <Bar dataKey="failed" name="Failed" fill="#EF4444" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Charts Row 2: Agent Activity + Tool Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Agent Activity Distribution</h2>
              <p className="text-xs text-slate-400">Recorded steps handled by each AI agent</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              <span>Explore agents</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data.agentDistribution}
                layout="vertical"
                margin={{ top: 0, right: 16, left: 24, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.08)" horizontal={false} />
                <XAxis type="number" tick={{ fill: '#8B9BB4', fontSize: 11 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={126}
                  tick={{ fill: '#CBD5E1', fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B0F17',
                    border: '1px solid rgba(148,163,184,0.22)',
                    borderRadius: '8px',
                    fontSize: '12px',
                    color: '#E6ECF5',
                  }}
                />
                <Bar dataKey="events" name="Recorded Steps" radius={[0, 4, 4, 0]}>
                  {data.agentDistribution.map((entry, idx) => (
                    <Cell key={entry.name} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Tool Invocation Statistics</h2>
              <p className="text-xs text-slate-400">External calls, latency, and reliability</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tools')}
              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              <span>View activity</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 font-medium">Tool</th>
                  <th className="py-2 font-medium text-right">Calls</th>
                  <th className="py-2 font-medium text-right">Success Rate</th>
                  <th className="py-2 font-medium text-right">Avg Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {data.toolStats.map((tool) => (
                  <tr key={tool.toolName} className="hover:bg-[#172133]/60 transition-colors">
                    <td className="py-2.5 text-slate-200 font-medium">{tool.toolName}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-300">
                      {tool.totalCalls}
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums">
                      <span className={tool.successRate < 90 ? 'text-amber-400' : 'text-emerald-400'}>
                        {tool.successRate.toFixed(1)}%
                      </span>
                    </td>
                    <td className="py-2.5 text-right font-mono tabular-nums text-slate-400">
                      {formatDuration(tool.avgDurationMs)}
                    </td>
                  </tr>
                ))}
                {data.toolStats.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      No tool invocations recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Bottom Row: Recent Executions + Recent Security Alerts */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 rounded-xl bg-[#111826] border border-slate-800/80 p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Recent Execution Timeline</h2>
              <p className="text-xs text-slate-400">Click any execution to reconstruct its provenance graph</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inspector')}
              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              <span>Open Inspector</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2 pr-3 font-medium">Execution</th>
                  <th className="py-2 pr-3 font-medium">Workflow</th>
                  <th className="py-2 pr-3 font-medium">Outcome</th>
                  <th className="py-2 pr-3 font-medium">Integrity</th>
                  <th className="py-2 pr-3 font-medium text-right">Duration</th>
                  <th className="py-2 font-medium text-right">Started</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {data.recentExecutions.map((exec) => (
                  <tr
                    key={exec.executionId}
                    className="hover:bg-[#172133]/70 transition-colors cursor-pointer"
                    onClick={() => onInspectExecution(exec.executionId)}
                  >
                    <td className="py-3 pr-3">
                      <span className="font-mono text-cyan-400 hover:underline">{exec.executionId}</span>
                      {exec.isDemo && (
                        <span className="ml-2 text-[11px] text-slate-500">· Demo</span>
                      )}
                    </td>
                    <td className="py-3 pr-3 text-slate-200 max-w-[180px] truncate">{exec.workflowName}</td>
                    <td className="py-3 pr-3">
                      <ExecutionStatusText status={exec.status} />
                    </td>
                    <td className="py-3 pr-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onVerifyExecution(exec.executionId);
                        }}
                        className="hover:underline"
                        title="Open in Integrity Verification"
                      >
                        <IntegrityStatusText status={exec.integrityStatus} />
                      </button>
                    </td>
                    <td className="py-3 pr-3 text-right font-mono tabular-nums text-slate-300">
                      {formatDuration(exec.durationMs)}
                    </td>
                    <td className="py-3 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
                      {formatRelativeTime(exec.startedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Recent Security Alerts</h2>
              <p className="text-xs text-slate-400">Explainable rule-based anomaly findings</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('anomalies')}
              className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              <span>All alerts</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="divide-y divide-slate-800/60 flex-1">
            {data.recentAnomalies.map((alert) => (
              <button
                key={alert.alertId}
                type="button"
                onClick={() => onNavigate('anomalies')}
                className="w-full py-3 text-left hover:bg-[#172133]/50 transition-colors px-1.5 -mx-1.5 rounded-lg"
              >
                <div className="flex items-center justify-between gap-2">
                  <SeverityText severity={alert.severity} />
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    {formatRelativeTime(alert.detectedAt)}
                  </span>
                </div>
                <p className="mt-1 text-xs font-medium text-slate-200">
                  {formatAnomalyTypeLabel(alert.anomalyType)}
                </p>
                <p className="mt-0.5 text-xs text-slate-400 line-clamp-2">{alert.description}</p>
              </button>
            ))}
            {data.recentAnomalies.length === 0 && (
              <p className="py-10 text-center text-xs text-slate-500">
                No anomalies detected in recorded executions.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
