import { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  Bot,
  CheckCircle2,
  FileOutput,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Play,
  Search,
  ShieldAlert,
  ShieldCheck,
  User,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {
  ExecutionEventDTO,
  ExecutionSummary,
  GraphEdgeDTO,
  GraphNodeDTO,
} from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import {
  formatDateTime,
  formatDuration,
  formatEventTypeLabel,
  formatShortHash,
} from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText } from '../components/StatusIndicator.tsx';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { useChartTheme } from '../lib/theme.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

interface ExecutionInspectorViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onOpenIntegrity: (executionId: string) => void;
  onOpenTimeMachine?: (executionId: string) => void;
  onOpenDemoModal: () => void;
  refreshToken: number;
}

type FlowNodeData = GraphNodeDTO['data'];

function ProofFlowTraceNode({ data, selected }: NodeProps<Node<FlowNodeData>>) {
  const { event, integrityFlag, nodeKind } = data;
  const isTampered = integrityFlag === 'tampered';
  const isBroken = integrityFlag === 'broken_link';

  const iconMap = {
    user: <User className="h-4 w-4 text-pf-running-text" />,
    agent: <Bot className="h-4 w-4 text-pf-accent-text" />,
    tool: <Wrench className="h-4 w-4 text-pf-verified-text" />,
    verification: <ShieldCheck className="h-4 w-4 text-pf-verified-text" />,
    output: <FileOutput className="h-4 w-4 text-pf-accent-text" />,
    error: <XCircle className="h-4 w-4 text-pf-failed-text" />,
  };

  let borderClass = 'border-pf-border hover:border-pf-border-hover';
  if (isTampered) borderClass = 'border-pf-failed ring-1 ring-pf-failed/35';
  else if (isBroken) borderClass = 'border-pf-warning ring-1 ring-pf-warning/35';
  else if (selected) borderClass = 'border-pf-accent ring-1 ring-pf-accent/45';

  return (
    <div
      className={`w-[280px] rounded-xl bg-pf-card border ${borderClass} px-4 py-3 text-left transition-colors shadow-sm`}
    >
      <Handle
        type="target"
        position={Position.Top}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center shrink-0">
            {isTampered ? <ShieldAlert className="h-4 w-4 text-pf-failed-text" /> : iconMap[nodeKind]}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-pf-text truncate">{event.label}</div>
            <div className="text-[11px] text-pf-secondary truncate">
              {formatEventTypeLabel(event.eventType)} · {formatDuration(event.durationMs)}
            </div>
          </div>
        </div>
        <span className="text-[10px] font-mono text-pf-muted shrink-0 tabular-nums">
          #{event.sequenceIndex + 1}
        </span>
      </div>

      <div className="mt-2.5 pt-2 border-t border-pf-border flex items-center justify-between gap-2 text-[10px] font-mono">
        <span className="text-pf-muted truncate">{formatShortHash(event.eventHash, 8, 6)}</span>
        {isTampered ? (
          <span className="text-pf-failed-text font-semibold whitespace-nowrap">Modified</span>
        ) : isBroken ? (
          <span className="text-pf-warning-text font-semibold whitespace-nowrap">Chain break</span>
        ) : event.status === 'failed' ? (
          <span className="text-pf-failed-text font-semibold whitespace-nowrap">Failed</span>
        ) : event.eventType === 'agent_handoff' ? (
          <span className="text-pf-accent-text font-medium whitespace-nowrap">Handoff</span>
        ) : (
          <span className="text-pf-verified-text font-medium whitespace-nowrap">Hashed</span>
        )}
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
    </div>
  );
}

const nodeTypes = { proofflowNode: ProofFlowTraceNode };

