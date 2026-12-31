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
import { formatDuration, formatRelativeTime } from '../lib/format.ts';

interface AgentNodeData extends Record<string, unknown> {
  agent: AgentStatsDTO;
}

function AgentGraphNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const { agent } = data;
  return (
    <div
      className={`w-[220px] rounded-xl bg-white border shadow-sm px-4 py-3 ${
        agent.isRegistered ? 'border-[#E5EAF1]' : 'border-amber-400'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-[#94A3B8] !border-white !w-2 !h-2" />
      <div className="flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] flex items-center justify-center shrink-0">
          {agent.isRegistered ? (
            <Bot className="h-4 w-4 text-[#6366F1]" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-[#F59E0B]" />
          )}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-[#172033] truncate">{agent.name}</div>
          <div className="text-[11px] text-[#64748B] capitalize truncate">
            {agent.isRegistered ? agent.agentType : 'Unregistered'}
          </div>
        </div>
      </div>
      <div className="mt-2.5 pt-2 border-t border-[#E5EAF1] flex items-center justify-between text-[10px] font-mono text-[#64748B] tabular-nums">
        <span>{agent.executionCount} runs</span>
        <span className={agent.successRate < 90 ? 'text-[#B45309] font-medium' : 'text-[#15803D] font-medium'}>
          {agent.successRate.toFixed(1)}% ok
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="!bg-[#94A3B8] !border-white !w-2 !h-2" />
    </div>
  );
}

const nodeTypes = { agentNode: AgentGraphNode };

export function AgentExplorerView({ refreshToken }: { refreshToken: number }) {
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
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load agents.');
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
    load();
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
        labelStyle: { fill: '#172033', fontSize: 10, fontFamily: 'IBM Plex Mono' },
        labelBgStyle: { fill: '#FFFFFF', fillOpacity: 0.95, stroke: '#E5EAF1' },
        labelBgPadding: [6, 3] as [number, number],
        labelBgBorderRadius: 4,
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#6366F1', strokeWidth: Math.min(3, 1.3 + d.count * 0.2) },
      }));

    return { nodes: builtNodes, edges: builtEdges };
  }, [agentsList, deps]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#172033]">Agent Explorer</h1>
        <p className="mt-1 text-sm text-[#64748B]">
          Monitor autonomous AI agents, success rates, execution durations, and inter-agent communication dependencies
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Interactive Agent Dependency Graph */}
      <div className="pf-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EAF1] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">Agent Communication & Dependency Graph</h2>
            <p className="text-xs text-[#64748B]">Observed handoff links derived from parent-child execution events</p>
          </div>
          <span className="text-xs font-mono text-[#64748B] tabular-nums">
            {agentsList.length} agents · {edges.length} links
          </span>
        </div>
        <div className="h-[340px] bg-[#F8FAFC]">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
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
              <Background color="#CBD5E1" gap={24} size={1.2} />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>
      </div>

      {/* Selected Agent Summary */}
      {selectedAgent && (
        <div className="pf-card border-teal-200 bg-teal-50/40 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono font-medium text-[#0D9488]">{selectedAgent.agentId}</span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="text-[#172033] font-semibold">{selectedAgent.name}</span>
              <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
              <span className="capitalize text-[#64748B]">{selectedAgent.agentType}</span>
            </div>
            <p className="mt-1 text-[#475569]">{selectedAgent.description}</p>
          </div>
          <div className="text-[#64748B] shrink-0">
            Tools used: <span className="text-[#172033] font-medium">{selectedAgent.toolsUsed.join(', ') || 'None'}</span>
          </div>
        </div>
      )}

      {/* Agent Monitoring Table */}
      <div className="pf-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-3 px-5 font-medium">Agent ID</th>
                <th className="py-3 px-3 font-medium">Name</th>
                <th className="py-3 px-3 font-medium">Type / Registry</th>
                <th className="py-3 px-3 font-medium text-right">Executions</th>
                <th className="py-3 px-3 font-medium text-right">Success Rate</th>
                <th className="py-3 px-3 font-medium text-right">Failure Rate</th>
                <th className="py-3 px-3 font-medium text-right">Avg Duration</th>
                <th className="py-3 px-5 font-medium text-right">Last Activity</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {agentsList.map((agent) => (
                <tr
                  key={agent.agentId}
                  onClick={() => setSelectedAgent(agent)}
                  className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                >
                  <td className="py-3 px-5 font-mono font-medium text-[#0D9488] whitespace-nowrap">{agent.agentId}</td>
                  <td className="py-3 px-3 font-semibold text-[#172033] whitespace-nowrap">{agent.name}</td>
                  <td className="py-3 px-3">
                    {agent.isRegistered ? (
                      <span className="inline-flex items-center gap-1.5 text-[#15803D]">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span className="capitalize text-[#475569]">{agent.agentType}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Unregistered</span>
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#172033]">
                    {agent.executionCount}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#15803D] font-medium">
                    {agent.successRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#DC2626] font-medium">
                    {agent.failureRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-[#475569]">
                    {formatDuration(agent.avgDurationMs)}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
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
