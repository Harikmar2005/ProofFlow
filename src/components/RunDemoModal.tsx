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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#172033]/35 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="run-demo-title"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white border border-[#E5EAF1] shadow-2xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="run-demo-title" className="text-lg font-semibold text-[#172033]">
              Run AI Research Assistant Demo
            </h2>
            <p className="mt-1 text-xs text-[#64748B]">
              Simulated multi-agent demonstration · Research Agent → Analysis Agent → Verification Agent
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
          <div>
            <label htmlFor="demo-prompt" className="block text-xs font-medium text-[#172033] mb-2">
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
              className="w-full rounded-xl bg-[#F8FAFC] border border-[#E5EAF1] px-3 py-2.5 text-sm text-[#172033] placeholder-[#94A3B8] focus:border-[#0D9488] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#0D9488]/20"
              placeholder="Enter a research prompt for the 3-agent pipeline..."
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

          <label className="flex items-start gap-3 rounded-xl bg-[#FEF2F2]/60 border border-red-200 px-3.5 py-3 cursor-pointer hover:bg-red-50 transition-colors">
            <input
              type="checkbox"
              checked={injectTamper}
              onChange={(e) => setInjectTamper(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#EF4444] focus:ring-[#EF4444]"
            />
            <div className="text-xs">
              <div className="flex items-center gap-1.5 font-medium text-[#172033]">
                <ShieldAlert className="h-3.5 w-3.5 text-[#EF4444]" />
                <span>Simulate post-execution record tampering</span>
              </div>
              <p className="mt-0.5 text-[#64748B] leading-relaxed">
                Modifies the Analysis Agent output after SHA-256 hashing so you can immediately verify how ProofFlow detects the integrity violation.
              </p>
            </div>
          </label>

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
