import { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../lib/format.ts';

interface DeveloperIntegrationViewProps {
  onOpenSettings: () => void;
}

const INSTALL_SNIPPET = 'pip install ./python-sdk';

const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

const PYTHON_SNIPPET = `from proofflow import ProofFlow

client = ProofFlow(
    api_url="${origin}",
    api_key="YOUR_API_KEY"
)

with client.workflow("wf-research-assistant") as workflow:
    agent = workflow.agent("Research Agent")
    result = agent.run(
        task="Research AI infrastructure",
        tool="Search API"
    )
    print(result.event_hash)`;

const CURL_SNIPPET = `curl -X POST ${origin}/api/v1/events \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: pf_YOUR_API_KEY" \\
  -d '{
    "executionId": "exec-9f4a21c8",
    "parentEventId": "evt-4a21c8-01",
    "agentName": "Research Agent",
    "eventType": "tool_call",
    "label": "Search API",
    "inputPayload": { "query": "verifiable AI workflows", "top_k": 5 },
    "outputPayload": { "hits": 5 },
    "metadata": { "tool": "Search API" },
    "status": "success",
    "durationMs": 420
  }'`;

const EVENT_SCHEMA = `{
  "eventId": "evt-4a21c8-03",
  "executionId": "exec-9f4a21c8",
  "sequenceIndex": 2,
  "parentEventId": "evt-4a21c8-02",
  "agentName": "Research Agent",
  "eventType": "tool_call",
  "label": "Search API",
  "inputPayload": { "query": "...", "top_k": 6 },
  "outputPayload": { "documents_found": 6 },
  "metadata": { "tool": "Search API", "latency_ms": 640 },
  "status": "success",
  "eventTimestamp": "2026-12-31T14:21:08.412Z",
  "prevHash": "9e8b7a... (SHA-256 of Event N-1 or 64 zeros)",
  "eventHash": "c31f04... (SHA-256 of Canonical Event N + prevHash)"
}`;

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1/providers', desc: 'List available LLM providers & agent roster' },
  { method: 'POST', path: '/api/v1/workflows/run', desc: 'Execute the 5-agent verifiable workflow' },
  { method: 'POST', path: '/api/v1/workflows', desc: 'Register a new AI workflow definition' },
  { method: 'GET', path: '/api/v1/workflows', desc: 'List workflows with execution counts and status' },
  { method: 'POST', path: '/api/v1/executions', desc: 'Start a tracked execution (API key or Bearer)' },
  { method: 'GET', path: '/api/v1/executions/:id', desc: 'Fetch execution summary and verification history' },
  { method: 'POST', path: '/api/v1/events', desc: 'Ingest a redacted, pf-ev-v2 hash-chained event' },
  { method: 'GET', path: '/api/v1/executions/:id/events', desc: 'Fetch ordered events for an execution' },
  { method: 'GET', path: '/api/v1/executions/:id/graph', desc: 'Build provenance DAG nodes and edges' },
  { method: 'POST', path: '/api/v1/executions/:id/verify', desc: 'Run 12-check SHA-256 chain verification' },
  { method: 'POST', path: '/api/v1/executions/:id/finalize', desc: 'Compute Merkle root & sign Ed25519 commitment' },
  { method: 'GET', path: '/api/v1/executions/:id/proof-bundle', desc: 'Download self-contained pf-bundle-v1 bundle' },
  { method: 'POST', path: '/api/v1/executions/:id/tamper-bundle-demo', desc: 'Run isolated 8-attack tamper suite' },
  { method: 'GET', path: '/.well-known/proofflow-keys.json', desc: 'Discover public Ed25519 signing keys' },
  { method: 'GET', path: '/api/v1/anomalies', desc: 'List rule-based anomaly alerts' },
  { method: 'GET', path: '/api/v1/agents', desc: 'Retrieve agent statistics & handoff links' },
];

