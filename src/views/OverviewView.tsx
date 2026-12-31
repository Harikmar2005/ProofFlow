import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  Bot,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  GitCompareArrows,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import type {
  AnalyticsGranularity,
  AnalyticsRange,
  ExecutionSummary,
  NavSection,
  OverviewStatsDTO,
} from '../shared/types.ts';
import { formatDateTime, formatDuration, formatRelativeTime } from '../lib/format.ts';
import { OverviewMetricCard } from '../components/OverviewMetricCard.tsx';
import { CompareExecutionsModal } from '../components/CompareExecutionsModal.tsx';

interface OverviewViewProps {
  data: OverviewStatsDTO | null;
  allExecutions: ExecutionSummary[];
  loading: boolean;
  error: string | null;
  range: AnalyticsRange;
  granularity: AnalyticsGranularity;
  globalSearch: string;
  onRangeChange: (nextRange: AnalyticsRange) => void;
  onGranularityChange: (nextGranularity: AnalyticsGranularity) => void;
  onRefresh: () => void;
  onNavigate: (section: NavSection) => void;
  onInspectExecution: (executionId: string) => void;
  onVerifyExecution: (executionId: string) => void;
  onOpenDemoModal: () => void;
}

const RANGE_OPTIONS: Array<{ value: AnalyticsRange; label: string }> = [
  { value: '24h', label: 'Last 24 hours' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
];

const GRANULARITY_OPTIONS: Array<{ value: AnalyticsGranularity; label: string }> = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
];

const PAGE_SIZE = 6;

const AGENT_BAR_COLORS = ['bg-[#0D9488]', 'bg-[#6366F1]', 'bg-sky-500', 'bg-[#F59E0B]', 'bg-[#EF4444]'];
const TOOL_BAR_COLORS = ['bg-[#0D9488]', 'bg-[#6366F1]', 'bg-sky-500', 'bg-[#F59E0B]', 'bg-emerald-500'];

function IntegrityBadge({ status }: { status: string }) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 text-[11px] font-medium text-[#0F766E] whitespace-nowrap">
        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Verified</span>
      </span>
    );
  }
  if (status === 'tampered') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-medium text-[#DC2626] whitespace-nowrap">
        <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Verification Failed</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-[#B45309] whitespace-nowrap">
      <span>Pending</span>
    </span>
  );
}

