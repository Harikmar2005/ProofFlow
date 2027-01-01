import { useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  FileBadge2,
  GitBranch,
  History,
  Info,
  Layers,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { IrysShowcaseDTO } from '../shared/types.ts';
import { apiFetch, authFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { ErrorState } from '../components/ui/StatePanels.tsx';

interface IrysShowcaseViewProps {
  onOpenTimeMachine: (executionId: string) => void;
  onOpenTrustCenter: (executionId: string) => void;
  onOpenPassport: (executionId: string) => void;
  onOpenGraph: (executionId: string) => void;
  onOpenInvestigations: () => void;
  onDataChanged: () => void;
}

export function IrysShowcaseView({
  onOpenTimeMachine,
  onOpenTrustCenter,
  onOpenPassport,
  onOpenGraph,
  onOpenInvestigations,
  onDataChanged,
}: IrysShowcaseViewProps) {
  const [showcase, setShowcase] = useState<IrysShowcaseDTO | null>(null);
  const [topic, setTopic] = useState(
    'Evaluate cryptographic auditability requirements for regulated multi-agent AI workflows',
  );
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [lastExecutionId, setLastExecutionId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiFetch('/api/v1/irys/showcase');
        const data = await parseJsonResponse<{ showcase?: IrysShowcaseDTO }>(
          res,
          'Unable to load Irys showcase metadata',
        );
        if (!cancelled && data.showcase) {
          setShowcase(data.showcase);
          setLastExecutionId(data.showcase.latestExecutionId ?? null);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load Irys showcase metadata.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleRunShowcase(e: React.FormEvent) {
    e.preventDefault();
    setRunning(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch('/api/v1/irys/showcase/run', {
        method: 'POST',
        body: JSON.stringify({ topic: topic.trim() }),
      });
      if (res.status === 401) {
        throw new Error('Please sign in first to record a new Irys blackboard showcase execution.');
      }
      const data = await parseJsonResponse<{
        executionId: string;
        eventCount: number;
        adapterVersion: string;
      }>(res, 'Failed to run showcase');
      setLastExecutionId(data.executionId);
      setFeedback(
        `Recorded ${data.eventCount} blackboard events in ${data.executionId} using local ${data.adapterVersion} (live Irys network not connected).`,
      );
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to execute showcase.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
          Irys Stateful Swarms
        </h1>
        <p className="mt-1 text-sm text-pf-secondary">
          Blackboard workflow recording Research → Analysis → Synthesis → Verification into SHA-256
          hash-chained events
        </p>
      </div>

      {/* Explicit Local Adapter Disclosure */}
      <div className="pf-card bg-pf-warning-bg border-pf-warning/30 px-4 py-3 flex items-start gap-2.5 text-xs text-pf-text">
        <Info className="h-4 w-4 text-pf-warning-text shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-pf-warning-text font-medium">
            Local Fallback Adapter (Live Irys Network Not Connected):
          </strong>{' '}
          {showcase?.notice ??
            'The upstream dl1683/irys-stateful-swarms repository does not publish an official npm/PyPI SDK. This showcase executes a verified local blackboard adapter (irys-blackboard-adapter-v1) and marks every recorded event with live_irys_network_connected: false.'}
        </p>
      </div>

      {feedback && (
        <div
          role="status"
          className="rounded-lg bg-pf-verified-bg border border-pf-verified/30 px-4 py-3 text-xs text-pf-verified-text flex items-center gap-2"
        >
          <CheckCircle2 className="h-4 w-4 text-pf-verified-text shrink-0" aria-hidden="true" />
          <span>{feedback}</span>
        </div>
      )}
      {error && <ErrorState message={error} />}

      {/* 4-Stage Pipeline */}
      {loading ? (
        <div className="pf-card py-12 flex justify-center">
          <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {(showcase?.components ?? []).map((comp, idx) => (
            <div key={comp.role} className="pf-card p-4 space-y-2 relative">
              <div className="flex items-center justify-between text-[11px] font-mono text-pf-accent-text">
                <span>Stage {idx + 1}</span>
                <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div className="text-sm font-semibold text-pf-text">{comp.agentName}</div>
              <p className="text-[11px] text-pf-secondary leading-relaxed">{comp.responsibility}</p>
              {idx < 3 && (
                <ArrowRight
                  className="hidden lg:block h-4 w-4 text-pf-border-hover absolute -right-3 top-1/2 -translate-y-1/2 z-10"
                  aria-hidden="true"
                />
              )}
            </div>
          ))}
        </div>
      )}

      {/* Run Form */}
      <form onSubmit={handleRunShowcase} className="pf-card p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-pf-text">Record a New Blackboard Run</h2>
          <p className="text-xs text-pf-secondary mt-0.5">
            Writes typed blackboard observations, handoffs, synthesis, and verification checks into
            ProofFlow&rsquo;s execution store.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
            minLength={4}
            maxLength={300}
            aria-label="Blackboard workflow topic"
            className="pf-input flex-1 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={running}
            className="pf-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50 shrink-0"
          >
            {running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Run Local Adapter</span>
          </button>
        </div>
      </form>

      {/* Deep Links */}
      <div className="pf-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-pf-text">
            Explore Latest Showcase Execution
          </h2>
          {lastExecutionId && (
            <span className="font-mono text-xs text-pf-accent-text">{lastExecutionId}</span>
          )}
        </div>
        {lastExecutionId ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            {[
              {
                label: 'Time Machine',
                icon: History,
                color: 'text-pf-accent-text',
                onClick: () => onOpenTimeMachine(lastExecutionId),
              },
              {
                label: 'Trust Score',
                icon: ShieldCheck,
                color: 'text-pf-verified-text',
                onClick: () => onOpenTrustCenter(lastExecutionId),
              },
              {
                label: 'Proof Passport',
                icon: FileBadge2,
                color: 'text-pf-accent-text',
                onClick: () => onOpenPassport(lastExecutionId),
              },
              {
                label: 'Intelligence Graph',
                icon: GitBranch,
                color: 'text-pf-running-text',
                onClick: () => onOpenGraph(lastExecutionId),
              },
              {
                label: 'Investigations',
                icon: ShieldAlert,
                color: 'text-pf-warning-text',
                onClick: onOpenInvestigations,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.onClick}
                  className="rounded-lg bg-pf-bg border border-pf-border hover:border-pf-accent p-3 text-left text-xs font-medium text-pf-text flex items-center gap-2 transition-colors"
                >
                  <Icon className={`h-4 w-4 ${item.color} shrink-0`} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-pf-muted">
            Run the showcase above to link a recorded blackboard trace directly into every module.
          </p>
        )}
      </div>
    </div>
  );
}