export function DeveloperIntegrationView({ onOpenSettings }: DeveloperIntegrationViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function handleCopy(key: string, text: string) {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">API &amp; SDK</h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Instrument autonomous agents with the Python SDK or direct REST ingestion API
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="pf-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs whitespace-nowrap shrink-0"
        >
          <span>Manage API Keys</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* SDK Installation */}
      <div className="pf-card p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Python SDK Installation</h2>
            <p className="text-xs text-pf-secondary">
              Companion reference package located in <span className="font-mono text-pf-text">python-sdk/</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopy('install', INSTALL_SNIPPET)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-accent-text hover:text-pf-accent"
          >
            {copiedKey === 'install' ? (
              <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{copiedKey === 'install' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="rounded-lg bg-pf-code-bg border border-pf-border px-4 py-3 text-xs font-mono text-pf-verified-text overflow-x-auto">
          {INSTALL_SNIPPET}
        </pre>
      </div>

      {/* Code Examples */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-pf-text">Python Quickstart</h2>
            <button
              type="button"
              onClick={() => void handleCopy('python', PYTHON_SNIPPET)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-accent-text hover:text-pf-accent"
            >
              {copiedKey === 'python' ? (
                <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedKey === 'python' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-lg bg-pf-code-bg border border-pf-border p-4 text-xs font-mono text-pf-text overflow-x-auto leading-relaxed">
            {PYTHON_SNIPPET}
          </pre>
        </div>

        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-pf-text">REST Ingestion (cURL)</h2>
            <button
              type="button"
              onClick={() => void handleCopy('curl', CURL_SNIPPET)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-accent-text hover:text-pf-accent"
            >
              {copiedKey === 'curl' ? (
                <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedKey === 'curl' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-lg bg-pf-code-bg border border-pf-border p-4 text-xs font-mono text-pf-text overflow-x-auto leading-relaxed">
            {CURL_SNIPPET}
          </pre>
        </div>
      </div>

      {/* Auth + Schema */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="pf-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-pf-text">Authentication</h2>
          <p className="text-xs text-pf-secondary leading-relaxed">
            Protected ingestion routes (<span className="font-mono text-pf-accent-text">POST /api/v1/executions</span> and{' '}
            <span className="font-mono text-pf-accent-text">POST /api/v1/events</span>) accept either a
            ProofFlow API key or a Firebase ID token.
          </p>
          <ul className="space-y-2 text-xs text-pf-secondary list-disc pl-4">
            <li>
              Pass API keys via <span className="font-mono text-pf-text">X-API-Key: pf_...</span>
            </li>
            <li>
              Raw API keys are displayed once at creation and stored strictly as SHA-256 digests.
            </li>
            <li>
              Dashboard settings and key revocation require{' '}
              <span className="font-mono text-pf-text">Authorization: Bearer &lt;token&gt;</span>.
            </li>
          </ul>
          <p className="text-xs text-pf-muted pt-2 border-t border-pf-border">
            Companion FastAPI/SQLAlchemy blueprint available in{' '}
            <span className="font-mono text-pf-secondary">backend-fastapi-reference/</span>.
          </p>
        </div>

        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-pf-text">Canonical Event Schema</h2>
            <button
              type="button"
              onClick={() => void handleCopy('schema', EVENT_SCHEMA)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-accent-text hover:text-pf-accent"
            >
              {copiedKey === 'schema' ? (
                <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copiedKey === 'schema' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-lg bg-pf-code-bg border border-pf-border p-4 text-xs font-mono text-pf-text overflow-x-auto leading-relaxed">
            {EVENT_SCHEMA}
          </pre>
        </div>
      </div>

      {/* API Reference Table */}
      <div className="pf-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-pf-border">
          <h2 className="text-sm font-semibold text-pf-text">REST API Reference</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-5 font-medium w-24">Method</th>
                <th className="py-2.5 px-3 font-medium">Endpoint</th>
                <th className="py-2.5 px-5 font-medium">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {ENDPOINTS.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`} className="hover:bg-pf-surface">
                  <td className="py-2.5 px-5 font-mono font-semibold text-[11px]">
                    <span
                      className={
                        ep.method === 'POST' ? 'text-pf-accent-text' : 'text-pf-verified-text'
                      }
                    >
                      {ep.method}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono font-medium text-pf-text">{ep.path}</td>
                  <td className="py-2.5 px-5 text-pf-secondary">{ep.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Irys Note */}
      <div className="pf-card p-5 space-y-1.5">
        <h2 className="text-sm font-semibold text-pf-text">
          Irys Stateful Swarms Adapter (Local)
        </h2>
        <p className="text-xs text-pf-secondary leading-relaxed">
          The upstream <span className="font-mono text-pf-text">dl1683/irys-stateful-swarms</span>{' '}
          repository does not publish an official npm or PyPI SDK. ProofFlow provides a local
          blackboard adapter (<span className="font-mono text-pf-text">src/server/irys-swarm-adapter.ts</span>)
          and CLI demo (<span className="font-mono text-pf-text">npx tsx scripts/irys-swarm-demo.ts</span>).
          Live Irys network anchoring is not connected.
        </p>
      </div>
    </div>
  );
}
