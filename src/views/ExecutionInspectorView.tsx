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
  Check,
  CheckCircle2,
  Copy,
  FileOutput,
  Loader2,
  Play,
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
import {
  copyToClipboard,
  formatDateTime,
  formatDuration,
  formatEventTypeLabel,
  formatShortHash,
} from '../lib/format.ts';
import { ExecutionStatusText, IntegrityStatusText } from '../components/StatusIndicator.tsx';

interface ExecutionInspectorViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onOpenIntegrity: (executionId: string) => void;
  onOpenDemoModal: () => void;
  refreshToken: number;
}

type FlowNodeData = GraphNodeDTO['data'];

function ProofFlowTraceNode({ data, selected }: NodeProps<Node<FlowNodeData>>) {
  const { event, integrityFlag, nodeKind } = data;
  const isTampered = integrityFlag === 'tampered';
  const isBroken = integrityFlag === 'broken_link';

  const iconMap = {
    user: <User className="h-4 w-4 text-sky-400" />,
    agent: <Bot className="h-4 w-4 text-violet-400" />,
    tool: <Wrench className="h-4 w-4 text-cyan-400" />,
    verification: <ShieldCheck className="h-4 w-4 text-emerald-400" />,
    output: <FileOutput className="h-4 w-4 text-blue-400" />,
    error: <XCircle className="h-4 w-4 text-rose-400" />,
  };

  let borderClass = 'border-slate-700/80';
  if (isTampered) borderClass = 'border-rose-500 ring-1 ring-rose-500/40';
  else if (isBroken) borderClass = 'border-amber-500/80';
  else if (selected) borderClass = 'border-cyan-400 ring-1 ring-cyan-400/40';

  return (
    <div
      className={`w-[280px] rounded-xl bg-[#111826] border ${borderClass} px-4 py-3 text-left transition-colors`}
    >
      <Handle type="target" position={Position.Top} className="!bg-slate-600 !border-slate-900 !w-2 !h-2" />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-center shrink-0">
            {isTampered ? <ShieldAlert className="h-4 w-4 text-rose-400" /> : iconMap[nodeKind]}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-white truncate">{event.label}</div>
            <div className="text-[11px] text-slate-400 truncate">
              {formatEventTypeLabel(event.eventType)} · {formatDuration(event.durationMs)}
            </div>
          </div>
        </div>
        <span className="text-[10px] font-mono text-slate-500 shrink-0 tabular-nums">
          #{event.sequenceIndex + 1}
        </span>
      </div>

      <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[10px] font-mono">
        <span className="text-slate-400 truncate">{formatShortHash(event.eventHash, 8, 6)}</span>
        {isTampered ? (
          <span className="text-rose-400 font-medium whitespace-nowrap">Modified</span>
        ) : isBroken ? (
          <span className="text-amber-400 font-medium whitespace-nowrap">Chain break</span>
        ) : (
          <span className="text-emerald-400 whitespace-nowrap">Hashed</span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="!bg-slate-600 !border-slate-900 !w-2 !h-2" />
    </div>
  );
}

const nodeTypes = { proofflowNode: ProofFlowTraceNode };

export function ExecutionInspectorView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onOpenIntegrity,
  onOpenDemoModal,
  refreshToken,
}: ExecutionInspectorViewProps) {
  const [nodes, setNodes] = useState<Node<FlowNodeData>[]>([]);
  const [edges, setEdges] = useState<Edge[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<ExecutionEventDTO | null>(null);
  const [selectedFlag, setSelectedFlag] = useState<FlowNodeData['integrityFlag']>('valid');
  const [copiedHash, setCopiedHash] = useState<string | null>(null);

  const activeExec = useMemo(
    () =>
      executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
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
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load execution graph.');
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
              stroke: e.data?.isBrokenLink ? '#EF4444' : '#38BDF8',
              strokeWidth: e.data?.isBrokenLink ? 2.2 : 1.6,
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

    loadGraph();
    return () => {
      cancelled = true;
    };
  }, [activeExec?.executionId, refreshToken]);

  async function handleCopy(label: string, val: string) {
    const ok = await copyToClipboard(val);
    if (ok) {
      setCopiedHash(label);
      setTimeout(() => setCopiedHash(null), 1600);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header & Execution Selector */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Execution Inspector</h1>
          <p className="mt-1 text-sm text-slate-400">
            Interactive provenance graph — click any node to inspect inputs, outputs, parent link, and SHA-256 hash
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select execution to inspect"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="rounded-lg bg-[#111826] border border-slate-700/80 px-3 py-2 text-xs font-mono text-slate-100 focus:border-blue-500 focus:outline-none max-w-xs"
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
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#111826] border border-slate-700/80 rounded-lg hover:bg-[#172133] transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-cyan-400" />
              <span>Verify Chain</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDemoModal}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run Demo Trace</span>
          </button>
        </div>
      </div>

      {/* Execution Metadata Strip */}
      {activeExec && (
        <div className="rounded-xl bg-[#111826] border border-slate-800/80 px-5 py-4 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4 text-xs">
          <div>
            <div className="text-slate-400">Execution ID</div>
            <div className="mt-1 font-mono text-cyan-400">{activeExec.executionId}</div>
          </div>
          <div>
            <div className="text-slate-400">Workflow</div>
            <div className="mt-1 font-medium text-white truncate">{activeExec.workflowName}</div>
          </div>
          <div>
            <div className="text-slate-400">Status / Integrity</div>
            <div className="mt-1 flex items-center gap-2.5 flex-wrap">
              <ExecutionStatusText status={activeExec.status} />
              <IntegrityStatusText status={activeExec.integrityStatus} />
            </div>
          </div>
          <div>
            <div className="text-slate-400">Start · End</div>
            <div className="mt-1 font-mono tabular-nums text-slate-300 truncate">
              {formatDateTime(activeExec.startedAt)}
            </div>
          </div>
          <div>
            <div className="text-slate-400">Duration / Events</div>
            <div className="mt-1 font-mono tabular-nums text-slate-200">
              {formatDuration(activeExec.durationMs)} · {activeExec.totalEvents} events
            </div>
          </div>
          <div>
            <div className="text-slate-400">Agents / Tools</div>
            <div className="mt-1 font-mono tabular-nums text-slate-200">
              {activeExec.agentCount} agents · {activeExec.toolCount} tool calls
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-[#111826] border border-rose-500/40 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Main Split: React Flow Graph + Node Details Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 rounded-xl bg-[#0D131F] border border-slate-800/80 overflow-hidden h-[580px] relative">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-cyan-400" />
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
              <p className="text-sm text-slate-400">No execution events available to trace.</p>
              <button
                type="button"
                onClick={onOpenDemoModal}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500"
              >
                Run Demo Trace
              </button>
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.2 }}
              minZoom={0.4}
              maxZoom={1.5}
              onNodeClick={(_evt, node) => {
                setSelectedEvent(node.data.event);
                setSelectedFlag(node.data.integrityFlag);
              }}
            >
              <Background color="rgba(148,163,184,0.12)" gap={22} size={1} />
              <Controls showInteractive={false} />
              <MiniMap
                nodeColor={(node) => {
                  const d = node.data as FlowNodeData;
                  if (d.integrityFlag === 'tampered') return '#EF4444';
                  if (d.integrityFlag === 'broken_link') return '#F59E0B';
                  return '#38BDF8';
                }}
                maskColor="rgba(11,15,23,0.75)"
              />
            </ReactFlow>
          )}
        </div>

        {/* Event Inspector Side Panel */}
        <div className="xl:col-span-5 rounded-xl bg-[#111826] border border-slate-800/80 p-5 h-[580px] overflow-y-auto flex flex-col">
          {!selectedEvent ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
              Select a node in the provenance graph to inspect its cryptographic record.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-800/80">
                <div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <span className="font-mono text-cyan-400">{selectedEvent.eventId}</span>
                    <span aria-hidden="true">·</span>
                    <span>Step {selectedEvent.sequenceIndex + 1}</span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-white">{selectedEvent.label}</h2>
                </div>
                {selectedFlag === 'tampered' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Modified</span>
                  </span>
                ) : selectedFlag === 'broken_link' ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Chain break</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Chain valid</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-slate-500">Agent</div>
                  <div className="mt-0.5 text-slate-200 font-medium">{selectedEvent.agentName}</div>
                </div>
                <div>
                  <div className="text-slate-500">Event Type</div>
                  <div className="mt-0.5 text-slate-200">
                    {formatEventTypeLabel(selectedEvent.eventType)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Timestamp</div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-300">
                    {formatDateTime(selectedEvent.eventTimestamp)}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">Status / Duration</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <ExecutionStatusText status={selectedEvent.status} />
                    <span className="font-mono text-slate-400 tabular-nums">
                      · {formatDuration(selectedEvent.durationMs)}
                    </span>
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-slate-500">Parent Event</div>
                  <div className="mt-0.5 font-mono text-slate-300">
                    {selectedEvent.parentEventId ?? 'Genesis (root event)'}
                  </div>
                </div>
              </div>

              {/* Cryptographic Hashes */}
              <div className="pt-3 border-t border-slate-800/80 space-y-2.5 text-xs">
                <div>
                  <div className="flex items-center justify-between text-slate-400 mb-1">
                    <span>Current Event Hash (SHA-256)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('curr', selectedEvent.eventHash)}
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                    >
                      {copiedHash === 'curr' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedHash === 'curr' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-emerald-300/90 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
                    {selectedEvent.eventHash}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-slate-400 mb-1">
                    <span>Previous Event Hash</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('prev', selectedEvent.prevHash)}
                      className="inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                    >
                      {copiedHash === 'prev' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedHash === 'prev' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2">
                    {selectedEvent.prevHash}
                  </div>
                </div>
              </div>

              {/* Input & Output Payloads */}
              <div className="pt-3 border-t border-slate-800/80 space-y-3 text-xs">
                <div>
                  <div className="text-slate-400 mb-1">Input Information</div>
                  <pre className="font-mono text-[11px] text-slate-200 bg-[#0B0F17] border border-slate-800 rounded-lg p-3 overflow-x-auto max-h-36">
                    {JSON.stringify(selectedEvent.inputPayload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-slate-400 mb-1">Output Information</div>
                  <pre
                    className={`font-mono text-[11px] bg-[#0B0F17] border rounded-lg p-3 overflow-x-auto max-h-44 ${
                      selectedFlag === 'tampered'
                        ? 'border-rose-500/50 text-rose-200'
                        : 'border-slate-800 text-slate-200'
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

      {/* Interactive Execution Timeline */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5">
        <h2 className="text-sm font-semibold text-white mb-3">Interactive Execution Timeline</h2>
        <div className="flex items-stretch gap-2 overflow-x-auto pb-2">
          {nodes.map((node) => {
            const ev = node.data.event;
            const isSelected = selectedEvent?.eventId === ev.eventId;
            const isTampered = node.data.integrityFlag === 'tampered';
            return (
              <button
                key={ev.eventId}
                type="button"
                onClick={() => {
                  setSelectedEvent(ev);
                  setSelectedFlag(node.data.integrityFlag);
                }}
                className={`min-w-[165px] rounded-lg border px-3 py-2.5 text-left transition-colors shrink-0 ${
                  isTampered
                    ? 'bg-rose-500/10 border-rose-500/60'
                    : isSelected
                      ? 'bg-[#172133] border-cyan-400'
                      : 'bg-[#0B0F17] border-slate-800 hover:border-slate-600'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
                  <span>Step {ev.sequenceIndex + 1}</span>
                  <span>{formatDuration(ev.durationMs)}</span>
                </div>
                <div className="mt-1 text-xs font-medium text-white truncate">{ev.label}</div>
                <div className="mt-0.5 text-[10px] font-mono text-slate-500 truncate">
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