export function ExecutionInspectorView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onOpenIntegrity,
  onOpenTimeMachine,
  onOpenDemoModal,
  refreshToken,
}: ExecutionInspectorViewProps) {
  const chartTheme = useChartTheme();
  const [nodes, setNodes] = useState<Node<FlowNodeData>[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<ExecutionEventDTO | null>(null);
  const [selectedFlag, setSelectedFlag] = useState<FlowNodeData['integrityFlag']>('valid');
  const [graphSearch, setGraphSearch] = useState('');
  const [nodeFilter, setNodeFilter] = useState<'all' | 'failed' | 'handoff' | 'tool' | 'tampered'>('all');
  const [highlightDownstream, setHighlightDownstream] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  const activeExec = useMemo(
    () => executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
    [executions, selectedExecutionId],
  );

  useEffect(() => {
    if (!activeExec) return;
    let cancelled = false;

    async function loadGraph() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/graph`,
        );
        const data = await parseJsonResponse<{
          nodes?: GraphNodeDTO[];
          edges?: GraphEdgeDTO[];
        }>(res, 'Failed to load execution graph');
        if (cancelled) return;

        const apiNodes = (data.nodes ?? []) as GraphNodeDTO[];
        const apiEdges = (data.edges ?? []) as GraphEdgeDTO[];

        setNodes(
          apiNodes.map((n) => ({
            id: n.id,
            type: 'proofflowNode',
            position: n.position,
            data: n.data,
          })),
        );
        setEdges(
          apiEdges.map((e) => ({
            id: e.id,
            source: e.source,
            target: e.target,
            type: 'smoothstep',
            animated: Boolean(e.animated),
            style: {
              stroke: e.data?.isBrokenLink ? chartTheme.failed : chartTheme.primary,
              strokeWidth: e.data?.isBrokenLink ? 2.2 : 1.75,
              strokeDasharray: e.data?.isBrokenLink ? '6 4' : undefined,
            },
          })),
        );

        if (apiNodes.length > 0) {
          const flaggedNode =
            apiNodes.find((n) => n.data.integrityFlag === 'tampered') ?? apiNodes[0];
          setSelectedEvent(flaggedNode.data.event);
          setSelectedFlag(flaggedNode.data.integrityFlag);
        } else {
          setSelectedEvent(null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load execution trace.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadGraph();
    return () => {
      cancelled = true;
    };
  }, [activeExec?.executionId, refreshToken]);

  const downstreamSet = useMemo(() => {
    const out = new Set<string>();
    if (!highlightDownstream || !selectedEvent) return out;
    const adj = new Map<string, string[]>();
    for (const e of edges) {
      const list = adj.get(e.source) ?? [];
      list.push(e.target);
      adj.set(e.source, list);
    }
    const queue = [selectedEvent.eventId];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const nxt of adj.get(curr) ?? []) {
        if (!out.has(nxt)) {
          out.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return out;
  }, [edges, selectedEvent, highlightDownstream]);

  const displayedNodes = useMemo(() => {
    const q = graphSearch.trim().toLowerCase();
    return nodes.map((n) => {
      const ev = n.data.event;
      const matchesFilter =
        nodeFilter === 'all' ||
        (nodeFilter === 'failed' && (ev.status === 'failed' || ev.eventType === 'error')) ||
        (nodeFilter === 'handoff' && ev.eventType === 'agent_handoff') ||
        (nodeFilter === 'tool' && (ev.eventType === 'tool_call' || ev.eventType === 'tool_result')) ||
        (nodeFilter === 'tampered' &&
          (n.data.integrityFlag === 'tampered' || n.data.integrityFlag === 'broken_link'));
      const matchesQuery =
        !q ||
        ev.label.toLowerCase().includes(q) ||
        ev.agentName.toLowerCase().includes(q) ||
        ev.eventId.toLowerCase().includes(q);
      const dimmed = !matchesFilter || !matchesQuery;
      return {
        ...n,
        style: {
          opacity: dimmed ? 0.25 : 1,
        },
      };
    });
  }, [nodes, graphSearch, nodeFilter]);

  const displayedEdges = useMemo(() => {
    return edges.map((e) => {
      const isPath =
        highlightDownstream &&
        selectedEvent &&
        (e.source === selectedEvent.eventId || downstreamSet.has(e.source)) &&
        downstreamSet.has(e.target);
      return {
        ...e,
        animated: Boolean(e.animated || isPath),
        style: {
          ...e.style,
          stroke: isPath
            ? chartTheme.verified
            : e.data?.isBrokenLink
              ? chartTheme.failed
              : chartTheme.primary,
          strokeWidth: isPath ? 2.4 : (e.style?.strokeWidth ?? 1.75),
          opacity: highlightDownstream && selectedEvent && !isPath ? 0.3 : 1,
        },
      };
    });
  }, [edges, highlightDownstream, selectedEvent, downstreamSet, chartTheme]);

  return (
    <div
      className={
        fullscreen
          ? 'fixed inset-0 z-50 bg-pf-bg p-4 sm:p-6 overflow-y-auto space-y-4'
          : 'space-y-5'
      }
    >
      {/* Header & Execution Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            Multi-Agent Intelligence Graph
          </h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Interactive provenance DAG of agent handoffs, tool calls, downstream paths, and hashes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select execution to inspect"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="pf-input px-3 py-2 text-xs font-mono max-w-xs"
          >
            {executions.map((ex) => (
              <option key={ex.executionId} value={ex.executionId}>
                {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
              </option>
            ))}
          </select>

          {activeExec && (
            <button
              type="button"
              onClick={() => onOpenIntegrity(activeExec.executionId)}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
              <span>Verify Chain</span>
            </button>
          )}

          {activeExec && onOpenTimeMachine && (
            <button
              type="button"
              onClick={() => onOpenTimeMachine(activeExec.executionId)}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs whitespace-nowrap"
            >
              <History className="h-3.5 w-3.5 text-pf-accent-text" aria-hidden="true" />
              <span>Time Machine</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDemoModal}
            className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Run Demo</span>
          </button>
        </div>
      </div>

      {/* Metadata Strip */}
      {activeExec && (
        <div className="pf-card px-5 py-4 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 text-xs">
          <div>
            <div className="text-pf-muted">Execution ID</div>
            <div className="mt-1 font-mono font-medium text-pf-accent-text">{activeExec.executionId}</div>
          </div>
          <div>
            <div className="text-pf-muted">Workflow</div>
            <div className="mt-1 font-medium text-pf-text truncate">{activeExec.workflowName}</div>
          </div>
          <div>
            <div className="text-pf-muted">Status &amp; Integrity</div>
            <div className="mt-1 flex items-center gap-2.5 flex-wrap">
              <ExecutionStatusText status={activeExec.status} />
              <IntegrityStatusText status={activeExec.integrityStatus} />
            </div>
          </div>
          <div>
            <div className="text-pf-muted">Started</div>
            <div className="mt-1 font-mono tabular-nums text-pf-secondary truncate">
              {formatDateTime(activeExec.startedAt)}
            </div>
          </div>
          <div>
            <div className="text-pf-muted">Duration · Events</div>
            <div className="mt-1 font-mono tabular-nums text-pf-text">
              {formatDuration(activeExec.durationMs)} · {activeExec.totalEvents}
            </div>
          </div>
          <div>
            <div className="text-pf-muted">Source · Signature</div>
            <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-pf-secondary">
              <span>{activeExec.isDemo ? 'Demo' : 'Live'}</span>
              {activeExec.finalizedAt && (
                <span className="text-pf-verified-text">· Signed</span>
              )}
            </div>
          </div>
        </div>
      )}

      {error && <ErrorState message={error} />}

      {/* Search & Filter Toolbar */}
      <div className="pf-card px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative min-w-[200px] flex-1 max-w-xs">
            <Search
              className="h-3.5 w-3.5 text-pf-muted absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="text"
              value={graphSearch}
              onChange={(e) => setGraphSearch(e.target.value)}
              placeholder="Search agent, step, or event ID…"
              aria-label="Search graph nodes"
              className="pf-input w-full pl-8 pr-3 py-1.5 text-xs"
            />
          </div>
          <select
            aria-label="Filter graph nodes"
            value={nodeFilter}
            onChange={(e) => setNodeFilter(e.target.value as typeof nodeFilter)}
            className="pf-input px-2.5 py-1.5 text-xs"
          >
            <option value="all">All events ({nodes.length})</option>
            <option value="handoff">Handoffs only</option>
            <option value="tool">Tool calls only</option>
            <option value="failed">Failures only</option>
            <option value="tampered">Integrity violations</option>
          </select>
          <label className="inline-flex items-center gap-2 text-pf-secondary hover:text-pf-text cursor-pointer select-none">
            <input
              type="checkbox"
              checked={highlightDownstream}
              onChange={(e) => setHighlightDownstream(e.target.checked)}
              className="accent-pf-accent"
            />
            <span>Highlight downstream path</span>
          </label>
        </div>
        <button
          type="button"
          onClick={() => setFullscreen((f) => !f)}
          className="pf-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 shrink-0"
        >
          {fullscreen ? (
            <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>{fullscreen ? 'Exit' : 'Fullscreen'}</span>
        </button>
      </div>

      {/* Main Split: Graph + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div
          className={`xl:col-span-7 pf-card overflow-hidden relative bg-pf-bg ${
            fullscreen ? 'h-[calc(100vh-220px)]' : 'h-[580px]'
          }`}
        >
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <EmptyState
                icon={Bot}
                title="No execution events"
                description="Run a demo trace to visualize the multi-agent provenance graph."
                actionLabel="Run Demo Trace"
                onAction={onOpenDemoModal}
              />
            </div>
          ) : (
            <ReactFlow
              nodes={displayedNodes}
              edges={displayedEdges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.22 }}
              minZoom={0.35}
              maxZoom={1.6}
              onNodeClick={(_evt, node) => {
                setSelectedEvent(node.data.event);
                setSelectedFlag(node.data.integrityFlag);
              }}
            >
              <Background color={chartTheme.canvasDot} gap={22} size={1.2} />
              <Controls showInteractive={false} />
              <MiniMap
                nodeColor={(node) => {
                  const d = node.data as FlowNodeData;
                  if (d.integrityFlag === 'tampered') return chartTheme.failed;
                  if (d.integrityFlag === 'broken_link') return chartTheme.warning;
                  return chartTheme.primary;
                }}
                maskColor={chartTheme.minimapMask}
                bgColor={chartTheme.cardBg}
              />
            </ReactFlow>
          )}
        </div>

        {/* Event Inspector Panel */}
        <div className="xl:col-span-5 pf-card p-5 h-[580px] overflow-y-auto flex flex-col">
          {!selectedEvent ? (
            <div className="flex-1 flex items-center justify-center text-xs text-pf-muted text-center px-6">
              Select a node in the provenance graph to inspect its payload and cryptographic proof.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-pf-border">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-pf-muted">
                    <span className="font-mono font-medium text-pf-accent-text">
                      {selectedEvent.eventId}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">Step {selectedEvent.sequenceIndex + 1}</span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-pf-text break-words">
                    {selectedEvent.label}
                  </h2>
                </div>
                {selectedFlag === 'tampered' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-failed-text shrink-0">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Modified</span>
                  </span>
                ) : selectedFlag === 'broken_link' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-warning-text shrink-0">
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chain break</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-verified-text shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Valid</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-pf-muted">Agent</div>
                  <div className="mt-0.5 text-pf-text font-medium">{selectedEvent.agentName}</div>
                </div>
                <div>
                  <div className="text-pf-muted">Event Type</div>
                  <div className="mt-0.5 text-pf-text">
                    {formatEventTypeLabel(selectedEvent.eventType)}
                  </div>
                </div>
                <div>
                  <div className="text-pf-muted">Timestamp</div>
                  <div className="mt-0.5 font-mono text-[11px] text-pf-secondary">
                    {formatDateTime(selectedEvent.eventTimestamp)}
                  </div>
                </div>
                <div>
                  <div className="text-pf-muted">Status · Duration</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <ExecutionStatusText status={selectedEvent.status} />
                    <span className="font-mono text-pf-muted tabular-nums">
                      · {formatDuration(selectedEvent.durationMs)}
                    </span>
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-pf-muted">Parent Event</div>
                  <div className="mt-0.5 font-mono text-pf-secondary">
                    {selectedEvent.parentEventId ?? 'Genesis (root event)'}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-pf-border space-y-3">
                <HashDisplay
                  label="Current Event Hash (SHA-256)"
                  value={selectedEvent.eventHash}
                  tone={selectedFlag === 'tampered' ? 'failed' : 'accent'}
                />
                <HashDisplay
                  label="Previous Event Hash"
                  value={selectedEvent.prevHash}
                  tone={selectedFlag === 'broken_link' ? 'failed' : 'default'}
                />
              </div>

              <div className="pt-3 border-t border-pf-border space-y-3 text-xs">
                <div>
                  <div className="text-pf-secondary font-medium mb-1">Input Payload</div>
                  <pre className="font-mono text-[11px] text-pf-text bg-pf-code-bg border border-pf-border rounded-lg p-3 overflow-x-auto max-h-36">
                    {JSON.stringify(selectedEvent.inputPayload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-pf-secondary font-medium mb-1">Output Payload</div>
                  <pre
                    className={`font-mono text-[11px] border rounded-lg p-3 overflow-x-auto max-h-44 ${
                      selectedFlag === 'tampered'
                        ? 'bg-pf-failed-bg border-pf-failed/30 text-pf-failed-text'
                        : 'bg-pf-code-bg border-pf-border text-pf-text'
                    }`}
                  >
                    {JSON.stringify(selectedEvent.outputPayload, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Horizontal Execution Timeline */}
      <div className="pf-card p-5">
        <h2 className="text-sm font-semibold text-pf-text mb-3">Execution Timeline</h2>
        <div className="flex items-stretch gap-2.5 overflow-x-auto pb-2">
          {nodes.map((node) => {
            const ev = node.data.event;
            const isSelected = selectedEvent?.eventId === ev.eventId;
            const isTampered = node.data.integrityFlag === 'tampered';
            const isFailed = ev.status === 'failed' || ev.eventType === 'error';
            const isHandoff = ev.eventType === 'agent_handoff';
            return (
              <button
                key={ev.eventId}
                type="button"
                onClick={() => {
                  setSelectedEvent(ev);
                  setSelectedFlag(node.data.integrityFlag);
                }}
                className={`min-w-[175px] rounded-lg border px-3 py-2.5 text-left transition-colors shrink-0 ${
                  isTampered || isFailed
                    ? 'bg-pf-failed-bg border-pf-failed/40'
                    : isSelected
                      ? 'bg-pf-nav-active border-pf-accent'
                      : isHandoff
                        ? 'bg-pf-surface border-pf-accent/35 hover:border-pf-accent/70'
                        : 'bg-pf-surface border-pf-border hover:border-pf-border-hover'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-pf-muted tabular-nums">
                  <span>Step {ev.sequenceIndex + 1}</span>
                  <span>{formatDuration(ev.durationMs)}</span>
                </div>
                <div className="mt-1 text-xs font-medium text-pf-text truncate">{ev.label}</div>
                <div className="mt-0.5 text-[10px] font-mono text-pf-muted truncate">
                  {isFailed ? 'FAILED · ' : isHandoff ? 'HANDOFF · ' : ''}
                  {formatShortHash(ev.eventHash, 6, 4)}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
