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
      className={`w-[220px] rounded-xl bg-[#111826] border px-4 py-3 ${
        agent.isRegistered ? 'border-slate-700/80' : 'border-orange-500/70'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-slate-600 !border-slate-900 !w-2 !h-2" />
      <div className="flex items-center gap-2.5">
        <div className="h-8 w-8 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-center shrink-0">
          {agent.isRegistered ? (
            <Bot className="h-4 w-4 text-violet-400" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-orange-400" />
          )}
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white truncate">{agent.name}</div>
          <div className="text-[11px] text-slate-400 capitalize truncate">
            {agent.isRegistered ? agent.agentType : 'Unregistered'}
          </div>
        </div>
      </div>
      <div className="mt-2.5 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
        <span>{agent.executionCount} runs</span>
        <span className={agent.successRate < 90 ? 'text-amber-400' : 'text-emerald-400'}>
          {agent.successRate.toFixed(1)}% ok
        </span>
      </div>
      <Handle type="source" position={Position.Right} className="!bg-slate-600 !border-slate-900 !w-2 !h-2" />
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
        labelStyle: { fill: '#CBD5E1', fontSize: 10, fontFamily: 'IBM Plex Mono' },
        labelBgStyle: { fill: '#0B0F17', fillOpacity: 0.9 },
        type: 'smoothstep',
        animated: true,
        style: { stroke: '#8B5CF6', strokeWidth: Math.min(3, 1.2 + d.count * 0.2) },
      }));

    return { nodes: builtNodes, edges: builtEdges };
  }, [agentsList, deps]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-white">Agent Explorer</h1>
        <p className="mt-1 text-sm text-slate-400">
          Monitor autonomous AI agents, success rates, execution durations, and inter-agent communication dependencies
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-[#111826] border border-rose-500/40 p-4 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Interactive Agent Dependency Graph */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-white">Agent Communication & Dependency Graph</h2>
            <p className="text-xs text-slate-400">Observed handoff links derived from parent-child execution events</p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {agentsList.length} agents · {edges.length} links
          </span>
        </div>
        <div className="h-[340px] bg-[#0D131F]">
          {loading ? (
            <div className="h-full flex items-center justify-center">
              <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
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
              <Background color="rgba(148,163,184,0.1)" gap={24} size={1} />
              <Controls showInteractive={false} />
            </ReactFlow>
          )}
        </div>
      </div>

      {/* Selected Agent Summary */}
      {selectedAgent && (
        <div className="rounded-xl bg-[#111826] border border-cyan-500/40 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-cyan-400">{selectedAgent.agentId}</span>
              <span aria-hidden="true">·</span>
              <span className="text-white font-semibold">{selectedAgent.name}</span>
              <span aria-hidden="true">·</span>
              <span className="capitalize text-slate-400">{selectedAgent.agentType}</span>
            </div>
            <p className="mt-1 text-slate-300">{selectedAgent.description}</p>
          </div>
          <div className="text-slate-400 shrink-0">
            Tools used: <span className="text-slate-200">{selectedAgent.toolsUsed.join(', ') || 'None'}</span>
          </div>
        </div>
      )}

      {/* Agent Monitoring Table */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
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
            <tbody className="divide-y divide-slate-800/60">
              {agentsList.map((agent) => (
                <tr
                  key={agent.agentId}
                  onClick={() => setSelectedAgent(agent)}
                  className="hover:bg-[#172133]/70 transition-colors cursor-pointer"
                >
                  <td className="py-3 px-5 font-mono text-cyan-400 whitespace-nowrap">{agent.agentId}</td>
                  <td className="py-3 px-3 font-medium text-white whitespace-nowrap">{agent.name}</td>
                  <td className="py-3 px-3">
                    {agent.isRegistered ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span className="capitalize text-slate-300">{agent.agentType}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-orange-400">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>Unregistered</span>
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-200">
                    {agent.executionCount}
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-400">
                    {agent.successRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-rose-400">
                    {agent.failureRate.toFixed(1)}%
                  </td>
                  <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-300">
                    {formatDuration(agent.avgDurationMs)}
                  </td>
                  <td className="py-3 px-5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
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
