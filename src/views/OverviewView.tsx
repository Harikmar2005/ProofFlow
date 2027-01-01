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
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FlaskConical,
  GitBranch,
  GitCompareArrows,
  History,
  MoreHorizontal,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Stamp,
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
import { ExecutionStatusText, IntegrityStatusText } from '../components/StatusIndicator.tsx';
import { EmptyState, ErrorState, SkeletonCard } from '../components/ui/StatePanels.tsx';
import { CompareExecutionsModal } from '../components/CompareExecutionsModal.tsx';
import { useChartTheme } from '../lib/theme.tsx';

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
  { value: '24h', label: '24h' },
  { value: '7d', label: '7d' },
  { value: '30d', label: '30d' },
];

const GRANULARITY_OPTIONS: Array<{ value: AnalyticsGranularity; label: string }> = [
  { value: 'hourly', label: 'Hourly' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
];

const PAGE_SIZE = 7;

const SERIES_BAR_COLORS = [
  'bg-pf-accent',
  'bg-pf-verified',
  'bg-pf-running',
  'bg-pf-warning',
  'bg-indigo-400 dark:bg-indigo-300',
];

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
  const chartTheme = useChartTheme();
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

  const avgDurationMs = useMemo(() => {
    const withDuration = allExecutions.filter(
      (ex) => typeof ex.durationMs === 'number' && Number.isFinite(ex.durationMs) && ex.durationMs > 0,
    );
    if (withDuration.length === 0) return null;
    const sum = withDuration.reduce((acc, ex) => acc + (ex.durationMs ?? 0), 0);
    return Math.round(sum / withDuration.length);
  }, [allExecutions]);

  const successRatePct = useMemo(() => {
    if (!data || data.totalExecutions === 0) return null;
    return (data.successfulExecutions / data.totalExecutions) * 100;
  }, [data]);

  function handleExportReport() {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      product: 'ProofFlow — AI Execution Verification & Observability',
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
        avgDurationMs,
        executionSuccessRatePct: successRatePct,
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
        <SkeletonCard className="h-16" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <SkeletonCard className="h-24" />
          <SkeletonCard className="h-24" />
          <SkeletonCard className="h-24" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <SkeletonCard className="lg:col-span-2 h-80" />
          <SkeletonCard className="h-80" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <ErrorState
        title="Unable to load ProofFlow analytics"
        message={error || 'The dashboard summary endpoint did not return data.'}
        onRetry={onRefresh}
      />
    );
  }

  const integrityPieData = [
    { name: 'Verified', value: data.verifiedExecutions, color: chartTheme.verified },
    { name: 'Failed Verification', value: data.tamperedExecutions, color: chartTheme.failed },
    { name: 'Unverified / Pending', value: data.pendingExecutions, color: chartTheme.warning },
  ];
  const integrityTotal = Math.max(
    data.verifiedExecutions + data.tamperedExecutions + data.pendingExecutions,
    0,
  );
  const nonZeroPieData = integrityPieData.filter((s) => s.value > 0);

  const maxAgentEvents = Math.max(1, ...(data.agentActivity ?? []).map((a) => a.events));
  const maxToolCalls = Math.max(1, ...data.toolStats.map((t) => t.totalCalls));

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div>
            <h1 className="text-[28px] leading-tight font-semibold tracking-tight text-pf-text">
              Execution Intelligence
            </h1>
            <p className="mt-1 text-sm text-pf-secondary">
              Cryptographic provenance, verification posture, and multi-agent activity
            </p>
          </div>
          {exportNotice && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-verified-text">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              {exportNotice}
            </span>
          )}
        </div>

        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-pf-card border border-pf-border"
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
                  className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    range === opt.value
                      ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                      : 'text-pf-secondary border border-transparent hover:text-pf-text'
                  }`}
                >
                  Last {opt.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={onRefresh}
              aria-label="Refresh dashboard metrics"
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5 text-pf-secondary" aria-hidden="true" />
              <span className="hidden sm:inline">Refresh</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setCompareLeftId(allExecutions[0]?.executionId ?? null);
                setCompareOpen(true);
              }}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
            >
              <GitCompareArrows className="h-3.5 w-3.5 text-pf-accent-text" aria-hidden="true" />
              <span>Compare</span>
            </button>

            <button
              type="button"
              onClick={handleExportReport}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
              <span>Export JSON</span>
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((o) => !o)}
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-label="More dashboard actions"
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs"
              >
                <MoreHorizontal className="h-4 w-4 text-pf-secondary" aria-hidden="true" />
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
                    className="absolute right-0 mt-2 w-52 z-30 rounded-lg bg-pf-card border border-pf-border py-1 text-xs pf-shadow-elevated "
                  >
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onOpenDemoModal();
                      }}
                      className="w-full px-3 py-2 text-left text-pf-text hover:bg-pf-surface flex items-center gap-2"
                    >
                      <Play className="h-3.5 w-3.5 text-pf-accent" />
                      <span>Run Demo Trace</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onNavigate('tamperlab');
                      }}
                      className="w-full px-3 py-2 text-left text-pf-text hover:bg-pf-surface flex items-center gap-2"
                    >
                      <FlaskConical className="h-3.5 w-3.5 text-pf-warning-text" />
                      <span>Open Tamper Lab</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onNavigate('integrity');
                      }}
                      className="w-full px-3 py-2 text-left text-pf-text hover:bg-pf-surface flex items-center gap-2"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-pf-verified-text" />
                      <span>Verify Proof Chain</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onNavigate('investigations');
                      }}
                      className="w-full px-3 py-2 text-left text-pf-text hover:bg-pf-surface flex items-center gap-2"
                    >
                      <ShieldAlert className="h-3.5 w-3.5 text-pf-failed-text" />
                      <span>Incident Investigation</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Primary KPI Row (4 core metrics) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <OverviewMetricCard
          title="Total Workflows"
          value={data.totalWorkflows.toLocaleString()}
          icon={GitBranch}
          iconClassName="text-pf-accent-text"
          iconBgClassName="bg-pf-nav-active border border-pf-accent/25"
          subtitle={`${data.totalExecutions} executions in window`}
          onClick={() => onNavigate('workflows')}
        />
        <OverviewMetricCard
          title="Active Agents"
          value={data.activeAgents.toLocaleString()}
          icon={Bot}
          iconClassName="text-pf-running-text"
          iconBgClassName="bg-pf-running-bg border border-pf-running/25"
          trendValue={data.trends.activeAgentsDeltaPct}
          trendUnit="%"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.recordedEvents} events recorded`}
          onClick={() => onNavigate('agents')}
        />
        <OverviewMetricCard
          title="Verified Executions"
          value={data.verifiedExecutions.toLocaleString()}
          icon={ShieldCheck}
          iconClassName="text-pf-verified-text"
          iconBgClassName="bg-pf-verified-bg border border-pf-verified/25"
          trendValue={data.trends.verifiedRateDeltaPts}
          trendUnit=" pts"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={
            data.totalExecutions > 0
              ? `${data.integrityVerificationRate.toFixed(1)}% verification rate`
              : 'No executions recorded'
          }
          onClick={() => onNavigate('integrity')}
        />
        <OverviewMetricCard
          title="Failed Verifications"
          value={data.tamperedExecutions.toLocaleString()}
          icon={ShieldAlert}
          iconClassName={data.tamperedExecutions > 0 ? 'text-pf-failed-text' : 'text-pf-secondary'}
          iconBgClassName={
            data.tamperedExecutions > 0
              ? 'bg-pf-failed-bg border border-pf-failed/25'
              : 'bg-pf-surface border border-pf-border'
          }
          subtitle={`${data.pendingExecutions} unverified / pending`}
          onClick={() => onNavigate('investigations')}
        />
      </div>

      {/* Secondary Operational Metrics Row (3 metrics -> 7 total) */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <OverviewMetricCard
          title="Integrity Violations"
          value={data.detectedAnomalies.toLocaleString()}
          icon={ShieldAlert}
          iconClassName={data.openCriticalAnomalies > 0 ? 'text-pf-warning-text' : 'text-pf-secondary'}
          iconBgClassName={
            data.openCriticalAnomalies > 0
              ? 'bg-pf-warning-bg border border-pf-warning/25'
              : 'bg-pf-surface border border-pf-border'
          }
          trendValue={data.trends.anomaliesDeltaCount}
          trendUnit=""
          invertTrendColor
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.openCriticalAnomalies} open critical/high`}
          onClick={() => onNavigate('anomalies')}
        />
        <OverviewMetricCard
          title="Avg Execution Duration"
          value={avgDurationMs !== null ? formatDuration(avgDurationMs) : '—'}
          icon={Clock}
          iconClassName="text-pf-secondary"
          iconBgClassName="bg-pf-surface border border-pf-border"
          subtitle={`Across ${allExecutions.length} recorded run(s)`}
        />
        <OverviewMetricCard
          title="Execution Success Rate"
          value={successRatePct !== null ? `${successRatePct.toFixed(1)}%` : '—'}
          icon={Activity}
          iconClassName="text-pf-verified-text"
          iconBgClassName="bg-pf-verified-bg border border-pf-verified/25"
          trendValue={data.trends.totalExecutionsDeltaPct}
          trendUnit="%"
          comparisonLabel={data.trends.comparisonLabel}
          subtitle={`${data.successfulExecutions} completed · ${data.failedExecutions} failed`}
        />
      </div>

      {/* Quick Actions Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            label: 'Execution Time Machine',
            desc: 'Step through history',
            icon: History,
            action: () => onNavigate('timemachine'),
          },
          {
            label: 'Proof Passport',
            desc: 'Export & share proofs',
            icon: Stamp,
            action: () => onNavigate('passport'),
          },
          {
            label: 'Tamper Detection Lab',
            desc: 'Test 7 attack scenarios',
            icon: FlaskConical,
            action: () => onNavigate('tamperlab'),
          },
          {
            label: 'Trust Center',
            desc: 'Score & breakdown',
            icon: ShieldCheck,
            action: () => onNavigate('trust'),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={item.action}
              className="pf-card hover:border-pf-border-hover hover:bg-pf-subtle px-4 py-3 text-left flex items-center gap-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-accent/60"
            >
              <div className="h-8 w-8 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center shrink-0">
                <Icon className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-medium text-pf-text truncate">{item.label}</div>
                <div className="text-[11px] text-pf-muted truncate">{item.desc}</div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Charts Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Execution Activity AreaChart */}
        <div className="lg:col-span-2 pf-card p-5 flex flex-col">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-pf-text">Execution Activity</h2>
              <p className="text-xs text-pf-secondary">
                Total, completed, and failed AI workflow runs over time
              </p>
            </div>
            <div className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-pf-bg border border-pf-border w-fit">
              {GRANULARITY_OPTIONS.map((g) => (
                <button
                  key={g.value}
                  type="button"
                  onClick={() => onGranularityChange(g.value)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                    granularity === g.value
                      ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                      : 'text-pf-secondary border border-transparent hover:text-pf-text'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-72 flex-1">
            {data.activitySeries.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No activity in window"
                description="Run a demo trace or widen the time range to inspect execution trends."
              />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={data.activitySeries}
                  margin={{ top: 8, right: 12, left: -18, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="pfIndigoArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={chartTheme.primary} stopOpacity={chartTheme.isDark ? 0.28 : 0.16} />
                      <stop offset="95%" stopColor={chartTheme.primary} stopOpacity={0.01} />
                    </linearGradient>
                    <linearGradient id="pfGreenArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={chartTheme.verified} stopOpacity={chartTheme.isDark ? 0.2 : 0.14} />
                      <stop offset="95%" stopColor={chartTheme.verified} stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke={chartTheme.grid} vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: chartTheme.axis, fontSize: 11 }}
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
                    labelStyle={{ color: chartTheme.tooltipText, fontWeight: 600, marginBottom: '4px' }}
                    itemStyle={{ color: chartTheme.tooltipSubtext }}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    name="Total"
                    stroke={chartTheme.primary}
                    strokeWidth={2}
                    fill="url(#pfIndigoArea)"
                  />
                  <Area
                    type="monotone"
                    dataKey="success"
                    name="Completed"
                    stroke={chartTheme.verified}
                    strokeWidth={1.8}
                    fill="url(#pfGreenArea)"
                  />
                  <Area
                    type="monotone"
                    dataKey="failed"
                    name="Failed"
                    stroke={chartTheme.failed}
                    strokeWidth={1.6}
                    fillOpacity={0}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="mt-4 pt-3 border-t border-pf-border flex flex-wrap items-center gap-5 text-xs text-pf-secondary">
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-pf-accent" aria-hidden="true" />
              <span className="tabular-nums">Total ({data.totalExecutions})</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-pf-verified" aria-hidden="true" />
              <span className="tabular-nums">Completed ({data.successfulExecutions})</span>
            </span>
            <span className="inline-flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-pf-failed" aria-hidden="true" />
              <span className="tabular-nums">Failed ({data.failedExecutions})</span>
            </span>
          </div>
        </div>

        {/* Verification Success Donut */}
        <div className="pf-card p-5 flex flex-col">
          <div className="mb-4">
            <h2 className="text-sm font-semibold text-pf-text">Verification Success Rate</h2>
            <p className="text-xs text-pf-secondary">SHA-256 hash-chain & signature posture</p>
          </div>

          <div className="h-52 relative">
            {integrityTotal === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-pf-muted">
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
                      outerRadius={82}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {nonZeroPieData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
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
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-semibold font-mono text-pf-text tabular-nums">
                    {data.integrityVerificationRate.toFixed(0)}%
                  </span>
                  <span className="text-[11px] text-pf-muted">Verified</span>
                </div>
              </>
            )}
          </div>

          <div className="mt-4 space-y-2.5 text-xs flex-1 flex flex-col justify-end">
            {integrityPieData.map((item) => {
              const pct =
                integrityTotal > 0 ? Math.round((item.value / integrityTotal) * 1000) / 10 : 0;
              return (
                <div key={item.name} className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-pf-secondary">
                    <span
                      className="h-2 w-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                      aria-hidden="true"
                    />
                    <span>{item.name}</span>
                  </div>
                  <div className="font-mono tabular-nums text-pf-text font-medium">
                    {item.value}{' '}
                    <span className="text-pf-muted font-normal">({pct.toFixed(1)}%)</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Agent Performance & Tool Usage */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <div className="pf-card p-5">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-pf-text">Agent Performance</h2>
              <p className="text-xs text-pf-secondary">Events and task outcomes per agent</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('agents')}
              className="text-xs font-medium text-pf-accent-text hover:text-pf-accent transition-colors whitespace-nowrap"
            >
              View agents
            </button>
          </div>

          {(data.agentActivity ?? []).length === 0 ? (
            <div className="py-10 text-center text-xs text-pf-muted">
              No agent activity recorded in this time window.
            </div>
          ) : (
            <div className="space-y-4">
              {(data.agentActivity ?? []).map((agent, idx) => {
                const widthPct = Math.max(4, Math.round((agent.events / maxAgentEvents) * 100));
                const barColor = SERIES_BAR_COLORS[idx % SERIES_BAR_COLORS.length];
                return (
                  <div key={agent.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Bot className="h-3.5 w-3.5 text-pf-accent-text shrink-0" aria-hidden="true" />
                        <span className="font-medium text-pf-text truncate">{agent.name}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
                        <span className="text-pf-secondary">{agent.executions} runs</span>
                        <span className="text-pf-border-hover">·</span>
                        <span className="text-pf-verified-text">{agent.succeededTasks} ok</span>
                        <span className="text-pf-border-hover">·</span>
                        <span className={agent.failedTasks > 0 ? 'text-pf-failed-text' : 'text-pf-muted'}>
                          {agent.failedTasks} fail
                        </span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-pf-surface overflow-hidden">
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

        <div className="pf-card p-5">
          <div className="flex items-center justify-between gap-3 mb-5">
            <div>
              <h2 className="text-sm font-semibold text-pf-text">Tool Activity</h2>
              <p className="text-xs text-pf-secondary">Invocation volume, success rate & latency</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('tools')}
              className="text-xs font-medium text-pf-accent-text hover:text-pf-accent transition-colors whitespace-nowrap"
            >
              View logs
            </button>
          </div>

          {data.toolStats.length === 0 ? (
            <div className="py-10 text-center text-xs text-pf-muted">
              No tool invocations recorded in this time window.
            </div>
          ) : (
            <div className="space-y-4">
              {data.toolStats.map((tool, idx) => {
                const widthPct = Math.max(4, Math.round((tool.totalCalls / maxToolCalls) * 100));
                const barColor =
                  tool.successRate < 85
                    ? 'bg-pf-failed'
                    : SERIES_BAR_COLORS[idx % SERIES_BAR_COLORS.length];
                return (
                  <div key={tool.toolName} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <Wrench className="h-3.5 w-3.5 text-pf-running-text shrink-0" aria-hidden="true" />
                        <span className="font-medium text-pf-text truncate">{tool.toolName}</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
                        <span className="text-pf-secondary">{tool.totalCalls} calls</span>
                        <span className="text-pf-border-hover">·</span>
                        <span className={tool.successRate < 85 ? 'text-pf-failed-text' : 'text-pf-verified-text'}>
                          {tool.successRate.toFixed(0)}% ok
                        </span>
                        <span className="text-pf-border-hover">·</span>
                        <span className="text-pf-muted">{formatDuration(tool.avgDurationMs)}</span>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-pf-surface overflow-hidden">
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

      {/* Recent Security Incidents */}
      <div className="pf-card p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Recent Security Incidents</h2>
            <p className="text-xs text-pf-secondary">
              Latest cryptographic verification results and rule-based alerts
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <button
              type="button"
              onClick={() => onNavigate('investigations')}
              className="font-medium text-pf-accent-text hover:text-pf-accent transition-colors whitespace-nowrap"
            >
              Investigations
            </button>
            <button
              type="button"
              onClick={() => onNavigate('anomalies')}
              className="font-medium text-pf-secondary hover:text-pf-text transition-colors whitespace-nowrap"
            >
              Anomaly Center
            </button>
          </div>
        </div>

        {(data.securityEvents ?? []).length === 0 ? (
          <div className="py-10 text-center text-xs text-pf-muted">
            No security or verification events recorded in this time window.
          </div>
        ) : (
          <div className="divide-y divide-pf-border">
            {(data.securityEvents ?? []).slice(0, 7).map((ev) => {
              const isVerified = ev.severity === 'verified';
              const isCritical = ev.severity === 'critical';
              const isWarning = ev.severity === 'warning';

              const colorClass = isVerified
                ? 'text-pf-verified-text'
                : isCritical
                  ? 'text-pf-failed-text'
                  : isWarning
                    ? 'text-pf-warning-text'
                    : 'text-pf-accent-text';

              const iconBg = isVerified
                ? 'bg-pf-verified-bg border-pf-verified/25'
                : isCritical
                  ? 'bg-pf-failed-bg border-pf-failed/25'
                  : isWarning
                    ? 'bg-pf-warning-bg border-pf-warning/25'
                    : 'bg-pf-nav-active border-pf-accent/25';

              return (
                <div
                  key={`${ev.kind}-${ev.id}`}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={`h-7 w-7 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${iconBg} ${colorClass}`}
                    >
                      {isVerified ? (
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-medium text-pf-text">{ev.title}</span>
                        {ev.executionId && (
                          <button
                            type="button"
                            onClick={() =>
                              ev.kind === 'integrity_mismatch' || ev.kind === 'verified'
                                ? onVerifyExecution(ev.executionId!)
                                : onInspectExecution(ev.executionId!)
                            }
                            className="font-mono text-[11px] text-pf-accent-text hover:text-pf-accent hover:underline"
                          >
                            {ev.executionId}
                          </button>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-pf-muted truncate max-w-2xl">
                        {ev.description}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0 pl-10 sm:pl-0 text-[11px]">
                    <span className={`font-medium whitespace-nowrap ${colorClass}`}>
                      {ev.statusLabel}
                    </span>
                    <span className="text-pf-border-hover" aria-hidden="true">·</span>
                    <span className="font-mono text-pf-muted tabular-nums whitespace-nowrap">
                      {formatRelativeTime(ev.timestamp)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Executions Table */}
      <div className="pf-card overflow-hidden">
        <div className="p-5 border-b border-pf-border flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Recent Executions</h2>
            <p className="text-xs text-pf-secondary">
              Select a row to open the Multi-Agent Intelligence Graph
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-56">
              <Search
                className="h-3.5 w-3.5 text-pf-muted absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={tableSearch}
                onChange={(e) => {
                  setTableSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Filter executions..."
                aria-label="Filter recent executions"
                className="pf-input w-full pl-8 pr-3 py-1.5 text-xs"
              />
            </div>

            <select
              aria-label="Filter by integrity status"
              value={integrityFilter}
              onChange={(e) => {
                setIntegrityFilter(e.target.value as 'all' | 'verified' | 'tampered' | 'unverified');
                setPage(1);
              }}
              className="pf-input px-2.5 py-1.5 text-xs"
            >
              <option value="all">All integrity</option>
              <option value="verified">Verified</option>
              <option value="tampered">Failed Verification</option>
              <option value="unverified">Unverified</option>
            </select>

            <select
              aria-label="Filter by execution status"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value as 'all' | 'success' | 'failed' | 'running');
                setPage(1);
              }}
              className="pf-input px-2.5 py-1.5 text-xs"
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
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-5 font-medium">Execution ID</th>
                <th className="py-2.5 px-3 font-medium">Workflow</th>
                <th className="py-2.5 px-3 font-medium">Agents</th>
                <th className="py-2.5 px-3 font-medium">Started</th>
                <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                <th className="py-2.5 px-3 font-medium">Integrity</th>
                <th className="py-2.5 px-3 font-medium">Status</th>
                <th className="py-2.5 px-5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={8} className="p-0">
                    <EmptyState
                      icon={Search}
                      title="No matching executions"
                      description="Adjust your search query or filters, or run a new demo trace."
                      actionLabel={allExecutions.length === 0 ? 'Run Demo Trace' : undefined}
                      onAction={allExecutions.length === 0 ? onOpenDemoModal : undefined}
                    />
                  </td>
                </tr>
              ) : (
                pageRows.map((exec) => (
                  <tr
                    key={exec.executionId}
                    onClick={() => onInspectExecution(exec.executionId)}
                    className="hover:bg-pf-surface transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5 font-mono font-medium text-pf-accent-text whitespace-nowrap">
                      {exec.executionId}
                      {exec.isDemo && (
                        <span className="ml-1.5 text-[10px] font-sans font-normal text-pf-muted">
                          · Demo
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-3 text-pf-text font-medium max-w-[190px] truncate">
                      {exec.workflowName}
                    </td>
                    <td className="py-3 px-3 text-pf-secondary max-w-[190px] truncate">
                      {exec.agents.length > 0 ? exec.agents.join(', ') : `${exec.agentCount} agents`}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-pf-muted whitespace-nowrap">
                      {formatDateTime(exec.startedAt)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-text whitespace-nowrap">
                      {formatDuration(exec.durationMs)}
                    </td>
                    <td className="py-3 px-3">
                      <IntegrityStatusText status={exec.integrityStatus} />
                    </td>
                    <td className="py-3 px-3">
                      <ExecutionStatusText status={exec.status} />
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onInspectExecution(exec.executionId);
                          }}
                          className="inline-flex items-center gap-1 font-medium text-pf-accent-text hover:text-pf-accent transition-colors"
                          title="Inspect execution graph"
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Inspect</span>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onVerifyExecution(exec.executionId);
                          }}
                          className="font-medium text-pf-secondary hover:text-pf-text transition-colors"
                          title="Verify integrity chain"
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

        <div className="px-5 py-3 border-t border-pf-border bg-pf-surface flex items-center justify-between text-xs text-pf-muted">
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
              className="pf-btn-secondary p-1.5 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <span className="font-mono tabular-nums text-pf-text">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              aria-label="Next page"
              className="pf-btn-secondary p-1.5 disabled:opacity-40"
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
