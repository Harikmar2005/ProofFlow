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
import { AlertTriangle, Bot, Loader2, ShieldCheck } from 'lucide-react';
import type { AgentDependencyEdgeDTO, AgentStatsDTO } from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { formatDuration, formatRelativeTime } from '../lib/format.ts';
import { ErrorState } from '../components/ui/StatePanels.tsx';
import { useChartTheme } from '../lib/theme.tsx';

interface AgentNodeData extends Record<string, unknown> {
  agent: AgentStatsDTO;
}

function AgentGraphNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const { agent } = data;
  return (
    <div
      className={`w-[224px] rounded-xl bg-pf-card border px-4 py-3 shadow-lg  ${
        agent.isRegistered ? 'border-pf-border' : 'border-pf-warning/60'
      }`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
      <div className="flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center shrink-0">
          {agent.isRegistered ? (
            <Bot className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-pf-warning-text" aria-hidden="true" />
          )}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-pf-text truncate">{agent.name}</div>
          <div className="text-[11px] text-pf-secondary capitalize truncate">
            {agent.isRegistered ? agent.agentType : 'Unregistered'}
          </div>
        </div>
      </div>
      <div className="mt-2.5 pt-2 border-t border-pf-border flex items-center justify-between text-[10px] font-mono text-pf-muted tabular-nums">
        <span>{agent.executionCount} runs</span>
        <span className={agent.successRate < 90 ? 'text-pf-warning-text' : 'text-pf-verified-text'}>
          {agent.successRate.toFixed(1)}% ok
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        className="!bg-pf-accent !border-pf-card !w-2 !h-2"
      />
    </div>
  );
}

const nodeTypes = { agentNode: AgentGraphNode };

export function AgentExplorerView({ refreshToken }: { refreshToken: number }) {
  const chartTheme = useChartTheme();
  const [agentsList, setAgentsList] = useState<AgentStatsDTO[]>([]);
  const [deps, setDeps] = useState<AgentDependencyEdgeDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<AgentStatsDTO | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch('/api/v1/agents');
        const data = await parseJsonResponse<{
          agents?: AgentStatsDTO[];
          dependencies?: AgentDependencyEdgeDTO[];
        }>(res, 'Failed to load agents');
        if (!cancelled) {
          setAgentsList(data.agents ?? []);
          setDeps(data.dependencies ?? []);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Unable to load agents.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const { nodes, edges } = useMemo(() => {
    const activeAgents = agentsList.filter((a) => a.eventCount > 0 || a.isRegistered);
    const cols = 3;
    const builtNodes: Node<AgentNodeData>[] = activeAgents.map((agent, idx) => ({
      id: agent.name,
      type: 'agentNode',
      position: {
        x: (idx % cols) * 290,
        y: Math.floor(idx / cols) * 145,
      },
      data: { agent },
    }));

    const nameSet = new Set(activeAgents.map((a) => a.name));
    const builtEdges: Edge[] = deps
      .filter((d) => nameSet.has(d.source) && nameSet.has(d.target))
      .map((d) => ({
        id: `dep-${d.source}-${d.target}`,
        source: d.source,
        target: d.target,
        label: `${d.count} handoff${d.count === 1 ? '' : 's'}`,
        labelStyle: { fill: chartTheme.edgeLabelText, fontSize: 10, fontFamily: 'JetBrains Mono' },
        labelBgStyle: { fill: chartTheme.edgeLabelBg, fillOpacity: 0.96, stroke: chartTheme.grid },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 4,
        type: 'smoothstep',
        animated: true,
        style: { stroke: chartTheme.primary, strokeWidth: Math.min(3, 1.3 + d.count * 0.2) },
      }));

    return { nodes: builtNodes, edges: builtEdges };
  }, [agentsList, deps, chartTheme]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Agents</h1>
        <p className="mt-1 text-sm text-pf-secondary">
          Monitor registered autonomous agents, success rates, latency, and handoff dependencies
        </p>
      </div>

      {error && <ErrorState message={error} />}

      {/* Dependency Graph */}
      <div className="pf-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-pf-border flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">
              Agent Communication &amp; Dependency Graph
            </h2>
            <p className="text-xs text-pf-secondary">
              Observed handoff links derived from parent-child execution events
            </p>
          </div>
          <span className="text-xs font-mono text-pf-muted tabular-nums">
            {agentsList.length} agents · {edges.length} links
          </span>
        </div>
        <div className="h-[340px] bg-pf-bg">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
            </div>
          ) : (
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              fitView
              fitViewOptions={{ padding: 0.25 }}
              onNodeClick={(_e, n) => setSelectedAgent(n.data.agent)}
            >
              <Background color={chartTheme.canvasDot} gap={24} size={1.2} />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>
      </div>

      {/* Selected Agent Banner */}
      {selectedAgent && (
        <div className="pf-card border-pf-accent/40 bg-pf-nav-active px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono font-medium text-pf-accent-text">{selectedAgent.agentId}</span>
              <span aria-hidden="true" className="text-pf-border-hover">·</span>
              <span className="text-pf-text font-semibold">{selectedAgent.name}</span>
              <span aria-hidden="true" className="text-pf-border-hover">·</span>
              <span className="capitalize text-pf-secondary">{selectedAgent.agentType}</span>
            </div>
            <p className="mt-1 text-pf-secondary">{selectedAgent.description}</p>
          </div>
          <div className="text-pf-secondary shrink-0">
            Tools:{' '}
            <span className="text-pf-text font-medium">
              {selectedAgent.toolsUsed.join(', ') || 'None'}
            </span>
          </div>
        </div>
      )}

      {/* Agent Monitoring Table */}
      <div className="pf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-5 font-medium">Agent ID</th>
                <th className="py-2.5 px-3 font-medium">Name</th>
                <th className="py-2.5 px-3 font-medium">Registry</th>
                <th className="py-2.5 px-3 font-medium text-right">Executions</th>
                <th className="py-2.5 px-3 font-medium text-right">Success</th>
                <th className="py-2.5 px-3 font-medium text-right">Failure</th>
                <th className="py-2.5 px-3 font-medium text-right">Avg Duration</th>
                <th className="py-2.5 px-5 font-medium text-right">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {agentsList.map((agent) => (
                <tr
                  key={agent.agentId}
                  onClick={() => setSelectedAgent(agent)}
                  className="hover:bg-pf-surface transition-colors cursor-pointer"
                >
                  <td className="py-3 px-5 font-mono font-medium text-pf-accent-text whitespace-nowrap">
                    {agent.agentId}
                  </td>
                  <td className="py-3 px-3 font-medium text-pf-text whitespace-nowrap">
                    {agent.name}
                  </td>
                  <td className="py-3 px-3">
                    {agent.isRegistered ? (
                      <span className="inline-flex items-center gap-1.5 text-pf-verified-text">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="capitalize text-pf-secondary">{agent.agentType}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-pf-warning-text">
                        <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Unregistered</span>
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-text">
                    {agent.executionCount}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-verified-text">
                    {agent.successRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-failed-text">
                    {agent.failureRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-pf-secondary">
                    {formatDuration(agent.avgDurationMs)}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-pf-muted whitespace-nowrap">
                    {agent.lastActivityAt ? formatRelativeTime(agent.lastActivityAt) : 'Idle'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
