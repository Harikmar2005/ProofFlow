import { useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  FileBadge2,
  FlaskConical,
  GitBranch,
  Github,
  History,
  Layers,
  Lock,
  Play,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { ThemeSwitcher } from '../components/ui/ThemeSwitcher.tsx';
import { copyToClipboard } from '../lib/format.ts';
import type { NavSection } from '../shared/types.ts';

interface LandingViewProps {
  onLaunchDemo: (initialSection?: NavSection) => void;
}

const PREVIEW_TABS = [
  { id: 'graph', label: 'Provenance Graph' },
  { id: 'timemachine', label: 'Time Machine' },
  { id: 'tamper', label: 'Tamper Detection' },
  { id: 'passport', label: 'Proof Passport' },
] as const;

const QUICKSTART_CODE = `from proofflow import ProofFlow

client = ProofFlow(
    api_url="https://your-proofflow-instance.example",
    api_key="pf_YOUR_API_KEY"
)

with client.workflow("wf-research-assistant") as wf:
    agent = wf.agent("Research Agent")
    event = agent.run(task="Audit policy draft", tool="Search API")
    print(event.event_hash)  # Canonical SHA-256 chain digest`;

export function LandingView({ onLaunchDemo }: LandingViewProps) {
  const [previewTab, setPreviewTab] = useState<(typeof PREVIEW_TABS)[number]['id']>('graph');
  const [copiedCode, setCopiedCode] = useState(false);

  async function handleCopyCode() {
    const ok = await copyToClipboard(QUICKSTART_CODE);
    if (ok) {
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 1800);
    }
  }

  return (
    <div className="min-h-screen bg-pf-bg text-pf-text flex flex-col">
      {/* 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-pf-border bg-pf-bg backdrop-blur">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-accent rounded-md"
          >
            <BrandMark className="h-7 w-7 shrink-0" />
            <span className="text-base font-semibold tracking-tight text-pf-text font-display">
              ProofFlow
            </span>
          </a>

          <nav
            className="hidden md:flex items-center gap-7 text-sm font-medium text-pf-secondary"
            aria-label="Landing navigation"
          >
            <a href="#how-it-works" className="hover:text-pf-text transition-colors whitespace-nowrap shrink-0">
              How it works
            </a>
            <a href="#features" className="hover:text-pf-text transition-colors whitespace-nowrap shrink-0">
              Capabilities
            </a>
            <a href="#irys" className="hover:text-pf-text transition-colors whitespace-nowrap shrink-0">
              Irys Adapter
            </a>
            <a href="#quickstart" className="hover:text-pf-text transition-colors whitespace-nowrap shrink-0">
              Developers
            </a>
          </nav>

          <button
            type="button"
            onClick={() => onLaunchDemo('overview')}
            className="pf-btn-primary px-4 py-2 text-xs whitespace-nowrap shrink-0"
          >
            Launch Demo
          </button>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Hero Section */}
        <section className="max-w-6xl mx-auto px-5 sm:px-8 pt-16 sm:pt-24 pb-16">
          <div className="max-w-3xl">
            <h1 className="text-4xl sm:text-5xl lg:text-[56px] font-bold tracking-tight text-pf-text leading-[1.08]">
              Don&rsquo;t just trust AI. Verify it.
            </h1>
            <p className="mt-5 text-base sm:text-lg text-pf-secondary leading-relaxed max-w-2xl">
              Cryptographically verifiable execution history for autonomous AI agents and multi-agent workflows. Record every handoff, inspect state transitions, and detect post-recording tampering.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onLaunchDemo('overview')}
                className="pf-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm whitespace-nowrap"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Launch Demo</span>
              </button>
              <a
                href="https://github.com/Harikmar2005/ProofFlow"
                target="_blank"
                rel="noreferrer"
                className="pf-btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm whitespace-nowrap"
              >
                <Github className="h-4 w-4" aria-hidden="true" />
                <span>View GitHub</span>
              </a>
            </div>
          </div>

          {/* Interactive Product Preview */}
          <div className="mt-12 pf-card overflow-hidden">
            <div className="px-4 sm:px-5 py-3 border-b border-pf-border bg-pf-surface flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1" role="tablist" aria-label="Product preview views">
                {PREVIEW_TABS.map((tab) => {
                  const active = previewTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setPreviewTab(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-pf-surface text-pf-text border border-pf-border'
                          : 'text-pf-secondary border border-transparent hover:text-pf-text'
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                onClick={() =>
                  onLaunchDemo(
                    previewTab === 'graph'
                      ? 'inspector'
                      : previewTab === 'timemachine'
                        ? 'timemachine'
                        : previewTab === 'tamper'
                          ? 'tamperlab'
                          : 'passport',
                  )
                }
                className="inline-flex items-center gap-1.5 text-xs font-medium text-pf-accent-text hover:text-pf-accent whitespace-nowrap"
              >
                <span>Open live view</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="p-6 sm:p-8 bg-pf-bg">
              {previewTab === 'graph' && (
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-center">
                  {[
                    { step: '01', name: 'Planner Agent', meta: 'Task decomposition', hash: '9e8b7a...c412', status: 'Verified' },
                    { step: '02', name: 'Research Agent', meta: 'Tool: Search API', hash: '4d20f1...8b9e', status: 'Verified' },
                    { step: '03', name: 'Analysis Agent', meta: 'Evidence synthesis', hash: '7a91ce...0f2a', status: 'Verified' },
                    { step: '04', name: 'Final Response', meta: 'Signed output', hash: 'c31f04...56d7', status: 'Verified' },
                  ].map((node, idx) => (
                    <div key={node.step} className="relative flex flex-col gap-2 pf-card p-4">
                      <div className="flex items-center justify-between text-[11px] font-mono text-pf-muted">
                        <span>Step {node.step}</span>
                        <span className="text-pf-verified-text inline-flex items-center gap-1">
                          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                          {node.status}
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-pf-text">{node.name}</div>
                      <div className="text-xs text-pf-secondary">{node.meta}</div>
                      <div className="pt-2 border-t border-pf-border font-mono text-[11px] text-pf-muted">
                        SHA-256: {node.hash}
                      </div>
                      {idx < 3 && (
                        <ArrowRight
                          className="hidden md:block h-4 w-4 text-pf-border-hover absolute -right-3 top-1/2 -translate-y-1/2 z-10"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}

              {previewTab === 'timemachine' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="font-medium text-pf-text">
                      Historical playback of recorded workflow steps — external tools are never re-executed
                    </div>
                    <span className="font-mono text-pf-secondary tabular-nums">Step 3 of 5 · 1x speed</span>
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {['Prompt', 'Plan', 'Search', 'Analyze', 'Finalize'].map((label, i) => (
                      <div
                        key={label}
                        className={`rounded-lg border px-3 py-2.5 text-center text-xs ${
                          i === 2
                            ? 'bg-pf-nav-active border-pf-accent text-pf-accent-text font-semibold'
                            : i < 2
                              ? 'bg-pf-verified-bg border-pf-verified/35 text-pf-verified-text'
                              : 'bg-pf-card border-pf-border text-pf-muted'
                        }`}
                      >
                        <div className="font-mono text-[10px] mb-0.5">#{i + 1}</div>
                        <div>{label}</div>
                      </div>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs font-mono">
                    <div className="pf-card p-4">
                      <div className="text-pf-muted mb-1.5">Recorded input</div>
                      <div className="text-pf-text">{'{ "query": "RFC 8785 canonical JSON" }'}</div>
                    </div>
                    <div className="pf-card p-4">
                      <div className="text-pf-muted mb-1.5">Verification at step #3</div>
                      <div className="text-pf-verified-text">Digest valid · Previous-hash link intact</div>
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'tamper' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="pf-card border-pf-verified/35 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-pf-verified-text font-semibold">
                      <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                      <span>Original Signed Record — Verified</span>
                    </div>
                    <div className="font-mono text-[11px] text-pf-secondary">
                      output: &ldquo;Approve invoice only after dual review&rdquo;
                    </div>
                    <div className="font-mono text-[11px] text-pf-verified-text">
                      hash: 8a4f2d9b7c1e03a5...e71b4c
                    </div>
                  </div>
                  <div className="pf-card border-pf-failed/40 p-4 space-y-2">
                    <div className="flex items-center gap-2 text-pf-failed-text font-semibold">
                      <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                      <span>Modified Clone — Verification Failed</span>
                    </div>
                    <div className="font-mono text-[11px] text-pf-secondary">
                      output: &ldquo;Auto-approve invoice immediately&rdquo;
                    </div>
                    <div className="font-mono text-[11px] text-pf-failed-text">
                      recomputed: 3d920b1f82aa4c11...904d82 (mismatch)
                    </div>
                  </div>
                </div>
              )}

              {previewTab === 'passport' && (
                <div className="pf-card p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="inline-flex items-center gap-2 text-xs font-medium text-pf-verified-text">
                      <FileBadge2 className="h-4 w-4" aria-hidden="true" />
                      <span>Portable Verification Package · pf-passport-v1</span>
                    </div>
                    <div className="text-base font-semibold text-pf-text">
                      Redacted JSON + Human-Readable Audit Report
                    </div>
                    <div className="text-xs font-mono text-pf-muted">
                      Includes Merkle root, Ed25519 signature metadata, checkpoint reference, and secret redaction.
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onLaunchDemo('passport')}
                    className="pf-btn-secondary px-4 py-2 text-xs whitespace-nowrap shrink-0"
                  >
                    Inspect Passports
                  </button>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Problem Statement & How It Works */}
        <section id="how-it-works" className="border-t border-pf-border bg-pf-surface">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-20 space-y-12">
            <div className="max-w-2xl">
              <h2 className="text-2xl sm:text-3xl font-bold text-pf-text">
                Logs can be edited. Autonomous workflows need proof.
              </h2>
              <p className="mt-3 text-sm sm:text-base text-pf-secondary leading-relaxed">
                Standard observability dashboards store mutable traces. When an agent fails, hallucinates a tool call, or triggers a disputed action, teams need verifiable records of what was actually recorded—not just a log file anyone could overwrite.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {[
                {
                  num: '01.',
                  title: 'Capture canonical events',
                  body: 'Every prompt, plan, tool call, agent handoff, and response is normalized with RFC 8785 canonical JSON and linked by SHA-256 previous-hash pointers.',
                },
                {
                  num: '02.',
                  title: 'Commit and sign runs',
                  body: 'Finalize executions with a domain-separated Merkle root and Ed25519 commitment signature using your configured signing key.',
                },
                {
                  num: '03.',
                  title: 'Replay, verify, and audit',
                  body: 'Step through historical state in Time Machine, export redacted Proof Passports, and verify bundles independently against trusted checkpoints.',
                },
              ].map((step) => (
                <div key={step.num} className="pt-5 border-t border-pf-border space-y-2">
                  <div className="font-mono text-xs text-pf-accent">{step.num}</div>
                  <h3 className="text-base font-semibold text-pf-text">{step.title}</h3>
                  <p className="text-sm text-pf-secondary leading-relaxed">{step.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Capabilities Grid */}
        <section id="features" className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-20 space-y-10">
          <div className="max-w-2xl">
            <h2 className="text-2xl sm:text-3xl font-bold text-pf-text">
              Built for verifiable multi-agent engineering
            </h2>
            <p className="mt-2 text-sm text-pf-secondary">
              Every view runs against real hash-chain verification logic, redaction, and role-scoped access controls.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: GitBranch,
                title: 'Multi-Agent Intelligence Graph',
                desc: 'Explore DAG handoffs, filter failures or tool calls, highlight downstream paths, and inspect canonical hashes.',
                nav: 'inspector' as NavSection,
              },
              {
                icon: History,
                title: 'Execution Time Machine',
                desc: 'Scrub and play back recorded workflow history at 0.5x–4x speed with synced graph state and per-step verification.',
                nav: 'timemachine' as NavSection,
              },
              {
                icon: FlaskConical,
                title: 'Tamper Detection Lab',
                desc: 'Run 7 isolated attacks—including recomputed hash chains—to see exactly what cryptography catches and its trust boundaries.',
                nav: 'tamperlab' as NavSection,
              },
              {
                icon: FileBadge2,
                title: 'Proof Passports & Public Links',
                desc: 'Export redacted JSON packages and Markdown audit reports, verify uploads, or publish revocable summary-only share links.',
                nav: 'passport' as NavSection,
              },
              {
                icon: ShieldAlert,
                title: 'Incident Investigation',
                desc: 'Separates cryptographically confirmed integrity violations from heuristic runtime anomalies with evidence and remediation.',
                nav: 'investigations' as NavSection,
              },
              {
                icon: Lock,
                title: 'Trust Center & Assurance Score',
                desc: 'Transparent 0–100 breakdown across integrity, signatures, completeness, sequence, and identity—never overclaiming AI accuracy.',
                nav: 'trust' as NavSection,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => onLaunchDemo(item.nav)}
                  className="group pf-card p-5 text-left space-y-3 hover:border-pf-border-hover hover:bg-pf-subtle transition-colors"
                >
                  <div className="h-9 w-9 rounded-lg bg-pf-surface border border-pf-border flex items-center justify-center">
                    <Icon className="h-4 w-4 text-pf-accent" aria-hidden="true" />
                  </div>
                  <h3 className="text-sm font-semibold text-pf-text group-hover:text-pf-accent-text">
                    {item.title}
                  </h3>
                  <p className="text-xs text-pf-secondary leading-relaxed">{item.desc}</p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Irys Adapter & Use Cases */}
        <section id="irys" className="border-t border-pf-border bg-pf-surface">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-20 grid grid-cols-1 lg:grid-cols-2 gap-10 items-start">
            <div className="space-y-4">
              <div className="inline-flex items-center gap-2 text-xs font-medium text-pf-warning-text">
                <Layers className="h-4 w-4" aria-hidden="true" />
                <span>Local Blackboard Adapter (No Live Irys Network Connected)</span>
              </div>
              <h2 className="text-2xl font-bold text-pf-text">
                Irys Stateful Swarms Architecture
              </h2>
              <p className="text-sm text-pf-secondary leading-relaxed">
                Because the upstream <span className="font-mono text-pf-text">dl1683/irys-stateful-swarms</span> repository does not ship an official npm or PyPI SDK, ProofFlow includes an honest local blackboard adapter (<span className="font-mono text-pf-text">irys-blackboard-adapter-v1</span>) that converts Research, Analysis, Report Generation, and Verification stages into real SHA-256 hash-chained events.
              </p>
              <button
                type="button"
                onClick={() => onLaunchDemo('irys')}
                className="pf-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs"
              >
                <span>Open Irys Showcase</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div className="pf-card p-6 space-y-4">
              <h3 className="text-sm font-semibold text-pf-text">Real-world use cases</h3>
              <ul className="space-y-3 text-xs text-pf-secondary">
                <li className="pb-3 border-b border-pf-border">
                  <span className="text-pf-text font-medium block mb-0.5">Regulated &amp; compliance workflows</span>
                  Provide auditors with redacted Proof Passports and verifiable timestamps without exposing sensitive prompts.
                </li>
                <li className="pb-3 border-b border-pf-border">
                  <span className="text-pf-text font-medium block mb-0.5">Multi-agent debugging</span>
                  Isolate which agent handoff or external tool call triggered a downstream failure using Time Machine replay.
                </li>
                <li>
                  <span className="text-pf-text font-medium block mb-0.5">Security incident triage</span>
                  Distinguish cryptographically confirmed log tampering from normal latency or runtime failures.
                </li>
              </ul>
            </div>
          </div>
        </section>

        {/* Developer Quick Start */}
        <section id="quickstart" className="max-w-6xl mx-auto px-5 sm:px-8 py-16 sm:py-20 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <h2 className="text-2xl font-bold text-pf-text">Developer quick start</h2>
              <p className="mt-1 text-sm text-pf-secondary">
                Instrument agents via the companion Python SDK or REST ingestion API.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onLaunchDemo('integration')}
              className="pf-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs whitespace-nowrap"
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>API &amp; SDK Docs</span>
            </button>
          </div>

          <div className="pf-card overflow-hidden">
            <div className="px-4 py-2.5 border-b border-pf-border bg-pf-surface flex items-center justify-between text-xs">
              <span className="font-mono text-pf-secondary">quickstart.py</span>
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                className="inline-flex items-center gap-1.5 text-pf-secondary hover:text-pf-text transition-colors"
              >
                {copiedCode ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-pf-verified-text" aria-hidden="true" />
                    <span className="text-pf-verified-text">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy snippet</span>
                  </>
                )}
              </button>
            </div>
            <pre className="p-5 font-mono text-xs text-pf-text overflow-x-auto leading-relaxed bg-pf-code-bg">
              {QUICKSTART_CODE}
            </pre>
          </div>
        </section>

        {/* Open Source & Final CTA */}
        <section className="border-t border-pf-border bg-pf-surface">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-16 text-center space-y-5">
            <h2 className="text-2xl sm:text-3xl font-bold text-pf-text">
              Open-source verifiable AI infrastructure
            </h2>
            <p className="text-sm text-pf-secondary max-w-xl mx-auto leading-relaxed">
              Inspect the canonical hashing engine, Merkle tree verifier, test vectors, and React dashboard directly on GitHub.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => onLaunchDemo('overview')}
                className="pf-btn-primary inline-flex items-center gap-2 px-5 py-2.5 text-sm whitespace-nowrap"
              >
                <span>Launch Demo</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <a
                href="https://github.com/Harikmar2005/ProofFlow"
                target="_blank"
                rel="noreferrer"
                className="pf-btn-secondary inline-flex items-center gap-2 px-5 py-2.5 text-sm whitespace-nowrap"
              >
                <Github className="h-4 w-4" aria-hidden="true" />
                <span>Contribute on GitHub</span>
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-pf-border bg-pf-bg">
        <div className="max-w-6xl mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-pf-muted">
          <div className="flex items-center gap-2">
            <BrandMark className="h-5 w-5" />
            <span className="text-pf-secondary font-medium">ProofFlow</span>
            <span aria-hidden="true">·</span>
            <span>Don&rsquo;t just trust AI. Verify it.</span>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <ThemeSwitcher variant="segmented" />
            <a href="https://github.com/Harikmar2005/ProofFlow" target="_blank" rel="noreferrer" className="hover:text-pf-text">
              GitHub
            </a>
            <button type="button" onClick={() => onLaunchDemo('integration')} className="hover:text-pf-text cursor-pointer">
              Documentation
            </button>
            <button type="button" onClick={() => onLaunchDemo('overview')} className="hover:text-pf-text cursor-pointer">
              Dashboard
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
