import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import type { ExecutionSummary, WorkflowSummary } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDateTime, formatDuration, formatRelativeTime } from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText } from '../components/StatusIndicator.tsx';

interface WorkflowExplorerViewProps {
  workflows: WorkflowSummary[];
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onInspectExecution: (executionId: string) => void;
}

const PAGE_SIZE = 5;

export function WorkflowExplorerView({
  workflows,
  loading,
  error,
  onRefresh,
  onInspectExecution,
}: WorkflowExplorerViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'paused' | 'archived'>('all');
  const [sortBy, setSortBy] = useState<'createdAt' | 'executionCount' | 'name'>('executionCount');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [selectedWorkflow, setSelectedWorkflow] = useState<WorkflowSummary | null>(null);
  const [workflowExecutions, setWorkflowExecutions] = useState<ExecutionSummary[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newTags, setNewTags] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = workflows.filter((wf) => {
      if (statusFilter !== 'all' && wf.status !== statusFilter) return false;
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
  }, [workflows, search, statusFilter, sortBy, sortDir]);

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
    try {
      const res = await apiFetch(`/api/v1/workflows/${encodeURIComponent(wf.workflowId)}`);
      const data = await res.json();
      if (res.ok) {
        setWorkflowExecutions(data.executions ?? []);
      }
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
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={() => setSelectedWorkflow(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] hover:text-[#172033] transition-colors mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Workflow Explorer</span>
            </button>
            <h1 className="text-2xl font-bold tracking-tight text-[#172033]">
              {selectedWorkflow.name}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
              <span className="font-mono font-medium text-[#0D9488]">{selectedWorkflow.workflowId}</span>
              <span aria-hidden="true">·</span>
              <ExecutionStatusText status={selectedWorkflow.status} />
              <span aria-hidden="true">·</span>
              <span>Created {formatDateTime(selectedWorkflow.createdAt)}</span>
              {selectedWorkflow.isDemo && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Demo workflow</span>
                </>
              )}
            </div>
            <p className="mt-2 text-sm text-[#475569] max-w-2xl">{selectedWorkflow.description}</p>
          </div>
        </div>

        <div className="pf-card overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E5EAF1] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#172033]">Execution History</h2>
            <span className="text-xs font-mono text-[#64748B] tabular-nums">
              {workflowExecutions.length} recorded run(s)
            </span>
          </div>
          {detailLoading ? (
            <div className="p-10 flex justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
            </div>
          ) : workflowExecutions.length === 0 ? (
            <div className="p-10 text-center text-xs text-[#94A3B8]">
              No executions recorded for this workflow yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                    <th className="py-2.5 px-5 font-medium">Execution ID</th>
                    <th className="py-2.5 px-3 font-medium">Request Prompt</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 px-3 font-medium">Integrity</th>
                    <th className="py-2.5 px-3 font-medium text-right">Events</th>
                    <th className="py-2.5 px-3 font-medium text-right">Duration</th>
                    <th className="py-2.5 px-5 font-medium text-right">Started</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF1]">
                  {workflowExecutions.map((exec) => (
                    <tr
                      key={exec.executionId}
                      onClick={() => onInspectExecution(exec.executionId)}
                      className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-5 font-mono font-medium text-[#0D9488] hover:underline whitespace-nowrap">
                        {exec.executionId}
                      </td>
                      <td className="py-3 px-3 text-[#475569] max-w-xs truncate">{exec.prompt}</td>
                      <td className="py-3 px-3">
                        <ExecutionStatusText status={exec.status} />
                      </td>
                      <td className="py-3 px-3">
                        <IntegrityStatusText status={exec.integrityStatus} />
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#172033]">
                        {exec.totalEvents}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-[#172033]">
                        {formatDuration(exec.durationMs)}
                      </td>
                      <td className="py-3 px-5 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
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
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Workflow Explorer</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Manage registered AI workflows and inspect their execution histories
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] transition-colors whitespace-nowrap shrink-0 shadow-xs"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Workflow</span>
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="h-4 w-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by workflow name, ID, or description..."
            className="w-full rounded-xl bg-white border border-[#E5EAF1] pl-9 pr-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:outline-none shadow-2xs"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-white border border-[#E5EAF1] shadow-2xs w-fit">
          {(['all', 'active', 'paused', 'archived'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => {
                setStatusFilter(st);
                setPage(1);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg capitalize transition-colors whitespace-nowrap ${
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

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Workflows Table */}
      <div className="pf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-3 px-5 font-medium">Workflow ID</th>
                <th className="py-3 px-3 font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('name')}
                    className="inline-flex items-center gap-1 hover:text-[#172033] transition-colors"
                  >
                    <span>Name & Description</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="py-3 px-3 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('executionCount')}
                    className="inline-flex items-center gap-1 hover:text-[#172033] transition-colors"
                  >
                    <span>Executions</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="py-3 px-3 font-medium">Last Execution</th>
                <th className="py-3 px-3 font-medium">Status</th>
                <th className="py-3 px-5 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('createdAt')}
                    className="inline-flex items-center gap-1 hover:text-[#172033] transition-colors"
                  >
                    <span>Created</span>
                    <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {loading && workflows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center">
                    <Loader2 className="h-5 w-5 animate-spin text-[#0D9488] mx-auto" />
                  </td>
                </tr>
              ) : pageItems.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-[#94A3B8]">
                    No workflows match your current filter.
                  </td>
                </tr>
              ) : (
                pageItems.map((wf) => (
                  <tr
                    key={wf.workflowId}
                    onClick={() => openWorkflowDetail(wf)}
                    className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                  >
                    <td className="py-3.5 px-5 font-mono font-medium text-[#0D9488] whitespace-nowrap">
                      {wf.workflowId}
                    </td>
                    <td className="py-3.5 px-3 max-w-md">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[#172033]">{wf.name}</span>
                        {wf.isDemo && (
                          <span className="text-[11px] text-[#94A3B8]">· Demo</span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[#64748B] truncate">{wf.description}</p>
                    </td>
                    <td className="py-3.5 px-3 text-right font-mono tabular-nums text-[#172033] font-medium">
                      {wf.executionCount}
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                      {wf.lastExecutionAt ? formatRelativeTime(wf.lastExecutionAt) : 'None yet'}
                    </td>
                    <td className="py-3.5 px-3">
                      <ExecutionStatusText status={wf.status} />
                    </td>
                    <td className="py-3.5 px-5 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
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

        {/* Pagination */}
        <div className="px-5 py-3 border-t border-[#E5EAF1] bg-[#FAFCFF] flex items-center justify-between text-xs text-[#64748B]">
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

      {/* Create Workflow Modal */}
      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/35 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#172033]">Create Workflow</h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                className="p-1 text-[#64748B] hover:text-[#172033] rounded-lg hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateWorkflow} className="mt-4 space-y-4">
              <div>
                <label htmlFor="wf-name" className="block text-xs font-medium text-[#172033] mb-1.5">
                  Workflow Name
                </label>
                <input
                  id="wf-name"
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Support Triage Pipeline"
                  className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="wf-desc" className="block text-xs font-medium text-[#172033] mb-1.5">
                  Description
                </label>
                <textarea
                  id="wf-desc"
                  required
                  rows={3}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Describe the agents, tools, and verification steps in this workflow..."
                  className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="wf-tags" className="block text-xs font-medium text-[#172033] mb-1.5">
                  Tags (comma-separated, optional)
                </label>
                <input
                  id="wf-tags"
                  type="text"
                  value={newTags}
                  onChange={(e) => setNewTags(e.target.value)}
                  placeholder="research, production"
                  className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2 text-xs text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none"
                />
              </div>
              {createError && <p className="text-xs text-[#DC2626]">{createError}</p>}
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5EAF1]">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-[#475569] hover:bg-slate-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] hover:bg-[#0F766E] rounded-xl disabled:opacity-60"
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
