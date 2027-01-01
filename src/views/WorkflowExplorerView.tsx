import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  GitBranch,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { ExecutionSummary, WorkflowSummary } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDateTime, formatDuration, formatRelativeTime } from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText } from '../components/StatusIndicator.tsx';
import { EmptyState, ErrorState, SkeletonRows } from '../components/ui/StatePanels.tsx';

interface WorkflowExplorerViewProps {
  workflows: WorkflowSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onInspectExecution: (executionId: string) => void;
}

const PAGE_SIZE = 8;

type DateWindow = 'all' | '24h' | '7d' | '30d';

export function WorkflowExplorerView({
  workflows,
  loading,
  error,
  onRefresh,
  onInspectExecution,
}: WorkflowExplorerViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'archived'>('all');
  const [dateWindow, setDateWindow] = useState<DateWindow>('all');
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [sortBy, setSortBy] = useState<'createdAt' | 'executionCount' | 'name'>('executionCount');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [selectedWorkflow, setSelectedWorkflow] = useState<WorkflowSummary | null>(null);
  const [workflowExecutions, setWorkflowExecutions] = useState<ExecutionSummary[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newTags, setNewTags] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = Date.now();
    const windowMs =
      dateWindow === '24h'
        ? 86_400_000
        : dateWindow === '7d'
          ? 7 * 86_400_000
          : dateWindow === '30d'
            ? 30 * 86_400_000
            : null;

    const list = workflows.filter((wf) => {
      if (statusFilter !== 'all' && wf.status !== statusFilter) return false;
      if (windowMs !== null) {
        const ts = new Date(wf.lastExecutionAt || wf.createdAt).getTime();
        if (!Number.isFinite(ts) || now - ts > windowMs) return false;
      }
      if (!q) return true;
      return (
        wf.name.toLowerCase().includes(q) ||
        wf.workflowId.toLowerCase().includes(q) ||
        wf.description.toLowerCase().includes(q)
      );
    });

    return [...list].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'executionCount') cmp = a.executionCount - b.executionCount;
      else cmp = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [workflows, search, statusFilter, dateWindow, sortBy, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const pageItems = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  function toggleSort(column: 'createdAt' | 'executionCount' | 'name') {
    if (sortBy === column) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(column);
      setSortDir('desc');
    }
  }

  async function openWorkflowDetail(wf: WorkflowSummary) {
    setSelectedWorkflow(wf);
    setDetailLoading(true);
    setDetailError(null);
    setWorkflowExecutions([]);
    try {
      const res = await apiFetch(`/api/v1/workflows/${encodeURIComponent(wf.workflowId)}`);
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Failed to load workflow history (HTTP ${res.status}).`);
      }
      setWorkflowExecutions(data.executions ?? []);
    } catch (err) {
      setDetailError(
        err instanceof Error ? err.message : 'Unable to load execution history for this workflow.',
      );
    } finally {
      setDetailLoading(false);
    }
  }

  async function handleCreateWorkflow(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim() || !newDescription.trim()) return;
    setCreating(true);
    setCreateError(null);
    try {
      const tags = newTags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await apiFetch('/api/v1/workflows', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          description: newDescription.trim(),
          status: 'active',
          tags,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to create workflow.');
      }
      setNewName('');
      setNewDescription('');
      setNewTags('');
      setCreateOpen(false);
      onRefresh();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create workflow.');
    } finally {
      setCreating(false);
    }
  }

  if (selectedWorkflow) {
    return (
      <div className="space-y-6">
        <div>
          <button
            type="button"
            onClick={() => setSelectedWorkflow(null)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-secondary hover:text-pf-text transition-colors mb-3"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Workflows</span>
          </button>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            {selectedWorkflow.name}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-pf-secondary">
            <span className="font-mono font-medium text-pf-accent-text">{selectedWorkflow.workflowId}</span>
            <span className="text-pf-border-hover" aria-hidden="true">·</span>
            <ExecutionStatusText status={selectedWorkflow.status} />
            <span className="text-pf-border-hover" aria-hidden="true">·</span>
            <span>Created {formatDateTime(selectedWorkflow.createdAt)}</span>
            {selectedWorkflow.isDemo && (
              <>
                <span className="text-pf-border-hover" aria-hidden="true">·</span>
                <span>Demo workflow</span>
              </>
            )}
          </div>
          <p className="mt-2 text-sm text-pf-secondary max-w-2xl">{selectedWorkflow.description}</p>
        </div>

        <div className="pf-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-pf-border flex items-center justify-between">
            <h2 className="text-sm font-semibold text-pf-text">Execution History</h2>
            <span className="text-xs font-mono text-pf-muted tabular-nums">
              {workflowExecutions.length} run(s)
            </span>
          </div>
          {detailLoading ? (
            <div className="p-10 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
            </div>
          ) : detailError ? (
            <div className="p-5">
              <ErrorState
                message={detailError}
                onRetry={() => openWorkflowDetail(selectedWorkflow)}
              />
            </div>
          ) : workflowExecutions.length === 0 ? (
            <EmptyState
              icon={GitBranch}
              title="No executions yet"
              description="This workflow is registered, but no runs have been recorded."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                    <th className="py-2.5 px-5 font-medium">Execution ID</th>
                    <th className="py-2.5 px-3 font-medium">Prompt</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Integrity</th>
                    <th className="py-2.5 px-3 font-medium text-right">Events</th>
                    <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                    <th className="py-2.5 px-5 font-medium text-right">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-pf-border">
                  {workflowExecutions.map((exec) => (
                    <tr
                      key={exec.executionId}
                      onClick={() => onInspectExecution(exec.executionId)}
                      className="hover:bg-pf-surface transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-5 font-mono font-medium text-pf-accent-text hover:underline whitespace-nowrap">
                        {exec.executionId}
                      </td>
                      <td className="py-3 px-3 text-pf-secondary max-w-xs truncate">{exec.prompt}</td>
                      <td className="py-3 px-3">
                        <ExecutionStatusText status={exec.status} />
                      </td>
                      <td className="py-3 px-3">
                        <IntegrityStatusText status={exec.integrityStatus} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-text">
                        {exec.totalEvents}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-text">
                        {formatDuration(exec.durationMs)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-pf-muted whitespace-nowrap">
                        {formatRelativeTime(exec.startedAt)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Workflows</h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Registered multi-agent workflows and their verifiable execution histories
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New Workflow</span>
        </button>
      </div>

      {/* Filter & View Mode Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search
              className="h-3.5 w-3.5 text-pf-muted absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search name, ID, or description..."
              aria-label="Search workflows"
              className="pf-input w-full pl-8 pr-3 py-1.5 text-xs"
            />
          </div>

          <select
            aria-label="Filter workflows by activity window"
            value={dateWindow}
            onChange={(e) => {
              setDateWindow(e.target.value as DateWindow);
              setPage(1);
            }}
            className="pf-input px-2.5 py-1.5 text-xs"
          >
            <option value="all">All time</option>
            <option value="24h">Active in 24h</option>
            <option value="7d">Active in 7d</option>
            <option value="30d">Active in 30d</option>
          </select>

          <select
            aria-label="Sort workflows"
            value={`${sortBy}:${sortDir}`}
            onChange={(e) => {
              const [col, dir] = e.target.value.split(':') as [
                'createdAt' | 'executionCount' | 'name',
                'asc' | 'desc',
              ];
              setSortBy(col);
              setSortDir(dir);
            }}
            className="pf-input px-2.5 py-1.5 text-xs"
          >
            <option value="executionCount:desc">Most executions</option>
            <option value="createdAt:desc">Newest first</option>
            <option value="createdAt:asc">Oldest first</option>
            <option value="name:asc">Name A–Z</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-pf-card border border-pf-border"
            role="group"
            aria-label="Filter by workflow status"
          >
            {(['all', 'active', 'paused', 'archived'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => {
                  setStatusFilter(st);
                  setPage(1);
                }}
                className={`px-2.5 py-1 text-xs font-medium rounded-md capitalize transition-colors whitespace-nowrap ${
                  statusFilter === st
                    ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                    : 'text-pf-secondary border border-transparent hover:text-pf-text'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          <div
            className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-pf-card border border-pf-border"
            role="group"
            aria-label="Toggle layout view"
          >
            <button
              type="button"
              onClick={() => setViewMode('table')}
              aria-label="Table view"
              aria-pressed={viewMode === 'table'}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'table'
                  ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                  : 'text-pf-muted border border-transparent hover:text-pf-text'
              }`}
            >
              <List className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Grid view"
              aria-pressed={viewMode === 'grid'}
              className={`p-1.5 rounded-md transition-colors ${
                viewMode === 'grid'
                  ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                  : 'text-pf-muted border border-transparent hover:text-pf-text'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={onRefresh} />}

      {viewMode === 'table' ? (
        <div className="pf-card overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                  <th className="py-2.5 px-5 font-medium">Workflow ID</th>
                  <th className="py-2.5 px-3 font-medium">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="inline-flex items-center gap-1 hover:text-pf-text transition-colors"
                    >
                      <span>Name & Description</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('executionCount')}
                      className="inline-flex items-center gap-1 hover:text-pf-text transition-colors"
                    >
                      <span>Executions</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                  <th className="py-2.5 px-3 font-medium">Last Run</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-5 font-medium text-right">
                    <button
                      type="button"
                      onClick={() => toggleSort('createdAt')}
                      className="inline-flex items-center gap-1 hover:text-pf-text transition-colors"
                    >
                      <span>Created</span>
                      <ArrowUpDown className="h-3 w-3" />
                    </button>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pf-border">
                {loading && workflows.length === 0 ? (
                  <SkeletonRows rows={5} columns={6} />
                ) : pageItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-0">
                      <EmptyState
                        icon={GitBranch}
                        title="No workflows found"
                        description="Adjust your filters or create a new workflow to start tracking runs."
                        actionLabel="New Workflow"
                        onAction={() => setCreateOpen(true)}
                      />
                    </td>
                  </tr>
                ) : (
                  pageItems.map((wf) => (
                    <tr
                      key={wf.workflowId}
                      onClick={() => openWorkflowDetail(wf)}
                      className="hover:bg-pf-surface transition-colors cursor-pointer"
                    >
                      <td className="py-3.5 px-5 font-mono font-medium text-pf-accent-text whitespace-nowrap">
                        {wf.workflowId}
                      </td>
                      <td className="py-3.5 px-3 max-w-md">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-pf-text">{wf.name}</span>
                          {wf.isDemo && (
                            <span className="text-[11px] text-pf-muted">· Demo</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-pf-muted truncate">{wf.description}</p>
                      </td>
                      <td className="py-3.5 px-3 text-right font-mono tabular-nums text-pf-text font-medium">
                        {wf.executionCount}
                      </td>
                      <td className="py-3.5 px-3 font-mono tabular-nums text-pf-secondary whitespace-nowrap">
                        {wf.lastExecutionAt ? formatRelativeTime(wf.lastExecutionAt) : 'None yet'}
                      </td>
                      <td className="py-3.5 px-3">
                        <ExecutionStatusText status={wf.status} />
                      </td>
                      <td className="py-3.5 px-5 text-right font-mono tabular-nums text-pf-muted whitespace-nowrap">
                        {new Date(wf.createdAt).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="px-5 py-3 border-t border-pf-border bg-pf-surface flex items-center justify-between text-xs text-pf-muted">
            <span className="tabular-nums">
              Showing {filtered.length === 0 ? 0 : (currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} workflows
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
      ) : pageItems.length === 0 ? (
        <div className="pf-card">
          <EmptyState
            icon={GitBranch}
            title="No workflows found"
            description="Adjust your filters or create a new workflow to start tracking runs."
            actionLabel="New Workflow"
            onAction={() => setCreateOpen(true)}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {pageItems.map((wf) => (
              <button
                key={wf.workflowId}
                type="button"
                onClick={() => openWorkflowDetail(wf)}
                className="pf-card hover:border-pf-border-hover hover:bg-pf-subtle p-5 text-left flex flex-col justify-between gap-4 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-accent/60"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] font-medium text-pf-accent-text">
                      {wf.workflowId}
                    </span>
                    <ExecutionStatusText status={wf.status} />
                  </div>
                  <h3 className="text-sm font-semibold text-pf-text">
                    {wf.name}
                    {wf.isDemo && (
                      <span className="ml-1.5 text-[11px] font-normal text-pf-muted">· Demo</span>
                    )}
                  </h3>
                  <p className="text-xs text-pf-secondary line-clamp-2 leading-relaxed">
                    {wf.description}
                  </p>
                </div>

                <div className="pt-3 border-t border-pf-border flex items-center justify-between text-[11px] font-mono tabular-nums text-pf-muted">
                  <span>{wf.executionCount} execution(s)</span>
                  <span>
                    {wf.lastExecutionAt ? formatRelativeTime(wf.lastExecutionAt) : 'No runs'}
                  </span>
                </div>
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between text-xs text-pf-muted px-1">
            <span className="tabular-nums">
              Showing {(currentPage - 1) * PAGE_SIZE + 1}–
              {Math.min(currentPage * PAGE_SIZE, filtered.length)} of {filtered.length} workflows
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
      )}

      {/* Create Workflow Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center pf-overlay backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-wf-title"
        >
          <div className="w-full max-w-md rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated  p-6">
            <div className="flex items-center justify-between">
              <h2 id="create-wf-title" className="text-base font-semibold text-pf-text">
                Create Workflow
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                aria-label="Close modal"
                className="p-1 text-pf-secondary hover:text-pf-text rounded-md hover:bg-pf-surface"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateWorkflow} className="mt-4 space-y-4">
              <div>
                <label htmlFor="wf-name" className="block text-xs font-medium text-pf-text mb-1.5">
                  Workflow Name
                </label>
                <input
                  id="wf-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Support Triage Pipeline"
                  className="pf-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="wf-desc" className="block text-xs font-medium text-pf-text mb-1.5">
                  Description
                </label>
                <textarea
                  id="wf-desc"
                  required
                  rows={3}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Describe the agents, tools, and verification steps..."
                  className="pf-input w-full px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="wf-tags" className="block text-xs font-medium text-pf-text mb-1.5">
                  Tags (comma-separated, optional)
                </label>
                <input
                  id="wf-tags"
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="research, production"
                  className="pf-input w-full px-3 py-2 text-xs"
                />
              </div>
              {createError && <p className="text-xs text-pf-failed-text">{createError}</p>}
              <div className="flex justify-end gap-2 pt-3 border-t border-pf-border">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="pf-btn-secondary px-4 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-60"
                >
                  {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Create</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
