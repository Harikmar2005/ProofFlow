import { useEffect, useState } from 'react';
import { Bot, Loader2, Play, ShieldAlert, X } from 'lucide-react';
import { apiFetch } from '../lib/firebase.ts';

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
    { id: 'mock', label: 'Deterministic Mock (Offline)', model: 'deterministic-mock-v1', isMock: true, configured: true },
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
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const list = (data.providers ?? []) as ProviderOption[];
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
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to run tamper demonstration.');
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
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to execute multi-agent workflow.');
      }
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/35 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-demo-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="run-demo-title" className="text-lg font-semibold text-[#172033]">
              Run Multi-Agent Workflow
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Planner → Research → Analysis → Reviewer → Final Response
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#64748B] hover:bg-slate-100 hover:text-[#172033] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleRun} className="mt-5 space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] p-1 text-xs">
            <button
              type="button"
              onClick={() => setMode('engine')}
              className={`rounded-lg py-2 font-medium transition-colors ${
                mode === 'engine' ? 'bg-white text-[#172033] shadow-2xs border border-[#E5EAF1]' : 'text-[#64748B] hover:text-[#172033]'
              }`}
            >
              5-Agent Execution
            </button>
            <button
              type="button"
              onClick={() => setMode('tamper_demo')}
              className={`rounded-lg py-2 font-medium transition-colors ${
                mode === 'tamper_demo' ? 'bg-white text-[#DC2626] shadow-2xs border border-red-200' : 'text-[#64748B] hover:text-[#172033]'
              }`}
            >
              Tamper Demo (Legacy)
            </button>
          </div>

          <div>
            <label htmlFor="demo-prompt" className="block text-xs font-medium text-[#172033] mb-2">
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
              className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2.5 text-sm text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20"
              placeholder="Enter a request for the 5-agent pipeline..."
            />
            <div className="mt-2 flex flex-wrap gap-3">
              {SAMPLE_PROMPTS.map((sample, idx) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setPrompt(sample)}
                  className="text-xs font-medium text-[#0D9488] hover:text-[#0F766E] underline-offset-2 hover:underline transition-colors"
                >
                  Sample {idx + 1}
                </button>
              ))}
            </div>
          </div>

          {mode === 'engine' ? (
            <div className="space-y-3">
              <div>
                <div className="text-xs font-medium text-[#172033] mb-1.5">Execution Provider</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {providers.map((p) => {
                    const active = provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        disabled={!p.configured}
                        onClick={() => setProvider(p.id)}
                        className={`rounded-xl border px-3 py-2.5 text-left text-xs transition-colors disabled:opacity-50 ${
                          active
                            ? 'bg-teal-50 border-[#0D9488] text-[#0F766E]'
                            : 'bg-[#F8FAFC] border-[#E5EAF1] text-[#475569] hover:border-[#CBD5E1]'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 font-semibold">
                          <Bot className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{p.label}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-mono text-[#64748B]">
                          {p.isMock ? 'MOCK · offline' : p.configured ? `LIVE · ${p.model}` : 'Not configured'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <label className="flex items-center gap-2 text-xs text-[#475569]">
                  <input
                    type="checkbox"
                    checked={autoFinalize && signingConfigured}
                    disabled={!signingConfigured}
                    onChange={(e) => setAutoFinalize(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-[#0D9488]"
                  />
                  <span>
                    {signingConfigured ? 'Auto-finalize & sign (Ed25519)' : 'Ed25519 key unset (verify only)'}
                  </span>
                </label>

                <select
                  aria-label="Simulate agent failure"
                  value={simulateFailureAt}
                  onChange={(e) => setSimulateFailureAt(e.target.value)}
                  className="rounded-lg bg-[#F8FAFC] border border-[#E5EAF1] px-2.5 py-1.5 text-xs text-[#172033]"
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
            <div className="flex items-start gap-3 rounded-xl bg-[#FEF2F2]/60 border border-red-200 px-3.5 py-3 text-xs">
              <ShieldAlert className="h-4 w-4 text-[#EF4444] shrink-0 mt-0.5" />
              <p className="text-[#64748B] leading-relaxed">
                Runs the isolated demo trace with a post-hash output modification so you can inspect tamper detection in the Integrity Verification view.
              </p>
            </div>
          )}

          {error && (
            <p className="text-xs text-[#EF4444]" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-[#E5EAF1]">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-[#64748B] rounded-lg hover:bg-slate-100 hover:text-[#172033] transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#0D9488] rounded-lg hover:bg-[#0F766E] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Running agents…</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" />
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
