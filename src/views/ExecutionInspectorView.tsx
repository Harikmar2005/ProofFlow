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
    user: <User className="h-4 w-4 text-sky-600" />,
    agent: <Bot className="h-4 w-4 text-[#6366F1]" />,
    tool: <Wrench className="h-4 w-4 text-[#0D9488]" />,
    verification: <ShieldCheck className="h-4 w-4 text-[#16A34A]" />,
    output: <FileOutput className="h-4 w-4 text-[#0D9488]" />,
    error: <XCircle className="h-4 w-4 text-[#EF4444]" />,
  };

  let borderClass = 'border-[#E5EAF1]';
  if (isTampered) borderClass = 'border-[#EF4444] ring-2 ring-red-100';
  else if (isBroken) borderClass = 'border-[#F59E0B] ring-2 ring-amber-100';
  else if (selected) borderClass = 'border-[#0D9488] ring-2 ring-teal-100';

  return (
    <div
      className={`w-[280px] rounded-xl bg-white border ${borderClass} px-4 py-3 text-left transition-all shadow-sm`}
    >
      <Handle type="target" position={Position.Top} className="!bg-[#94A3B8] !border-white !w-2 !h-2" />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] flex items-center justify-center shrink-0">
            {isTampered ? <ShieldAlert className="h-4 w-4 text-[#EF4444]" /> : iconMap[nodeKind]}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-semibold text-[#172033] truncate">{event.label}</div>
            <div className="text-[11px] text-[#64748B] truncate">
              {formatEventTypeLabel(event.eventType)} · {formatDuration(event.durationMs)}
            </div>
          </div>
        </div>
        <span className="text-[10px] font-mono text-[#94A3B8] shrink-0 tabular-nums">
          #{event.sequenceIndex + 1}
        </span>
      </div>

      <div className="mt-2.5 pt-2 border-t border-[#E5EAF1] flex items-center justify-between gap-2 text-[10px] font-mono">
        <span className="text-[#64748B] truncate">{formatShortHash(event.eventHash, 8, 6)}</span>
        {isTampered ? (
          <span className="text-[#DC2626] font-semibold whitespace-nowrap">Modified</span>
        ) : isBroken ? (
          <span className="text-[#B45309] font-semibold whitespace-nowrap">Chain break</span>
        ) : event.status === 'failed' ? (
          <span className="text-[#DC2626] font-semibold whitespace-nowrap">Failed</span>
        ) : event.eventType === 'agent_handoff' ? (
          <span className="text-[#4338CA] font-medium whitespace-nowrap">Handoff</span>
        ) : (
          <span className="text-[#15803D] font-medium whitespace-nowrap">Hashed</span>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} className="!bg-[#94A3B8] !border-white !w-2 !h-2" />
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
              stroke: e.data?.isBrokenLink ? '#EF4444' : '#0D9488',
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
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Execution Inspector</h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Interactive provenance graph — click any node to inspect inputs, outputs, parent link, and SHA-256 hash
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select execution to inspect"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="rounded-xl bg-white border border-[#E5EAF1] px-3 py-2 text-xs font-mono text-[#172033] focus:border-[#0D9488] focus:outline-none max-w-xs shadow-2xs"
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
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] rounded-xl hover:bg-slate-50 transition-colors whitespace-nowrap shadow-2xs"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#0D9488]" />
              <span>Verify Chain</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDemoModal}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] transition-colors whitespace-nowrap shadow-xs"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Run Demo Trace</span>
          </button>
        </div>
      </div>

      {/* Execution Metadata Strip */}
      {activeExec && (
        <div className="pf-card px-5 py-4 grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-4 text-xs">
          <div>
            <div className="text-[#64748B]">Execution ID</div>
            <div className="mt-1 font-mono font-medium text-[#0D9488]">{activeExec.executionId}</div>
          </div>
          <div>
            <div className="text-[#64748B]">Workflow</div>
            <div className="mt-1 font-semibold text-[#172033] truncate">{activeExec.workflowName}</div>
          </div>
          <div>
            <div className="text-[#64748B]">Status / Integrity</div>
            <div className="mt-1 flex items-center gap-2.5 flex-wrap">
              <ExecutionStatusText status={activeExec.status} />
              <IntegrityStatusText status={activeExec.integrityStatus} />
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Start · End</div>
            <div className="mt-1 font-mono tabular-nums text-[#475569] truncate">
              {formatDateTime(activeExec.startedAt)}
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Duration / Events</div>
            <div className="mt-1 font-mono tabular-nums text-[#172033]">
              {formatDuration(activeExec.durationMs)} · {activeExec.totalEvents} events
            </div>
          </div>
          <div>
            <div className="text-[#64748B]">Agents / Tools</div>
            <div className="mt-1 font-mono tabular-nums text-[#172033]">
              {activeExec.agentCount} agents · {activeExec.toolCount} tool calls
            </div>
            <div className="mt-1 flex items-center gap-2 text-[11px] font-mono text-[#64748B]">
              <span>
                {activeExec.isDemo ? 'Mock / Demo' : 'Live Run'}
              </span>
              {activeExec.finalizedAt && (
                <span className="text-[#0F766E] font-medium">· Signed</span>
              )}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Main Split: React Flow Graph + Node Details Panel */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 pf-card overflow-hidden h-[580px] relative bg-[#F8FAFC]">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-[#0D9488]" />
            </div>
          ) : nodes.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center">
              <p className="text-sm text-[#64748B]">No execution events available to trace.</p>
              <button
                type="button"
                onClick={onOpenDemoModal}
                className="mt-4 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E]"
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
              <Background color="#CBD5E1" gap={22} size={1.2} />
              <Controls showInteractive={false} />
              <MiniMap
                nodeColor={(node) => {
                  const d = node.data as FlowNodeData;
                  if (d.integrityFlag === 'tampered') return '#EF4444';
                  if (d.integrityFlag === 'broken_link') return '#F59E0B';
                  return '#0D9488';
                }}
                maskColor="rgba(245,247,251,0.72)"
              />
            </ReactFlow>
          )}
        </div>

        {/* Event Inspector Side Panel */}
        <div className="xl:col-span-5 pf-card p-5 h-[580px] overflow-y-auto flex flex-col">
          {!selectedEvent ? (
            <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
              Select a node in the provenance graph to inspect its cryptographic record.
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E5EAF1]">
                <div>
                  <div className="flex items-center gap-2 text-xs text-[#64748B]">
                    <span className="font-mono font-medium text-[#0D9488]">{selectedEvent.eventId}</span>
                    <span aria-hidden="true">·</span>
                    <span>Step {selectedEvent.sequenceIndex + 1}</span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-[#172033]">{selectedEvent.label}</h2>
                </div>
                {selectedFlag === 'tampered' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-xs font-medium text-[#DC2626] shrink-0">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Modified</span>
                  </span>
                ) : selectedFlag === 'broken_link' ? (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-xs font-medium text-[#B45309] shrink-0">
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Chain break</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-md bg-green-50 border border-green-200 px-2 py-0.5 text-xs font-medium text-[#15803D] shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Chain valid</span>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="text-[#94A3B8]">Agent</div>
                  <div className="mt-0.5 text-[#172033] font-semibold">{selectedEvent.agentName}</div>
                </div>
                <div>
                  <div className="text-[#94A3B8]">Event Type</div>
                  <div className="mt-0.5 text-[#172033]">
                    {formatEventTypeLabel(selectedEvent.eventType)}
                  </div>
                </div>
                <div>
                  <div className="text-[#94A3B8]">Timestamp</div>
                  <div className="mt-0.5 font-mono text-[11px] text-[#475569]">
                    {formatDateTime(selectedEvent.eventTimestamp)}
                  </div>
                </div>
                <div>
                  <div className="text-[#94A3B8]">Status / Duration</div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <ExecutionStatusText status={selectedEvent.status} />
                    <span className="font-mono text-[#64748B] tabular-nums">
                      · {formatDuration(selectedEvent.durationMs)}
                    </span>
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-[#94A3B8]">Parent Event</div>
                  <div className="mt-0.5 font-mono text-[#475569]">
                    {selectedEvent.parentEventId ?? 'Genesis (root event)'}
                  </div>
                </div>
              </div>

              {/* Cryptographic Hashes */}
              <div className="pt-3 border-t border-[#E5EAF1] space-y-2.5 text-xs">
                <div>
                  <div className="flex items-center justify-between text-[#64748B] mb-1">
                    <span>Current Event Hash (SHA-256)</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('curr', selectedEvent.eventHash)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0D9488] hover:text-[#0F766E]"
                    >
                      {copiedHash === 'curr' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedHash === 'curr' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-[#0F766E] bg-teal-50/70 border border-teal-200/80 rounded-lg px-3 py-2">
                    {selectedEvent.eventHash}
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-[#64748B] mb-1">
                    <span>Previous Event Hash</span>
                    <button
                      type="button"
                      onClick={() => handleCopy('prev', selectedEvent.prevHash)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0D9488] hover:text-[#0F766E]"
                    >
                      {copiedHash === 'prev' ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                      <span>{copiedHash === 'prev' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                  <div className="font-mono text-[11px] break-all text-[#475569] bg-[#F8FAFC] border border-[#E5EAF1] rounded-lg px-3 py-2">
                    {selectedEvent.prevHash}
                  </div>
                </div>
              </div>

              {/* Input & Output Payloads */}
              <div className="pt-3 border-t border-[#E5EAF1] space-y-3 text-xs">
                <div>
                  <div className="text-[#64748B] mb-1">Input Information</div>
                  <pre className="font-mono text-[11px] text-[#172033] bg-[#F8FAFC] border border-[#E5EAF1] rounded-lg p-3 overflow-x-auto max-h-36">
                    {JSON.stringify(selectedEvent.inputPayload, null, 2)}
                  </pre>
                </div>
                <div>
                  <div className="text-[#64748B] mb-1">Output Information</div>
                  <pre
                    className={`font-mono text-[11px] border rounded-lg p-3 overflow-x-auto max-h-44 ${
                      selectedFlag === 'tampered'
                        ? 'bg-red-50/70 border-red-200 text-[#991B1B]'
                        : 'bg-[#F8FAFC] border-[#E5EAF1] text-[#172033]'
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
      <div className="pf-card p-5">
        <h2 className="text-sm font-semibold text-[#172033] mb-3">Interactive Execution Timeline</h2>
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
                className={`min-w-[170px] rounded-xl border px-3 py-2.5 text-left transition-colors shrink-0 ${
                  isTampered || isFailed
                    ? 'bg-red-50 border-red-300'
                    : isSelected
                      ? 'bg-teal-50 border-[#0D9488]'
                      : isHandoff
                        ? 'bg-indigo-50/60 border-indigo-200 hover:border-indigo-300'
                        : 'bg-[#F8FAFC] border-[#E5EAF1] hover:border-[#CBD5E1] hover:bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-[#64748B]">
                  <span>Step {ev.sequenceIndex + 1}</span>
                  <span>{formatDuration(ev.durationMs)}</span>
                </div>
                <div className="mt-1 text-xs font-semibold text-[#172033] truncate">{ev.label}</div>
                <div className="mt-0.5 text-[10px] font-mono text-[#94A3B8] truncate">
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
