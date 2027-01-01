import { useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import {
  ArrowRight,
  Bot,
  ChevronLeft,
  ChevronRight,
  FileOutput,
  History,
  Info,
  Loader2,
  Pause,
  Play,
  RotateCcw,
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
  IntegrityCheckDTO,
} from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import {
  formatDateTime,
  formatDuration,
  formatEventTypeLabel,
} from '../lib/format.ts';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { useChartTheme } from '../lib/theme.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

interface TimeMachineViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onOpenIntegrity: (executionId: string) => void;
  refreshToken: number;
}

interface ReplayNodeData extends Record<string, unknown> {
  event: ExecutionEventDTO;
  nodeKind: GraphNodeDTO['data']['nodeKind'];
  integrityFlag: GraphNodeDTO['data']['integrityFlag'];
  replayState: 'past' | 'current' | 'future';
}

function ReplayNode({ data }: NodeProps<Node<ReplayNodeData>>) {
  const { event, nodeKind, integrityFlag, replayState } = data;
  const isCurrent = replayState === 'current';
  const isFuture = replayState === 'future';
  const isTampered = integrityFlag === 'tampered';
  const isBroken = integrityFlag === 'broken_link';

  const iconMap = {
    user: <User className="h-3.5 w-3.5 text-pf-running-text" />,
    agent: <Bot className="h-3.5 w-3.5 text-pf-accent-text" />,
    tool: <Wrench className="h-3.5 w-3.5 text-pf-verified-text" />,
    verification: <ShieldCheck className="h-3.5 w-3.5 text-pf-verified-text" />,
    output: <FileOutput className="h-3.5 w-3.5 text-pf-accent-text" />,
    error: <XCircle className="h-3.5 w-3.5 text-pf-failed-text" />,
  };

  let style = 'bg-pf-card border-pf-border';
  if (isFuture) style = 'bg-pf-surface border-dashed border-pf-border opacity-50';
  else if (isCurrent) style = 'bg-pf-surface border-pf-accent ring-1 ring-pf-accent/50';
  else if (isTampered) style = 'bg-pf-failed-bg border-pf-failed';
  else if (isBroken) style = 'bg-pf-warning-bg border-pf-warning';

  return (
    <div className={`w-[252px] rounded-xl border px-3.5 py-2.5 text-left transition-colors ${style}`}>
      <Handle
        type="target"
        position={Position.Top}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="h-7 w-7 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center shrink-0">
            {isTampered ? <ShieldAlert className="h-3.5 w-3.5 text-pf-failed-text" /> : iconMap[nodeKind]}
          </div>
          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-pf-text truncate">{event.label}</div>
            <div className="text-[10px] text-pf-secondary truncate">{event.agentName}</div>
          </div>
        </div>
        <span className="text-[10px] font-mono text-pf-muted shrink-0 tabular-nums">
          #{event.sequenceIndex + 1}
        </span>
      </div>
      <div className="mt-2 pt-1.5 border-t border-pf-border flex items-center justify-between text-[10px] font-mono">
        <span className="text-pf-muted">{formatDuration(event.durationMs)}</span>
        <span
          className={
            isFuture
              ? 'text-pf-muted'
              : isTampered
                ? 'text-pf-failed-text font-semibold'
                : event.status === 'failed'
                  ? 'text-pf-failed-text font-semibold'
                  : isCurrent
                    ? 'text-pf-accent-text font-semibold'
                    : 'text-pf-verified-text'
          }
        >
          {isFuture
            ? 'Pending'
            : isTampered
              ? 'Tampered'
              : event.status === 'failed'
                ? 'Failed'
                : isCurrent
                  ? 'Active'
                  : 'Replayed'}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Bottom}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
    </div>
  );
}

const nodeTypes = { replayNode: ReplayNode };
const SPEEDS = [0.5, 1, 2, 4] as const;

