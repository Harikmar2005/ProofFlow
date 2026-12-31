import { useState } from 'react';
import { Loader2, Play, ShieldAlert, X } from 'lucide-react';
import { apiFetch } from '../lib/firebase.ts';

interface RunDemoModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted: (executionId: string, wasTampered: boolean) => void;
}

const SAMPLE_PROMPTS = [
  'Analyze cryptographic provenance guarantees for multi-agent autonomous workflows.',
  'Compare deterministic canonical JSON hashing vs. naive string serialization.',
  'Design an anomaly rule set for unexpected external tool invocations.',
];

export function RunDemoModal({ open, onClose, onCompleted }: RunDemoModalProps) {
  const [prompt, setPrompt] = useState(SAMPLE_PROMPTS[0]);
  const [injectTamper, setInjectTamper] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleRun(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim() || running) return;
    setRunning(true);
    setError(null);
    try {
      const res = await apiFetch('/api/v1/demo/run', {
        method: 'POST',
        body: JSON.stringify({
          prompt: prompt.trim(),
          workflowId: 'wf-research-assistant',
          injectTamper,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to run demonstration.');
      }
      onCompleted(data.executionId, injectTamper);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start demo execution.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-demo-title"
    >
      <div className="w-full max-w-lg rounded-xl bg-[#111826] border border-slate-700/60 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="run-demo-title" className="text-lg font-semibold text-white">
              Run AI Research Assistant Demo
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Simulated multi-agent demonstration · Research Agent → Analysis Agent → Verification Agent
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleRun} className="mt-5 space-y-4">
          <div>
            <label htmlFor="demo-prompt" className="block text-xs font-medium text-slate-300 mb-2">
              Research Request
            </label>
            <textarea
              id="demo-prompt"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={3}
              required
              minLength={3}
              maxLength={1000}
              className="w-full rounded-lg bg-[#0B0F17] border border-slate-700/70 px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              placeholder="Enter a research prompt for the 3-agent pipeline..."
            />
            <div className="mt-2 flex flex-wrap gap-2">
              {SAMPLE_PROMPTS.map((sample, idx) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => setPrompt(sample)}
                  className="text-xs text-cyan-400 hover:text-cyan-300 underline-offset-2 hover:underline transition-colors"
                >
                  Sample {idx + 1}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-start gap-3 rounded-lg bg-[#0B0F17] border border-slate-800 px-3.5 py-3 cursor-pointer hover:border-slate-700 transition-colors">
            <input
              type="checkbox"
              checked={injectTamper}
              onChange={(e) => setInjectTamper(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-rose-500 focus:ring-rose-500"
            />
            <div className="text-xs">
              <div className="flex items-center gap-1.5 font-medium text-slate-200">
                <ShieldAlert className="h-3.5 w-3.5 text-rose-400" />
                <span>Simulate post-execution record tampering</span>
              </div>
              <p className="mt-0.5 text-slate-400 leading-relaxed">
                Modifies the Analysis Agent output after SHA-256 hashing so you can immediately verify how ProofFlow detects the integrity violation.
              </p>
            </div>
          </label>

          {error && (
            <p className="text-xs text-rose-400" role="alert">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-300 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={running || !prompt.trim()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-500 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {running ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Recording events…</span>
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