function ExecOutcomeBadge({ status }: { status: string }) {
  if (status === 'success') {
    return (
      <span className="inline-flex items-center rounded-md bg-green-50 border border-green-200 px-2 py-0.5 text-[11px] font-medium text-[#15803D] whitespace-nowrap">
        Completed
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-medium text-[#DC2626] whitespace-nowrap">
        Failed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-[#4338CA] whitespace-nowrap">
      Running
    </span>
  );
}

export function OverviewView({
  data,
  allExecutions,
  loading,
  error,
  range,
  granularity,
  globalSearch,
  onRangeChange,
  onGranularityChange,
  onRefresh,
  onNavigate,
  onInspectExecution,
  onVerifyExecution,
  onOpenDemoModal,
}: OverviewViewProps) {
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareLeftId, setCompareLeftId] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const [tableSearch, setTableSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'success' | 'failed' | 'running'>('all');
  const [integrityFilter, setIntegrityFilter] = useState<'all' | 'verified' | 'tampered' | 'unverified'>('all');
  const [page, setPage] = useState(1);

  const effectiveSearch = (tableSearch || globalSearch).trim().toLowerCase();

  const filteredExecutions = useMemo(() => {
    const source = data?.recentExecutions ?? [];
    return source.filter((ex) => {
      if (statusFilter !== 'all' && ex.status !== statusFilter) return false;
      if (integrityFilter !== 'all' && ex.integrityStatus !== integrityFilter) return false;
      if (!effectiveSearch) return true;
      return (
        ex.executionId.toLowerCase().includes(effectiveSearch) ||
        ex.workflowName.toLowerCase().includes(effectiveSearch) ||
        ex.prompt.toLowerCase().includes(effectiveSearch) ||
        ex.agents.some((a) => a.toLowerCase().includes(effectiveSearch))
      );
    });
  }, [data?.recentExecutions, statusFilter, integrityFilter, effectiveSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredExecutions.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageRows = filteredExecutions.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function handleExportReport() {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      product: 'ProofFlow — AI Execution Intelligence & Integrity Dashboard',
      timeRange: data.range,
      granularity: data.granularity,
      summary: {
        totalWorkflows: data.totalWorkflows,
        totalExecutions: data.totalExecutions,
        activeAgents: data.activeAgents,
        successfulExecutions: data.successfulExecutions,
        failedExecutions: data.failedExecutions,
        verifiedExecutions: data.verifiedExecutions,
        tamperedExecutions: data.tamperedExecutions,
        pendingExecutions: data.pendingExecutions,
        integrityVerificationRate: data.integrityVerificationRate,
        detectedAnomalies: data.detectedAnomalies,
      },
      agentActivity: data.agentActivity,
      toolStats: data.toolStats,
      securityEvents: data.securityEvents,
      executions: data.recentExecutions,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `proofflow-report-${data.range}-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setExportNotice(`Exported report for ${data.totalExecutions} execution(s).`);
    setTimeout(() => setExportNotice(null), 3000);
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-20 rounded-2xl bg-white border border-[#E5EAF1] animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-32 rounded-2xl bg-white border border-[#E5EAF1] animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 h-80 rounded-2xl bg-white border border-[#E5EAF1] animate-pulse" />
          <div className="h-80 rounded-2xl bg-white border border-[#E5EAF1] animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="pf-card p-10 text-center">
        <p className="text-sm text-[#DC2626]">{error || 'Unable to load ProofFlow analytics.'}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-lg hover:bg-[#0F766E] transition-colors"
        >
          Retry
        </button>
      </div>
    );
  }

  const integrityPieData = [
    { name: 'Verified', value: data.verifiedExecutions, color: '#0D9488' },
    { name: 'Failed Verification', value: data.tamperedExecutions, color: '#6366F1' },
    { name: 'Pending Verification', value: data.pendingExecutions, color: '#F59E0B' },
  ];
  const integrityTotal = Math.max(
    data.verifiedExecutions + data.tamperedExecutions + data.pendingExecutions,
    0,
  );
  const nonZeroPieData = integrityPieData.filter((s) => s.value > 0);

  const maxAgentEvents = Math.max(
    1,
    ...(data.agentActivity ?? []).map((a) => a.events),
  );
  const maxToolCalls = Math.max(1, ...data.toolStats.map((t) => t.totalCalls));

  return (
    <div className="space-y-6">
      {/* Dashboard Heading & Action Toolbar */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-[#172033]">ProofFlow</h1>
            <p className="mt-1 text-sm text-[#64748B]">
              AI Execution Intelligence & Integrity Dashboard
            </p>
          </div>
          {exportNotice && (
            <span className="text-xs font-medium text-[#0D9488]">{exportNotice}</span>
          )}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Time Range Segmented Selector */}
          <div
            className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-[#E5EAF1] shadow-2xs w-fit"
            role="group"
            aria-label="Select dashboard time range"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => {
                  onRangeChange(opt.value);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  range === opt.value
                    ? 'bg-teal-50 text-[#0F766E] border border-teal-100'
                    : 'text-[#64748B] border border-transparent hover:text-[#172033] hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Right Action Controls */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                setCompareLeftId(allExecutions[0]?.executionId ?? null);
                setCompareOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] hover:bg-slate-50 rounded-xl shadow-2xs transition-colors whitespace-nowrap"
            >
              <GitCompareArrows className="h-3.5 w-3.5 text-[#6366F1]" aria-hidden="true" />
              <span>Compare Executions</span>
            </button>

            <button
              type="button"
              onClick={handleExportReport}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] hover:bg-slate-50 rounded-xl shadow-2xs transition-colors whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
              <span>Export Report</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-label="More dashboard actions"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] hover:bg-slate-50 rounded-xl shadow-2xs transition-colors"
              >
                <MoreHorizontal className="h-4 w-4 text-[#64748B]" aria-hidden="true" />
                <span className="hidden sm:inline">More</span>
              </button>
              {moreMenuOpen && (
                <>
                  <button
                    type="button"
                    aria-label="Close actions menu"
                    className="fixed inset-0 z-20 cursor-default"
                    onClick={() => setMoreMenuOpen(false)}
                  />
                  <div
                    role="menu"
                    className="absolute right-0 mt-2 w-48 z-30 rounded-xl bg-white border border-[#E5EAF1] py-1.5 text-xs shadow-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onRefresh();
                      }}
                      className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#F8FAFC] flex items-center gap-2"
                    >
                      <RefreshCw className="h-3.5 w-3.5 text-[#0D9488]" />
                      <span>Refresh Data</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onOpenDemoModal();
                      }}
                      className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#F8FAFC] flex items-center gap-2"
                    >
                      <Play className="h-3.5 w-3.5 text-[#6366F1]" />
                      <span>Run Demo Trace</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onNavigate('integrity');
                      }}
                      className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#F8FAFC] flex items-center gap-2"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#F59E0B]" />
                      <span>Verify Integrity</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onNavigate('anomalies');
                      }}
                      className="w-full px-3.5 py-2 text-left text-[#172033] hover:bg-[#F8FAFC] flex items-center gap-2"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" />
                      <span>Open Anomaly Center</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 4 Top Metric Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <OverviewMetricCard
          title="Total Executions"
          value={data.totalExecutions.toLocaleString()}
          icon={Activity}
          iconClassName="text-[#0D9488]"
          iconBgClassName="bg-teal-50 border border-teal-100"
          trendValue={data.trends.totalExecutionsDeltaPct}
          trendUnit="%"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.successfulExecutions} completed · ${data.failedExecutions} failed`}
          onClick={() => onNavigate('workflows')}
        />

        <OverviewMetricCard
          title="Active Agents"
          value={data.activeAgents.toLocaleString()}
          icon={Bot}
          iconClassName="text-[#6366F1]"
          iconBgClassName="bg-indigo-50 border border-indigo-100"
          trendValue={data.trends.activeAgentsDeltaPct}
          trendUnit="%"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.recordedEvents} events recorded`}
          onClick={() => onNavigate('agents')}
        />

        <OverviewMetricCard
          title="Verified Executions"
          value={
            data.totalExecutions > 0 ? `${data.integrityVerificationRate.toFixed(1)}%` : '—'
          }
          icon={ShieldCheck}
          iconClassName="text-[#D97706]"
          iconBgClassName="bg-amber-50 border border-amber-100"
          trendValue={data.trends.verifiedRateDeltaPts}
          trendUnit=" pts"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.verifiedExecutions} verified · ${data.tamperedExecutions} failed`}
          onClick={() => onNavigate('integrity')}
        />

        <OverviewMetricCard
          title="Anomalies Detected"
          value={data.detectedAnomalies.toLocaleString()}
          icon={ShieldAlert}
          iconClassName="text-[#EF4444]"
          iconBgClassName="bg-red-50 border border-red-100"
          trendValue={data.trends.anomaliesDeltaCount}
          trendUnit=""
          invertTrendColor
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.openCriticalAnomalies} open critical/high`}
          onClick={() => onNavigate('anomalies')}
        />
      </div>

      {/* Execution Analytics Section (2 columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left: Execution Trends */}
        <div className="lg:col-span-2 pf-card p-5 flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-[#172033]">Execution Trends</h2>
              <p className="text-xs text-[#64748B]">
                Total, successful, and failed AI workflow executions over time
              </p>
            </div>
            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] w-fit">
              {GRANULARITY_OPTIONS.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => onGranularityChange(g.value)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    granularity === g.value
                      ? 'bg-white text-[#172033] shadow-2xs border border-[#E5EAF1]'
                      : 'text-[#64748B] border border-transparent hover:text-[#172033]'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72 flex-1 bg-white">
            {data.activitySeries.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                No execution activity recorded in this time window.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data.activitySeries}
                  margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="pfTealFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0D9488" stopOpacity={0.2} />
                      <stop offset="95%" stopColor="#0D9488" stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="pfIndigoFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#6366F1" stopOpacity={0.18} />
                      <stop offset="95%" stopColor="#6366F1" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E5EAF1" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      border: '1px solid #E5EAF1',
                      borderRadius: '10px',
                      boxShadow: '0 4px 12px rgba(23, 32, 51, 0.08)',
                      fontSize: '12px',
                      color: '#172033',
                    }}
                    labelStyle={{ color: '#172033', fontWeight: 600 }}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Total Executions"
                    stroke="#0D9488"
                    strokeWidth={2.2}
                    fill="url(#pfTealFill)"
                  />
                  <Area
                    type="monotone"
                    dataKey="success"
                    name="Successful"
                    stroke="#6366F1"
                    strokeWidth={2}
                    fill="url(#pfIndigoFill)"
                  />
                  <Area
                    type="monotone"
                    dataKey="failed"
                    name="Failed"
                    stroke="#EF4444"
                    strokeWidth={1.8}
                    fillOpacity={0}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-[#E5EAF1] flex flex-wrap items-center gap-5 text-xs text-[#64748B]">
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#0D9488]" aria-hidden="true" />
              <span>Total ({data.totalExecutions})</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#6366F1]" aria-hidden="true" />
              <span>Successful ({data.successfulExecutions})</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-[#EF4444]" aria-hidden="true" />
              <span>Failed ({data.failedExecutions})</span>
            </span>
          </div>
        </div>

        {/* Right: Execution Integrity Donut */}
        <div className="pf-card p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-[#172033]">Execution Integrity</h2>
            <p className="text-xs text-[#64748B]">Cryptographic SHA-256 verification status</p>
          </div>

          <div className="h-52 relative bg-white">
            {integrityTotal === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-[#94A3B8]">
                No executions recorded yet.
              </div>
            ) : (
              <>
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={nonZeroPieData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={62}
                      outerRadius={84}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {nonZeroPieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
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
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-bold font-mono text-[#172033] tabular-nums">
                    {data.integrityVerificationRate.toFixed(0)}%
                  </span>
                  <span className="text-[11px] text-[#64748B]">Verified</span>
                </div>
              </>
            )}
          </div>

          <div className="mt-4 space-y-2.5 text-xs flex-1 flex flex-col justify-end">
            {integrityPieData.map((item) => {
              const pct = integrityTotal > 0 ? Math.round((item.value / integrityTotal) * 1000) / 10 : 0;
              return (
                <div key={item.name} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[#475569]">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span>{item.name}</span>
                  </div>
                  <div className="font-mono tabular-nums text-[#172033] font-medium">
                    {item.value}{' '}
                    <span className="text-[#94A3B8] font-normal">({pct.toFixed(1)}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Workflow Activity Section (2 columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Left: Agent Activity */}
        <div className="pf-card p-5">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-[#172033]">Agent Activity</h2>
              <p className="text-xs text-[#64748B]">Executions and task outcomes per active agent</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="text-xs font-medium text-[#0D9488] hover:text-[#0F766E] transition-colors whitespace-nowrap"
            >
              View agents
            </button>
          </div>

          {(data.agentActivity ?? []).length === 0 ? (
            <div className="py-10 text-center text-xs text-[#94A3B8]">
              No agent activity recorded in this time window.
            </div>
          ) : (
            <div className="space-y-4">
              {(data.agentActivity ?? []).map((agent, idx) => {
                const widthPct = Math.max(4, Math.round((agent.events / maxAgentEvents) * 100));
                const barColor = AGENT_BAR_COLORS[idx % AGENT_BAR_COLORS.length];
                return (
                  <div key={agent.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Bot className="h-3.5 w-3.5 text-[#0D9488] shrink-0" aria-hidden="true" />
                        <span className="font-medium text-[#172033] truncate">{agent.name}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
                        <span className="text-[#475569]">{agent.executions} runs</span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className="text-[#16A34A]">{agent.succeededTasks} ok</span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className={agent.failedTasks > 0 ? 'text-[#EF4444]' : 'text-[#94A3B8]'}>
                          {agent.failedTasks} fail
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Tool Usage */}
        <div className="pf-card p-5">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-base font-semibold text-[#172033]">Tool Usage</h2>
              <p className="text-xs text-[#64748B]">Most frequently invoked external tools</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tools')}
              className="text-xs font-medium text-[#0D9488] hover:text-[#0F766E] transition-colors whitespace-nowrap"
            >
              View tool logs
            </button>
          </div>

          {data.toolStats.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#94A3B8]">
              No tool invocations recorded in this time window.
            </div>
          ) : (
            <div className="space-y-4">
              {data.toolStats.map((tool, idx) => {
                const widthPct = Math.max(4, Math.round((tool.totalCalls / maxToolCalls) * 100));
                const barColor =
                  tool.successRate < 85
                    ? 'bg-[#EF4444]'
                    : TOOL_BAR_COLORS[idx % TOOL_BAR_COLORS.length];
                return (
                  <div key={tool.toolName} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Wrench className="h-3.5 w-3.5 text-[#6366F1] shrink-0" aria-hidden="true" />
                        <span className="font-medium text-[#172033] truncate">{tool.toolName}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
                        <span className="text-[#475569]">{tool.totalCalls} calls</span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className={tool.successRate < 85 ? 'text-[#EF4444]' : 'text-[#0D9488]'}>
                          {tool.successRate.toFixed(0)}% ok
                        </span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className="text-[#64748B]">{formatDuration(tool.avgDurationMs)}</span>
                      </div>
                    </div>
                    <div className="h-2 w-full rounded-full bg-[#F1F5F9] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Security Monitoring Section */}
      <div className="pf-card p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#172033]">Integrity & Security Monitoring</h2>
            <p className="text-xs text-[#64748B]">
              Recent cryptographic verification outcomes and rule-based security events
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('anomalies')}
            className="text-xs font-medium text-[#0D9488] hover:text-[#0F766E] transition-colors whitespace-nowrap"
          >
            Open Anomaly Center
          </button>
        </div>

        {(data.securityEvents ?? []).length === 0 ? (
          <div className="py-10 text-center text-xs text-[#94A3B8]">
            No security or verification events recorded in this time window.
          </div>
        ) : (
          <div className="divide-y divide-[#E5EAF1]">
            {(data.securityEvents ?? []).slice(0, 8).map((ev) => {
              const isVerified = ev.severity === 'verified';
              const isCritical = ev.severity === 'critical';
              const isWarning = ev.severity === 'warning';

              const iconWrap = isVerified
                ? 'bg-green-50 border-green-200 text-[#15803D]'
                : isCritical
                  ? 'bg-red-50 border-red-200 text-[#DC2626]'
                  : isWarning
                    ? 'bg-amber-50 border-amber-200 text-[#B45309]'
                    : 'bg-teal-50 border-teal-200 text-[#0F766E]';

              const badgeStyle = isVerified
                ? 'bg-green-50 border-green-200 text-[#15803D]'
                : isCritical
                  ? 'bg-red-50 border-red-200 text-[#DC2626]'
                  : isWarning
                    ? 'bg-amber-50 border-amber-200 text-[#B45309]'
                    : 'bg-teal-50 border-teal-200 text-[#0F766E]';

              return (
                <div
                  key={`${ev.kind}-${ev.id}`}
                  className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`h-8 w-8 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${iconWrap}`}
                    >
                      {isVerified ? (
                        <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-[#172033]">{ev.title}</span>
                        {ev.executionId && (
                          <button
                            type="button"
                            onClick={() =>
                              ev.kind === 'integrity_mismatch' || ev.kind === 'verified'
                                ? onVerifyExecution(ev.executionId!)
                                : onInspectExecution(ev.executionId!)
                            }
                            className="font-mono text-[11px] text-[#0D9488] hover:text-[#0F766E] hover:underline"
                          >
                            {ev.executionId}
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#64748B] truncate max-w-2xl">
                        {ev.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 pl-11 sm:pl-0">
                    <span className="text-[11px] font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatRelativeTime(ev.timestamp)}
                    </span>
                    <span
                      className={`rounded-md border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${badgeStyle}`}
                    >
                      {ev.statusLabel}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Executions Full-Width Table */}
      <div className="pf-card overflow-hidden">
        <div className="p-5 border-b border-[#E5EAF1] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#172033]">Recent Executions</h2>
            <p className="text-xs text-[#64748B]">
              Click any row to open the Execution Inspector provenance graph
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-full sm:w-60">
              <Search
                className="h-3.5 w-3.5 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search ID, workflow, agent..."
                className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] pl-8 pr-3 py-1.5 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none transition-colors"
              />
            </div>

            <select
              aria-label="Filter by integrity status"
              value={integrityFilter}
              onChange={(e) => {
                setIntegrityFilter(e.target.value as 'all' | 'verified' | 'tampered' | 'unverified');
                setPage(1);
              }}
              className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-1.5 text-xs text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
            >
              <option value="all">All integrity</option>
              <option value="verified">Verified</option>
              <option value="tampered">Verification Failed</option>
              <option value="unverified">Pending</option>
            </select>

            <select
              aria-label="Filter by execution status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | 'success' | 'failed' | 'running');
                setPage(1);
              }}
              className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-1.5 text-xs text-[#172033] focus:border-[#0D9488] focus:bg-white focus:outline-none"
            >
              <option value="all">All statuses</option>
              <option value="success">Completed</option>
              <option value="failed">Failed</option>
              <option value="running">Running</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] text-[#64748B] bg-[#F8FAFC]">
                <th className="py-3 px-5 font-medium">Execution ID</th>
                <th className="py-3 px-3 font-medium">Workflow Name</th>
                <th className="py-3 px-3 font-medium">Agents</th>
                <th className="py-3 px-3 font-medium">Started At</th>
                <th className="py-3 px-3 font-medium text-right">Duration</th>
                <th className="py-3 px-3 font-medium">Integrity Status</th>
                <th className="py-3 px-3 font-medium">Execution Status</th>
                <th className="py-3 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-[#94A3B8]">
                    No executions match your current filters.
                  </td>
                </tr>
              ) : (
                pageRows.map((exec) => (
                  <tr
                    key={exec.executionId}
                    onClick={() => onInspectExecution(exec.executionId)}
                    className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-5 font-mono font-medium text-[#0D9488] whitespace-nowrap">
                      {exec.executionId}
                      {exec.isDemo && (
                        <span className="ml-1.5 text-[10px] font-sans font-normal text-[#94A3B8]">· Demo</span>
                      )}
                    </td>
                    <td className="py-3.5 px-3 text-[#172033] font-medium max-w-[180px] truncate">
                      {exec.workflowName}
                    </td>
                    <td className="py-3.5 px-3 text-[#64748B] max-w-[200px] truncate">
                      {exec.agents.length > 0 ? exec.agents.join(', ') : `${exec.agentCount} agents`}
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                      {formatDateTime(exec.startedAt)}
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#172033] whitespace-nowrap">
                      {formatDuration(exec.durationMs)}
                    </td>
                    <td className="py-3.5 px-3">
                      <IntegrityBadge status={exec.integrityStatus} />
                    </td>
                    <td className="py-3.5 px-3">
                      <ExecOutcomeBadge status={exec.status} />
                    </td>
                    <td className="py-3.5 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectExecution(exec.executionId);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-[#0D9488] hover:text-[#0F766E] transition-colors"
                          title="View execution details"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onVerifyExecution(exec.executionId);
                          }}
                          className="font-medium text-[#64748B] hover:text-[#172033] transition-colors"
                          title="Verify integrity"
                        >
                          Verify
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="px-5 py-3 border-t border-[#E5EAF1] bg-[#FAFCFF] flex items-center justify-between text-xs text-[#64748B]">
          <span className="tabular-nums">
            Showing {filteredExecutions.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, filteredExecutions.length)} of{' '}
            {filteredExecutions.length} execution(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              aria-label="Previous page"
              className="p-1.5 rounded-lg bg-white border border-[#E5EAF1] hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono tabular-nums text-[#172033]">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="p-1.5 rounded-lg bg-white border border-[#E5EAF1] hover:bg-slate-50 disabled:opacity-40 transition-colors"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <CompareExecutionsModal
        open={compareOpen}
        executions={allExecutions}
        initialLeftId={compareLeftId}
        onClose={() => setCompareOpen(false)}
        onInspectExecution={onInspectExecution}
      />
    </div>
  );
}
