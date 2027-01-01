import { useEffect, useState } from 'react';
import { Bot, Loader2, Play, ShieldAlert, X } from 'lucide-react';
import { apiFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';

interface RunDemoModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted: (executionId: string, wasTampered: boolean) => void;
}

interface ProviderOption {
  id: 'gemini' | 'mock';
  label: string;
  model: string;
  isMock: boolean;
  configured: boolean;
}

const SAMPLE_PROMPTS = [
  'Analyze cryptographic provenance guarantees for multi-agent autonomous workflows.',
  'Compare RFC 8785 canonical JSON hashing vs. naive string serialization.',
  'Explain how domain-separated Merkle trees and Ed25519 commitments detect log tampering.',
];

const AGENT_NAMES = [
  'Planner Agent',
  'Research Agent',
  'Analysis Agent',
  'Reviewer Agent',
  'Final Response Agent',
] as const;

export function RunDemoModal({ open, onClose, onCompleted }: RunDemoModalProps) {
  const [prompt, setPrompt] = useState(SAMPLE_PROMPTS[0]);
  const [mode, setMode] = useState<'engine' | 'tamper_demo'>('engine');
  const [provider, setProvider] = useState<'gemini' | 'mock'>('mock');
  const [providers, setProviders] = useState<ProviderOption[]>([
    {
      id: 'mock',
      label: 'Deterministic Mock (Offline)',
      model: 'deterministic-mock-v1',
      isMock: true,
      configured: true,
    },
  ]);
  const [signingConfigured, setSigningConfigured] = useState(false);
  const [autoFinalize, setAutoFinalize] = useState(true);
  const [simulateFailureAt, setSimulateFailureAt] = useState<string>('');
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    apiFetch('/api/v1/providers')
      .then((res) =>
        res.ok
          ? parseJsonResponse<{ providers?: ProviderOption[]; signingConfigured?: boolean }>(
              res,
              'Failed to load providers',
            )
          : null,
      )
      .then((data) => {
        if (cancelled || !data) return;
        const list = data.providers ?? [];
        if (list.length > 0) {
          setProviders(list);
          const gemini = list.find((p) => p.id === 'gemini' && p.configured);
          setProvider(gemini ? 'gemini' : 'mock');
        }
        setSigningConfigured(Boolean(data.signingConfigured));
      })
      .catch(() => {
        // Keep safe offline default
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || running) return;
    setRunning(true);
    setError(null);
    try {
      if (mode === 'tamper_demo') {
        const res = await apiFetch('/api/v1/demo/run', {
          method: 'POST',
          body: JSON.stringify({
            prompt: prompt.trim(),
            workflowId: 'wf-research-assistant',
            injectTamper: true,
          }),
        });
        const data = await parseJsonResponse<{ executionId: string }>(
          res,
          'Failed to run tamper demonstration',
        );
        onCompleted(data.executionId, true);
        onClose();
        return;
      }

      const res = await apiFetch('/api/v1/workflows/run', {
        method: 'POST',
        body: JSON.stringify({
          prompt: prompt.trim(),
          workflowId: 'wf-research-assistant',
          provider,
          autoFinalize: autoFinalize && signingConfigured,
          ...(simulateFailureAt ? { simulateFailureAt } : {}),
        }),
      });
      const data = await parseJsonResponse<{ executionId: string }>(
        res,
        'Failed to execute multi-agent workflow',
      );
      onCompleted(data.executionId, false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start execution.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center pf-overlay backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-demo-title"
    >
      <div className="w-full max-w-lg rounded-xl bg-pf-card border border-pf-border pf-shadow-elevated  p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="run-demo-title" className="text-base font-semibold text-pf-text">
              Run Multi-Agent Workflow
            </h2>
            <p className="mt-1 text-xs text-pf-secondary">
              Planner → Research → Analysis → Reviewer → Final Response
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-md p-1.5 text-pf-secondary hover:bg-pf-surface hover:text-pf-text transition-colors"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleRun} className="mt-5 space-y-4">
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-pf-bg border border-pf-border p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('engine')}
              className={`rounded-md py-1.5 font-medium transition-colors ${
                mode === 'engine'
                  ? 'bg-pf-surface text-pf-text border border-pf-border-hover'
                  : 'text-pf-secondary border border-transparent hover:text-pf-text'
              }`}
            >
              5-Agent Execution
            </button>
            <button
              type="button"
              onClick={() => setMode('tamper_demo')}
              className={`rounded-md py-1.5 font-medium transition-colors ${
                mode === 'tamper_demo'
                  ? 'bg-pf-failed-bg text-pf-failed-text border border-pf-failed/35'
                  : 'text-pf-secondary border border-transparent hover:text-pf-text'
              }`}
            >
              Tamper Demo (Isolated)
            </button>
          </div>

          <div>
            <label htmlFor="demo-prompt" className="block text-xs font-medium text-pf-text mb-1.5">
              Workflow Request
            </label>
            <textarea
              id="demo-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              required
              minLength={3}
              maxLength={2000}
              className="pf-input w-full px-3 py-2.5 text-sm"
              placeholder="Enter a request for the 5-agent pipeline..."
            />
            <div className="mt-2 flex flex-wrap gap-3">
              {SAMPLE_PROMPTS.map((sample, idx) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setPrompt(sample)}
                  className="text-xs font-medium text-pf-accent-text hover:text-pf-accent hover:underline transition-colors"
                >
                  Sample {idx + 1}
                </button>
              ))}
            </div>
          </div>

          {mode === 'engine' ? (
            <div className="space-y-3">
              <div>
                <div className="text-xs font-medium text-pf-text mb-1.5">Execution Provider</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {providers.map((p) => {
                    const active = provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!p.configured}
                        onClick={() => setProvider(p.id)}
                        className={`rounded-lg border px-3 py-2.5 text-left text-xs transition-colors disabled:opacity-45 cursor-pointer ${
                          active
                            ? 'bg-pf-nav-active border-pf-accent text-pf-text'
                            : 'bg-pf-surface border-pf-border text-pf-secondary hover:border-pf-border-hover'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-medium">
                          <Bot className="h-3.5 w-3.5 shrink-0 text-pf-accent-text" aria-hidden="true" />
                          <span className="truncate">{p.label}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-pf-muted">
                          {p.isMock
                            ? 'MOCK · offline'
                            : p.configured
                              ? `LIVE · ${p.model}`
                              : 'Not configured'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <label className="flex items-center gap-2 text-xs text-pf-secondary">
                  <input
                    type="checkbox"
                    checked={autoFinalize && signingConfigured}
                    disabled={!signingConfigured}
                    onChange={(e) => setAutoFinalize(e.target.checked)}
                    className="h-4 w-4 rounded accent-pf-accent"
                  />
                  <span>
                    {signingConfigured ? 'Auto-sign (Ed25519)' : 'Ed25519 key unset'}
                  </span>
                </label>

                <select
                  aria-label="Simulate agent failure"
                  value={simulateFailureAt}
                  onChange={(e) => setSimulateFailureAt(e.target.value)}
                  className="pf-input px-2.5 py-1.5 text-xs"
                >
                  <option value="">Normal completion</option>
                  {AGENT_NAMES.map((name) => (
                    <option key={name} value={name}>
                      Simulate fail: {name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-3 rounded-lg bg-pf-failed-bg border border-pf-failed/30 px-3.5 py-3 text-xs">
              <ShieldAlert className="h-4 w-4 text-pf-failed-text shrink-0 mt-0.5" aria-hidden="true" />
              <p className="text-pf-text leading-relaxed">
                Runs an isolated trace with a post-hash output modification so you can verify tamper
                detection inside the Integrity Verification view.
              </p>
            </div>
          )}

          {error && (
            <p className="text-xs text-pf-failed-text" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-pf-border">
            <button
              type="button"
              onClick={onClose}
              className="pf-btn-secondary px-4 py-2 text-xs"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="pf-btn-primary inline-flex items-center gap-2 px-4 py-2 text-xs disabled:opacity-60"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Running…</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Start Execution</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
