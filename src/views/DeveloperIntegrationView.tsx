import { useState } from 'react';
import { ArrowRight, Check, Copy } from 'lucide-react';
import { copyToClipboard } from '../lib/format.ts';

interface DeveloperIntegrationViewProps {
  onOpenSettings: () => void;
}

const INSTALL_SNIPPET = 'pip install proofflow-sdk';

const PYTHON_SNIPPET = `from proofflow import ProofFlow

client = ProofFlow(
    api_url="${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'}",
    api_key="YOUR_API_KEY"
)

with client.workflow("wf-research-assistant") as workflow:
    agent = workflow.agent("Research Agent")
    result = agent.run(
        task="Research AI infrastructure",
        tool="Search API"
    )
    print(result.event_hash)`;

const CURL_SNIPPET = `curl -X POST ${typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000'}/api/v1/events \\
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
  "prevHash": "9e8b7a... (SHA-256 of Event N-1 or 64 zeros for Genesis)",
  "eventHash": "c31f04... (SHA-256 of Canonical Event N + prevHash)"
}`;

const ENDPOINTS = [
  { method: 'GET', path: '/api/v1/providers', desc: 'List available LLM providers (Gemini, deterministic mock) & agent roster' },
  { method: 'POST', path: '/api/v1/workflows/run', desc: 'Execute the 5-agent verifiable workflow (real Gemini or labelled mock)' },
  { method: 'POST', path: '/api/v1/workflows', desc: 'Register a new AI workflow definition' },
  { method: 'GET', path: '/api/v1/workflows', desc: 'List workflows with execution counts and status' },
  { method: 'POST', path: '/api/v1/executions', desc: 'Start a new tracked execution (API key or Bearer auth)' },
  { method: 'GET', path: '/api/v1/executions/:id', desc: 'Fetch execution summary and verification history' },
  { method: 'POST', path: '/api/v1/events', desc: 'Ingest a redacted, pf-ev-v2 hash-chained event record' },
  { method: 'GET', path: '/api/v1/executions/:id/events', desc: 'Fetch ordered events for an execution' },
  { method: 'GET', path: '/api/v1/executions/:id/graph', desc: 'Build provenance DAG nodes and edges' },
  { method: 'POST', path: '/api/v1/executions/:id/verify', desc: 'Run 12-check SHA-256 chain verification' },
  { method: 'POST', path: '/api/v1/executions/:id/finalize', desc: 'Compute Merkle root, sign Ed25519 commitment, and lock run' },
  { method: 'GET', path: '/api/v1/executions/:id/proof-bundle', desc: 'Download self-contained pf-bundle-v1 proof bundle' },
  { method: 'POST', path: '/api/v1/executions/:id/tamper-bundle-demo', desc: 'Run non-destructive 8-attack tamper suite on bundle copies' },
  { method: 'GET', path: '/.well-known/proofflow-keys.json', desc: 'Discover public Ed25519 signing keys (read-only)' },
  { method: 'GET', path: '/api/v1/anomalies', desc: 'List explainable rule-based anomaly alerts' },
  { method: 'GET', path: '/api/v1/agents', desc: 'Retrieve agent statistics and handoff dependencies' },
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
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">
            Developer Integration
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Instrument autonomous agents with the ProofFlow SDK or direct REST ingestion API
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] transition-colors whitespace-nowrap shrink-0 shadow-xs"
        >
          <span>Manage API Keys</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* SDK Installation */}
      <div className="pf-card p-5">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">Python SDK Installation</h2>
            <p className="text-xs text-[#64748B]">
              Companion reference package included in <span className="font-mono text-[#172033]">python-sdk/</span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleCopy('install', INSTALL_SNIPPET)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0D9488] hover:text-[#0F766E]"
          >
            {copiedKey === 'install' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copiedKey === 'install' ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-4 py-3 text-xs font-mono font-medium text-[#0F766E] overflow-x-auto">
          {INSTALL_SNIPPET}
        </pre>
      </div>

      {/* Code Examples */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Python Quickstart</h2>
            <button
              type="button"
              onClick={() => handleCopy('python', PYTHON_SNIPPET)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0D9488] hover:text-[#0F766E]"
            >
              {copiedKey === 'python' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'python' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-4 text-xs font-mono text-[#172033] overflow-x-auto leading-relaxed">
            {PYTHON_SNIPPET}
          </pre>
        </div>

        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#172033]">REST Ingestion Example (cURL)</h2>
            <button
              type="button"
              onClick={() => handleCopy('curl', CURL_SNIPPET)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0D9488] hover:text-[#0F766E]"
            >
              {copiedKey === 'curl' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'curl' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-4 text-xs font-mono text-[#172033] overflow-x-auto leading-relaxed">
            {CURL_SNIPPET}
          </pre>
        </div>
      </div>

      {/* Authentication Instructions & Event Schema */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="pf-card p-5 space-y-3">
          <h2 className="text-sm font-semibold text-[#172033]">Authentication Instructions</h2>
          <p className="text-xs text-[#475569] leading-relaxed">
            Protected ingestion endpoints (<span className="font-mono font-medium text-[#0D9488]">POST /api/v1/executions</span> and <span className="font-mono font-medium text-[#0D9488]">POST /api/v1/events</span>) accept either a ProofFlow API key or a signed Firebase ID token.
          </p>
          <ul className="space-y-2 text-xs text-[#64748B] list-disc pl-4">
            <li>
              Pass API keys via the <span className="font-mono font-medium text-[#172033]">X-API-Key: pf_...</span> request header.
            </li>
            <li>
              Raw API keys are displayed once at creation and stored strictly as SHA-256 digests in PostgreSQL.
            </li>
            <li>
              Browser dashboard mutations for profile settings and key revocation require <span className="font-mono font-medium text-[#172033]">Authorization: Bearer &lt;token&gt;</span>.
            </li>
          </ul>
          <p className="text-xs text-[#64748B] pt-2 border-t border-[#E5EAF1]">
            Note: In this hosted workspace, the live backend runs Node.js/Express with PostgreSQL (Drizzle ORM). A companion FastAPI/SQLAlchemy blueprint is also provided under <span className="font-mono text-[#475569]">backend-fastapi-reference/</span> for Python deployments.
          </p>
        </div>

        <div className="pf-card p-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-sm font-semibold text-[#172033]">Canonical Event Schema</h2>
            <button
              type="button"
              onClick={() => handleCopy('schema', EVENT_SCHEMA)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0D9488] hover:text-[#0F766E]"
            >
              {copiedKey === 'schema' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copiedKey === 'schema' ? 'Copied' : 'Copy'}</span>
            </button>
          </div>
          <pre className="rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-4 text-xs font-mono text-[#172033] overflow-x-auto leading-relaxed">
            {EVENT_SCHEMA}
          </pre>
        </div>
      </div>

      {/* REST API Endpoint Reference */}
      <div className="pf-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EAF1]">
          <h2 className="text-sm font-semibold text-[#172033]">REST API Reference</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-2.5 px-5 font-medium w-24">Method</th>
                <th className="py-2.5 px-3 font-medium">Endpoint</th>
                <th className="py-2.5 px-5 font-medium">Description</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {ENDPOINTS.map((ep) => (
                <tr key={`${ep.method}-${ep.path}`} className="hover:bg-[#F8FAFC]">
                  <td className="py-2.5 px-5 font-mono font-semibold">
                    <span
                      className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] border ${
                        ep.method === 'POST'
                          ? 'bg-indigo-50 border-indigo-200 text-[#4338CA]'
                          : 'bg-teal-50 border-teal-200 text-[#0F766E]'
                      }`}
                    >
                      {ep.method}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 font-mono font-medium text-[#172033]">{ep.path}</td>
                  <td className="py-2.5 px-5 text-[#64748B]">{ep.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