export function TimeMachineView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onOpenIntegrity,
  refreshToken,
}: TimeMachineViewProps) {
  const chartTheme = useChartTheme();
  const activeExec = useMemo(
    () => executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
    [executions, selectedExecutionId],
  );

  const [graphNodes, setGraphNodes] = useState<GraphNodeDTO[]>([]);
  const [graphEdges, setGraphEdges] = useState<GraphEdgeDTO[]>([]);
  const [events, setEvents] = useState<ExecutionEventDTO[]>([]);
  const [verification, setVerification] = useState<IntegrityCheckDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [detailTab, setDetailTab] = useState<'io' | 'tools' | 'state' | 'crypto'>('io');

  useEffect(() => {
    if (!activeExec) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      setPlaying(false);
      try {
        const [evRes, grRes, verRes] = await Promise.all([
          apiFetch(`/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/events`),
          apiFetch(`/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/graph`),
          apiFetch(`/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/verify`, {
            method: 'POST',
          }),
        ]);
        const evData = await parseJsonResponse<{ events?: ExecutionEventDTO[] }>(
          evRes,
          'Failed to load execution history',
        );
        const grData = grRes.ok
          ? await parseJsonResponse<{ nodes?: GraphNodeDTO[]; edges?: GraphEdgeDTO[] }>(
              grRes,
              'Failed to load execution graph',
            )
          : { nodes: [], edges: [] };
        const verData = verRes.ok
          ? await parseJsonResponse<{ report?: IntegrityCheckDTO }>(
              verRes,
              'Failed to verify execution integrity',
            )
          : null;
        if (cancelled) return;
        setEvents(evData.events ?? []);
        setGraphNodes(grData.nodes ?? []);
        setGraphEdges(grData.edges ?? []);
        setVerification(verData?.report ?? null);
        setCursor(0);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load execution playback data.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeExec?.executionId, refreshToken]);

  useEffect(() => {
    if (!playing || events.length === 0) return;
    if (cursor >= events.length - 1) {
      setPlaying(false);
      return;
    }
    const intervalMs = Math.round(1400 / speed);
    const timer = setTimeout(() => {
      setCursor((c) => Math.min(c + 1, events.length - 1));
    }, intervalMs);
    return () => clearTimeout(timer);
  }, [playing, cursor, events.length, speed]);

  const currentEvent = events[cursor] ?? null;
  const replayedEvents = useMemo(() => events.slice(0, cursor + 1), [events, cursor]);

  const verifyDetailMap = useMemo(() => {
    const map = new Map<string, IntegrityCheckDTO['details'][number]>();
    for (const d of verification?.details ?? []) {
      map.set(d.eventId, d);
    }
    return map;
  }, [verification]);

  const currentVerifyDetail = currentEvent ? verifyDetailMap.get(currentEvent.eventId) ?? null : null;

  const flowNodes: Node<ReplayNodeData>[] = useMemo(() => {
    return graphNodes.map((n) => {
      const idx = n.data.event.sequenceIndex;
      const replayState: ReplayNodeData['replayState'] =
        idx < cursor ? 'past' : idx === cursor ? 'current' : 'future';
      return {
        id: n.id,
        type: 'replayNode',
        position: n.position,
        data: {
          event: n.data.event,
          nodeKind: n.data.nodeKind,
          integrityFlag: n.data.integrityFlag,
          replayState,
        },
      };
    });
  }, [graphNodes, cursor]);

  const eventSeqById = useMemo(
    () => new Map(events.map((e) => [e.eventId, e.sequenceIndex])),
    [events],
  );

  const flowEdges: Edge[] = useMemo(() => {
    return graphEdges.map((e) => {
      const targetSeq = eventSeqById.get(e.target) ?? 9999;
      const reached = targetSeq <= cursor;
      return {
        id: e.id,
        source: e.source,
        target: e.target,
        type: 'smoothstep',
        animated: targetSeq === cursor,
        style: {
          stroke: e.data?.isBrokenLink
            ? chartTheme.failed
            : reached
              ? chartTheme.primary
              : chartTheme.grid,
          strokeWidth: targetSeq === cursor ? 2.4 : reached ? 1.8 : 1.2,
          strokeDasharray: !reached || e.data?.isBrokenLink ? '5 4' : undefined,
        },
      };
    });
  }, [graphEdges, eventSeqById, cursor, chartTheme]);

  const agentStates = useMemo(() => {
    const map = new Map<string, { lastLabel: string; status: string; steps: number; totalMs: number }>();
    for (const ev of replayedEvents) {
      const prev = map.get(ev.agentName) ?? { lastLabel: '', status: 'success', steps: 0, totalMs: 0 };
      map.set(ev.agentName, {
        lastLabel: ev.label,
        status: ev.status,
        steps: prev.steps + 1,
        totalMs: prev.totalMs + ev.durationMs,
      });
    }
    return Array.from(map.entries());
  }, [replayedEvents]);

  const toolCallsSoFar = useMemo(
    () => replayedEvents.filter((e) => e.eventType === 'tool_call' || e.eventType === 'tool_result'),
    [replayedEvents],
  );

  const handoffsSoFar = useMemo(
    () => replayedEvents.filter((e) => e.eventType === 'agent_handoff'),
    [replayedEvents],
  );

  const failureIndices = useMemo(() => {
    const out: number[] = [];
    events.forEach((ev, idx) => {
      const vd = verifyDetailMap.get(ev.eventId);
      if (ev.status === 'failed' || ev.eventType === 'error' || (vd && Boolean(vd.issue))) {
        out.push(idx);
      }
    });
    return out;
  }, [events, verifyDetailMap]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            Execution Time Machine
          </h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Deterministic step-by-step playback synchronized with the provenance DAG and hashes
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select execution to replay"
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
              <span>Full Integrity View</span>
            </button>
          )}
        </div>
      </div>

      {/* Historical Replay Notice */}
      <div className="pf-card bg-pf-nav-active border-pf-accent/25 px-4 py-2.5 flex items-start gap-2.5 text-xs text-pf-secondary">
        <Info className="h-4 w-4 text-pf-accent-text shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong className="text-pf-text font-medium">Historical Playback Only:</strong> Time Machine reconstructs stored events locally. Playing or scrubbing never re-executes agents or repeats external tool calls.
        </p>
      </div>

      {error && <ErrorState message={error} />}

      {/* Debugger Playback Controls */}
      <div className="pf-card p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={events.length === 0 || cursor === 0}
              onClick={() => {
                setPlaying(false);
                setCursor(0);
              }}
              aria-label="Reset to step 1"
              className="pf-btn-secondary p-2 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={events.length === 0 || cursor === 0}
              onClick={() => {
                setPlaying(false);
                setCursor((c) => Math.max(0, c - 1));
              }}
              aria-label="Previous step"
              className="pf-btn-secondary p-2 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={events.length === 0}
              onClick={() => {
                if (cursor >= events.length - 1) setCursor(0);
                setPlaying((p) => !p);
              }}
              className="pf-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50"
            >
              {playing ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {playing ? 'Pause' : cursor >= events.length - 1 && events.length > 0 ? 'Replay' : 'Play'}
              </span>
            </button>
            <button
              type="button"
              disabled={events.length === 0 || cursor >= events.length - 1}
              onClick={() => {
                setPlaying(false);
                setCursor((c) => Math.min(events.length - 1, c + 1));
              }}
              aria-label="Next step"
              className="pf-btn-secondary p-2 disabled:opacity-40"
            >
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div className="font-mono text-pf-secondary tabular-nums">
              Event <strong className="text-pf-text">{events.length ? cursor + 1 : 0}</strong> /{' '}
              {events.length}
            </div>
            <div className="flex items-center gap-0.5 rounded-lg bg-pf-bg border border-pf-border p-0.5">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSpeed(s)}
                  className={`px-2 py-1 rounded-md font-mono text-[11px] transition-colors ${
                    speed === s
                      ? 'bg-pf-surface text-pf-accent-text font-medium border border-pf-border-hover'
                      : 'text-pf-muted border border-transparent hover:text-pf-text'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Scrubber & Step Markers */}
        {events.length > 0 && (
          <div className="space-y-2.5">
            <input
              type="range"
              min={0}
              max={Math.max(0, events.length - 1)}
              value={cursor}
              aria-label="Execution timeline scrubber"
              onChange={(e) => {
                setPlaying(false);
                setCursor(Number(e.target.value));
              }}
              className="w-full accent-pf-accent cursor-pointer"
            />
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {events.map((ev, idx) => {
                const isFail = failureIndices.includes(idx);
                const isCurr = idx === cursor;
                return (
                  <button
                    key={ev.eventId}
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setCursor(idx);
                    }}
                    className={`shrink-0 px-2.5 py-1 rounded-md border text-[10px] font-mono tabular-nums transition-colors ${
                      isCurr
                        ? 'bg-pf-accent border-pf-accent text-white font-semibold'
                        : isFail
                          ? 'bg-pf-failed-bg border-pf-failed/50 text-pf-failed-text font-semibold'
                          : idx < cursor
                            ? 'bg-pf-surface border-pf-border-hover text-pf-text'
                            : 'bg-pf-surface border-pf-border text-pf-muted'
                    }`}
                  >
                    #{idx + 1}
                    {isFail ? ' !' : ''}
                  </button>
                );
              })}
            </div>
            {failureIndices.length > 0 && (
              <div className="text-[11px] text-pf-failed-text flex items-center gap-1.5 font-medium">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Failure or integrity inconsistency at step(s):{' '}
                  {failureIndices.map((i) => `#${i + 1}`).join(', ')}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Synced Graph + Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 pf-card overflow-hidden h-[500px] relative bg-pf-bg">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
            </div>
          ) : flowNodes.length === 0 ? (
            <div className="h-full flex items-center justify-center">
              <EmptyState
                icon={History}
                title="No recorded events"
                description="Select an execution with trace events to begin historical replay."
              />
            </div>
          ) : (
            <ReactFlow
              nodes={flowNodes}
              edges={flowEdges}
              nodeTypes={nodeTypes}
              fitView
              onNodeClick={(_e, node) => {
                setPlaying(false);
                setCursor(node.data.event.sequenceIndex);
              }}
            >
              <Background color={chartTheme.canvasDot} gap={20} size={1.2} />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>

        <div className="xl:col-span-5 pf-card p-5 flex flex-col gap-4 max-h-[500px] overflow-y-auto">
          {currentEvent ? (
            <>
              <div className="flex items-start justify-between gap-2 border-b border-pf-border pb-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-[11px] font-mono text-pf-accent-text">
                    <History className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      Step #{currentEvent.sequenceIndex + 1} · {currentEvent.eventId}
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-pf-text break-words">
                    {currentEvent.label}
                  </h2>
                  <div className="mt-0.5 text-xs text-pf-muted">
                    {currentEvent.agentName} · {formatEventTypeLabel(currentEvent.eventType)} ·{' '}
                    {formatDateTime(currentEvent.eventTimestamp)}
                  </div>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-medium whitespace-nowrap inline-flex items-center gap-1 ${
                    currentVerifyDetail?.issue
                      ? 'text-pf-failed-text'
                      : currentVerifyDetail?.digestValid && currentVerifyDetail?.prevLinkValid
                        ? 'text-pf-verified-text'
                        : 'text-pf-secondary'
                  }`}
                >
                  {currentVerifyDetail?.issue ? (
                    <>
                      <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                      Violation
                    </>
                  ) : currentVerifyDetail?.digestValid ? (
                    <>
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Verified
                    </>
                  ) : (
                    'Unverified'
                  )}
                </span>
              </div>

              <div className="flex items-center gap-1 border-b border-pf-border pb-2 text-xs overflow-x-auto">
                {[
                  { id: 'io' as const, label: 'I/O' },
                  { id: 'tools' as const, label: `Tools (${toolCallsSoFar.length})` },
                  { id: 'state' as const, label: `State (${agentStates.length})` },
                  { id: 'crypto' as const, label: 'Verification' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setDetailTab(tab.id)}
                    className={`px-2.5 py-1.5 rounded-md font-medium whitespace-nowrap transition-colors ${
                      detailTab === tab.id
                        ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                        : 'text-pf-muted border border-transparent hover:text-pf-text'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {detailTab === 'io' && (
                <div className="space-y-3 text-xs">
                  <div>
                    <div className="font-medium text-pf-secondary mb-1">Recorded Input</div>
                    <pre className="rounded-lg bg-pf-code-bg border border-pf-border text-pf-text p-3 font-mono text-[11px] overflow-x-auto max-h-36">
                      {JSON.stringify(currentEvent.inputPayload, null, 2)}
                    </pre>
                  </div>
                  <div>
                    <div className="font-medium text-pf-secondary mb-1">Recorded Output</div>
                    <pre className="rounded-lg bg-pf-code-bg border border-pf-border text-pf-text p-3 font-mono text-[11px] overflow-x-auto max-h-40">
                      {JSON.stringify(currentEvent.outputPayload, null, 2)}
                    </pre>
                  </div>
                </div>
              )}

              {detailTab === 'tools' && (
                <div className="space-y-2 text-xs">
                  {toolCallsSoFar.length === 0 ? (
                    <p className="text-pf-muted py-4 text-center">
                      No tool calls recorded up to this step.
                    </p>
                  ) : (
                    toolCallsSoFar.map((tc) => (
                      <div
                        key={tc.eventId}
                        className="rounded-lg bg-pf-bg border border-pf-border p-3"
                      >
                        <div className="flex items-center justify-between font-medium text-pf-text">
                          <span>{tc.label}</span>
                          <span className="font-mono text-[10px] text-pf-muted">
                            {formatDuration(tc.durationMs)}
                          </span>
                        </div>
                        <div className="text-[11px] text-pf-muted mt-0.5">
                          {tc.agentName} · status: {tc.status}
                        </div>
                      </div>
                    ))
                  )}
                  {handoffsSoFar.length > 0 && (
                    <div className="pt-2 border-t border-pf-border space-y-1.5">
                      <div className="font-medium text-pf-secondary">Agent Handoffs Observed</div>
                      {handoffsSoFar.map((hf) => (
                        <div
                          key={hf.eventId}
                          className="flex items-center gap-1.5 text-[11px] text-pf-accent-text"
                        >
                          <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{hf.label}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {detailTab === 'state' && (
                <div className="space-y-2 text-xs">
                  {agentStates.map(([name, st]) => (
                    <div key={name} className="rounded-lg bg-pf-bg border border-pf-border p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-pf-text">{name}</span>
                        <span className="text-[10px] font-mono text-pf-muted tabular-nums">
                          {st.steps} step(s) · {formatDuration(st.totalMs)}
                        </span>
                      </div>
                      <div className="text-[11px] text-pf-muted mt-0.5 truncate">
                        Last: {st.lastLabel} ({st.status})
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {detailTab === 'crypto' && (
                <div className="space-y-3 text-xs">
                  <HashDisplay
                    label="Event Hash (SHA-256)"
                    value={currentEvent.eventHash}
                    tone={currentVerifyDetail?.issue ? 'failed' : 'accent'}
                  />
                  <HashDisplay
                    label="Previous Event Hash"
                    value={currentEvent.prevHash}
                    truncate
                    startChars={14}
                    endChars={10}
                  />
                  <div className="text-[11px] font-mono text-pf-muted">
                    Hash Version: {currentEvent.hashVersion ?? 'pf-ev-v2'}
                  </div>
                  {currentVerifyDetail && (
                    <div
                      className={`rounded-lg border p-3 text-[11px] ${
                        currentVerifyDetail.issue
                          ? 'bg-pf-failed-bg border-pf-failed/35 text-pf-failed-text'
                          : 'bg-pf-verified-bg border-pf-verified/30 text-pf-verified-text'
                      }`}
                    >
                      <div className="font-medium">
                        Digest: {currentVerifyDetail.digestValid ? 'Valid' : 'MISMATCH'} · Link:{' '}
                        {currentVerifyDetail.prevLinkValid ? 'Valid' : 'BROKEN'} · Parent:{' '}
                        {currentVerifyDetail.parentValid ? 'Valid' : 'INVALID'}
                      </div>
                      {currentVerifyDetail.issue && (
                        <p className="mt-1">{currentVerifyDetail.issue}</p>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <div className="h-full flex items-center justify-center text-xs text-pf-muted">
              Select an execution to begin historical playback.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
