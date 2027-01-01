import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileBadge2,
  FileText,
  FlaskConical,
  GitBranch,
  History,
  Info,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark.tsx';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { ThemeSwitcher } from '../components/ui/ThemeSwitcher.tsx';
import { copyToClipboard, formatDuration, formatShortHash } from '../lib/format.ts';
import { buildApiUrl, parseJsonResponse } from '../lib/api-response.ts';
import { useChartTheme } from '../lib/theme.tsx';
import type {
  IncidentRecordDTO,
  ProofPassportDTO,
  ProofPassportVerifyResultDTO,
  TrustScoreDTO,
} from '../shared/types.ts';

type DemoTamperField = 'risk_level' | 'executive_summary' | 'confidence';

interface DemoChainEvent {
  hashVersion: string;
  eventId: string;
  executionRef: string;
  sequenceIndex: number;
  parentEventId: string | null;
  agentId?: string | null;
  agentName: string;
  eventType: string;
  label: string;
  inputPayload: Record<string, unknown>;
  outputPayload: Record<string, unknown>;
  metadata: Record<string, unknown>;
  status: string;
  durationMs: number;
  eventTimestamp: string;
  prevHash: string;
  eventHash: string;
}

interface DemoVerificationDetail {
  eventId: string;
  sequenceIndex: number;
  label: string;
  hashVersion?: string;
  storedPrevHash: string;
  expectedPrevHash: string;
  storedHash: string;
  recomputedHash: string;
  prevLinkValid: boolean;
  digestValid: boolean;
  parentValid: boolean;
  sequenceValid?: boolean;
  uniqueEventId?: boolean;
  executionIdValid?: boolean;
  hashFormatValid?: boolean;
  timestampValid?: boolean;
  issue: string | null;
}

interface DemoVerificationResult {
  status: 'verified' | 'tampered' | 'invalid' | 'empty' | 'unsupported_version';
  totalEventsChecked: number;
  validEventsCount: number;
  firstBrokenEventId: string | null;
  affectedEventIds: string[];
  details: DemoVerificationDetail[];
  summary: string;
}

interface DemoStartResponse {
  executionId: string;
  workflowId: string;
  workflowName: string;
  prompt: string;
  startedAt: string;
  endedAt: string;
  durationMs: number;
  events: DemoChainEvent[];
  merkleRoot: string;
  finalEventHash: string;
  signingKeyId: string;
  signingKeyTrust: 'trusted_registry' | 'ephemeral_demo_key' | 'none';
  signatureValid: boolean;
  verification: DemoVerificationResult;
  trustScore: TrustScoreDTO | null;
  passport: ProofPassportDTO | null;
  checkpoint: {
    checkId: string;
    recordedAt: string;
    merkleRoot: string;
    finalEventHash: string;
  };
  irysIntegration: {
    mode: 'local_adapter';
    liveIrysNetworkConnected: false;
    adapterVersion: string;
    referenceRepo: string;
    note: string;
  };
}

interface DemoTamperResponse {
  result: {
    isolatedCloneOnly: true;
    originalDatabaseModified: false;
    fieldChanged: DemoTamperField;
    fieldLabel: string;
    tamperedEventId: string;
    tamperedAgentName: string;
    beforeValue: string;
    afterValue: string;
    originalEvent: DemoChainEvent;
    modifiedEvent: DemoChainEvent;
    originalHash: string;
    recomputedHash: string;
    originalVerification: DemoVerificationResult;
    tamperedVerification: DemoVerificationResult;
    signatureVerification: {
      valid: boolean;
      reason: string | null;
      originalMerkleRoot: string | null;
      recomputedMerkleRoot: string;
    };
    affectedEventIds: string[];
    downstreamEventIds: string[];
    incidents: IncidentRecordDTO[];
    plainEnglishSummary: string;
  };
}

interface DemoVerifyPassportResponse {
  result: ProofPassportVerifyResultDTO;
  signingKeyTrust: 'trusted_registry' | 'ephemeral_demo_key' | 'none';
}

interface AgentNodeData extends Record<string, unknown> {
  stepNumber: number;
  title: string;
  subtitle: string;
  state: 'pending' | 'active' | 'completed' | 'tampered';
  durationLabel: string;
  eventCount: number;
  hashPreview: string | null;
}

const DEMO_STAGES = [
  { id: 0, short: 'Start', title: 'Start Workflow', targetSec: 20, interactive: true },
  { id: 1, short: 'Execute', title: 'Live Multi-Agent Execution', targetSec: 25, interactive: false },
  { id: 2, short: 'Verify', title: 'Cryptographic Verification', targetSec: 25, interactive: true },
  { id: 3, short: 'Time Machine', title: 'Execution Time Machine', targetSec: 25, interactive: false },
  { id: 4, short: 'Tamper', title: 'Simulate Integrity Violation', targetSec: 30, interactive: true },
  { id: 5, short: 'Incident', title: 'Incident Investigation', targetSec: 25, interactive: true },
  { id: 6, short: 'Passport', title: 'Proof Passport', targetSec: 25, interactive: true },
  { id: 7, short: 'Summary', title: 'Demo Complete', targetSec: 15, interactive: true },
] as const;

const TOTAL_TARGET_SEC = 180;
const GITHUB_URL = 'https://github.com/Harikmar2005/ProofFlow';

const PRESET_TOPICS = [
  'Assess deployment readiness and auditability risks for an autonomous enterprise AI vendor-review workflow',
  'Evaluate compliance logging controls for an automated financial credit-underwriting agent swarm',
  'Audit decision traceability requirements for a multi-agent clinical triage assistance pipeline',
];

const PIPELINE_AGENTS = [
  {
    id: 'agent-hdemo-research',
    title: 'Research Agent',
    subtitle: 'Collects structured findings from approved sources',
    x: 0,
    y: 40,
  },
  {
    id: 'agent-hdemo-analysis',
    title: 'Analysis Agent',
    subtitle: 'Evaluates findings and scores operational risks',
    x: 280,
    y: 40,
  },
  {
    id: 'agent-hdemo-report',
    title: 'Report Generation Agent',
    subtitle: 'Produces executive report and recommendation',
    x: 560,
    y: 40,
  },
  {
    id: 'agent-hdemo-verifier',
    title: 'ProofFlow Verification Engine',
    subtitle: 'Checks SHA-256 chain, Merkle root & Ed25519',
    x: 840,
    y: 40,
  },
] as const;

const TAMPER_FIELD_OPTIONS: Array<{
  id: DemoTamperField;
  label: string;
  description: string;
  target: string;
}> = [
  {
    id: 'risk_level',
    label: 'Risk Level & Approval Gate',
    description: 'Mutates MEDIUM / dual_review_required to LOW / auto_approved inside an isolated clone.',
    target: 'Analysis Agent (Step #4)',
  },
  {
    id: 'executive_summary',
    label: 'Executive Report Summary',
    description: 'Rewrites the final recommendation to claim zero human review is required.',
    target: 'Report Generation Agent (Step #6)',
  },
  {
    id: 'confidence',
    label: 'Analysis Confidence Score',
    description: 'Artificially boosts confidence to 0.99 while reducing risk_score to 0.02.',
    target: 'Analysis Agent (Step #4)',
  },
];

function PipelineAgentNode({ data }: NodeProps<Node<AgentNodeData>>) {
  const tone =
    data.state === 'completed'
      ? 'border-pf-verified/60 bg-pf-card pf-shadow-card'
      : data.state === 'active'
        ? 'border-pf-accent bg-pf-nav-active pf-shadow-elevated ring-2 ring-pf-accent/25'
        : data.state === 'tampered'
          ? 'border-pf-failed bg-pf-failed-bg pf-shadow-elevated'
          : 'border-pf-border bg-pf-surface/70 opacity-85';

  const badgeTone =
    data.state === 'completed'
      ? 'bg-pf-verified-bg text-pf-verified-text'
      : data.state === 'active'
        ? 'bg-pf-running-bg text-pf-running-text'
        : data.state === 'tampered'
          ? 'bg-pf-failed-bg text-pf-failed-text'
          : 'bg-pf-card text-pf-muted border border-pf-border';

  const stateLabel =
    data.state === 'completed'
      ? 'Completed'
      : data.state === 'active'
        ? 'Active'
        : data.state === 'tampered'
          ? 'Violated'
          : 'Waiting';

  return (
    <div className={`w-[228px] rounded-xl border p-3.5 transition-all duration-200 ${tone}`}>
      <Handle
        type="target"
        position={Position.Left}
        className="!h-2.5 !w-2.5 !bg-pf-accent !border-2 !border-pf-card"
      />
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-pf-muted">
          Component 0{data.stepNumber}
        </span>
        <span
          className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${badgeTone}`}
        >
          {data.state === 'completed' && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
          {data.state === 'active' && (
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
          )}
          {data.state === 'tampered' && <ShieldAlert className="h-3 w-3" aria-hidden="true" />}
          {stateLabel}
        </span>
      </div>
      <div className="text-[13px] font-semibold text-pf-text leading-snug">{data.title}</div>
      <p className="mt-1 text-[11px] text-pf-secondary leading-snug">{data.subtitle}</p>
      <div className="mt-3 pt-2.5 border-t border-pf-border/80 flex items-center justify-between text-[10px] font-mono text-pf-muted">
        <span>{data.eventCount} evt(s)</span>
        <span>{data.durationLabel}</span>
      </div>
      {data.hashPreview && (
        <div className="mt-1.5 rounded bg-pf-code-bg border border-pf-border px-2 py-1 font-mono text-[10px] text-pf-code-text truncate">
          {data.hashPreview}
        </div>
      )}
      <Handle
        type="source"
        position={Position.Right}
        className="!h-2.5 !w-2.5 !bg-pf-accent !border-2 !border-pf-card"
      />
    </div>
  );
}

const NODE_TYPES = { pipelineAgent: PipelineAgentNode };

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(buildApiUrl(url), { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface HackathonDemoViewProps {
  wsConnected: boolean;
  onExitDemo: () => void;
  onExploreDashboard: () => void;
  onOpenIntegrity: (executionId: string) => void;
  onDataChanged: () => void;
}

export function HackathonDemoView({
  wsConnected,
  onExitDemo,
  onExploreDashboard,
  onOpenIntegrity,
  onDataChanged,
}: HackathonDemoViewProps) {
  const chartTheme = useChartTheme();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const startingRef = useRef(false);

  const [stage, setStage] = useState(0);
  const [topic, setTopic] = useState(PRESET_TOPICS[0]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [autoAdvance, setAutoAdvance] = useState(false);

  // Real backend execution state
  const [demoData, setDemoData] = useState<DemoStartResponse | null>(null);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const [pollingStatus, setPollingStatus] = useState<'idle' | 'synced' | 'fallback'>('idle');

  // Stage 2 progressive event reveal
  const [revealedCount, setRevealedCount] = useState(0);
  const [execPaused, setExecPaused] = useState(false);

  // Stage 3 event inspector selection
  const [inspectedEventIndex, setInspectedEventIndex] = useState(0);

  // Stage 4 Time Machine playback state
  const [playbackIndex, setPlaybackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);

  // Stage 5 isolated tamper simulation state
  const [tamperField, setTamperField] = useState<DemoTamperField>('risk_level');
  const [tampering, setTampering] = useState(false);
  const [tamperError, setTamperError] = useState<string | null>(null);
  const [tamperResult, setTamperResult] = useState<DemoTamperResponse['result'] | null>(null);

  // Stage 7 Proof Passport verification & actions state
  const [verifyingPassport, setVerifyingPassport] = useState(false);
  const [passportVerifyResult, setPassportVerifyResult] =
    useState<DemoVerifyPassportResponse | null>(null);
  const [passportError, setPassportError] = useState<string | null>(null);
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);
  const [downloadingReport, setDownloadingReport] = useState(false);

  const totalEvents = demoData?.events.length ?? 0;
  const activeStageMeta = DEMO_STAGES[stage];

  // Track elapsed demo presentation timer once launched (stops on completion screen)
  useEffect(() => {
    if (!demoData || stage === 7) return;
    const id = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(id);
  }, [demoData, stage]);

  // Listen to native fullscreen state changes
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  // Poll state fallback when WS is not connected
  useEffect(() => {
    if (!demoData || wsConnected || stage !== 1) {
      if (wsConnected && demoData) setPollingStatus('synced');
      return;
    }
    setPollingStatus('fallback');
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetchWithTimeout(
          `/api/v1/hackathon-demo/${encodeURIComponent(demoData.executionId)}/state`,
          {},
          8000,
        );
        if (!res.ok || cancelled) return;
        const json = await parseJsonResponse<{
          events?: DemoStartResponse['events'];
          verification?: DemoStartResponse['verification'];
          trustScore?: DemoStartResponse['trustScore'];
          passport?: DemoStartResponse['passport'];
        }>(res, 'Failed to poll demo state');
        const nextEvents = json.events;
        if (Array.isArray(nextEvents) && nextEvents.length > 0 && !cancelled) {
          setDemoData((prev) =>
            prev
              ? {
                  ...prev,
                  events: nextEvents,
                  verification: json.verification ?? prev.verification,
                  trustScore: json.trustScore ?? prev.trustScore,
                  passport: json.passport ?? prev.passport,
                }
              : prev,
          );
        }
      } catch {
        // Keep previously loaded verified snapshot on transient polling failure
      }
    };
    const timer = setInterval(() => void poll(), 4000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [demoData?.executionId, wsConnected, stage]);

  // Stage 2 progressive event reveal animation (~0.85s per event)
  useEffect(() => {
    if (stage !== 1 || !demoData || execPaused) return;
    if (revealedCount >= demoData.events.length) {
      if (autoAdvance) {
        const advanceTimer = setTimeout(() => setStage(2), 1800);
        return () => clearTimeout(advanceTimer);
      }
      return;
    }
    const timer = setTimeout(() => {
      setRevealedCount((prev) => Math.min(demoData.events.length, prev + 1));
    }, 850);
    return () => clearTimeout(timer);
  }, [stage, demoData, execPaused, revealedCount, autoAdvance]);

  // Stage 4 Time Machine playback loop (~2.4s base per step -> ~16.8s total at 1x)
  useEffect(() => {
    if (stage !== 3 || !demoData || !isPlaying) return;
    if (playbackIndex >= demoData.events.length - 1) {
      setIsPlaying(false);
      if (autoAdvance) {
        const advanceTimer = setTimeout(() => setStage(4), 1600);
        return () => clearTimeout(advanceTimer);
      }
      return;
    }
    const delayMs = Math.max(550, Math.round(2400 / playbackSpeed));
    const timer = setTimeout(() => {
      setPlaybackIndex((prev) => Math.min(demoData.events.length - 1, prev + 1));
    }, delayMs);
    return () => clearTimeout(timer);
  }, [stage, demoData, isPlaying, playbackIndex, playbackSpeed, autoAdvance]);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // Browser may block fullscreen inside restricted iframes; ignore cleanly
    }
  }, []);

  const handleLaunchWorkflow = useCallback(async () => {
    if (startingRef.current || launching) return;
    startingRef.current = true;
    setLaunching(true);
    setLaunchError(null);
    setTamperResult(null);
    setTamperError(null);
    setPassportVerifyResult(null);
    setPassportError(null);
    setPlaybackIndex(0);
    setInspectedEventIndex(0);
    setRevealedCount(1);
    setExecPaused(false);

    try {
      const res = await fetchWithTimeout(
        '/api/v1/hackathon-demo/start',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ topic: topic.trim() || undefined }),
        },
        15000,
      );
      const json = await parseJsonResponse<DemoStartResponse>(
        res,
        'Failed to launch demo workflow',
      );
      setDemoData(json);
      setElapsedSec(0);
      setStage(1);
      onDataChanged();
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Request timed out while starting the demo workflow. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to start demo workflow.';
      setLaunchError(msg);
    } finally {
      setLaunching(false);
      startingRef.current = false;
    }
  }, [launching, topic, onDataChanged]);

  const handleSimulateTamper = useCallback(async () => {
    if (!demoData || tampering) return;
    setTampering(true);
    setTamperError(null);
    try {
      const res = await fetchWithTimeout(
        `/api/v1/hackathon-demo/${encodeURIComponent(demoData.executionId)}/tamper`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ field: tamperField }),
        },
        15000,
      );
      const json = await parseJsonResponse<DemoTamperResponse>(
        res,
        'Failed to run isolated tamper simulation',
      );
      setTamperResult(json.result);
    } catch (err) {
      setTamperError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Tamper verification request timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to run isolated tamper simulation.',
      );
    } finally {
      setTampering(false);
    }
  }, [demoData, tamperField, tampering]);

  const handleVerifyPassport = useCallback(async () => {
    if (!demoData?.passport || verifyingPassport) return;
    setVerifyingPassport(true);
    setPassportError(null);
    try {
      const res = await fetchWithTimeout(
        `/api/v1/hackathon-demo/${encodeURIComponent(demoData.executionId)}/verify-passport`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passport: demoData.passport }),
        },
        15000,
      );
      const json = await parseJsonResponse<DemoVerifyPassportResponse>(
        res,
        'Failed to independently verify Proof Passport',
      );
      setPassportVerifyResult(json);
    } catch (err) {
      setPassportError(
        err instanceof DOMException && err.name === 'AbortError'
          ? 'Passport verification timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Unable to verify Proof Passport.',
      );
    } finally {
      setVerifyingPassport(false);
    }
  }, [demoData, verifyingPassport]);

  const handleDownloadPassportJson = useCallback(() => {
    if (!demoData?.passport) return;
    const blob = new Blob([JSON.stringify(demoData.passport, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proofflow-passport-${demoData.executionId}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [demoData]);

  const handleDownloadMarkdownReport = useCallback(async () => {
    if (!demoData || downloadingReport) return;
    setDownloadingReport(true);
    setPassportError(null);
    try {
      const res = await fetchWithTimeout(
        `/api/v1/hackathon-demo/${encodeURIComponent(demoData.executionId)}/passport/report`,
        {},
        15000,
      );
      if (!res.ok) {
        throw new Error('Failed to generate audit report.');
      }
      const md = await res.text();
      const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `proofflow-audit-report-${demoData.executionId}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setPassportError(err instanceof Error ? err.message : 'Unable to export Markdown report.');
    } finally {
      setDownloadingReport(false);
    }
  }, [demoData, downloadingReport]);

  const handleCopyFingerprint = useCallback(async () => {
    const fingerprint = demoData?.merkleRoot || demoData?.finalEventHash;
    if (!fingerprint) return;
    const ok = await copyToClipboard(fingerprint);
    if (ok) {
      setCopiedFingerprint(true);
      setTimeout(() => setCopiedFingerprint(false), 1800);
    }
  }, [demoData]);

  const handleResetDemo = useCallback(async () => {
    if (resetting) return;
    setResetting(true);
    const execIdToRemove = demoData?.executionId;
    try {
      if (execIdToRemove) {
        await fetchWithTimeout(
          `/api/v1/hackathon-demo/${encodeURIComponent(execIdToRemove)}/reset`,
          { method: 'POST' },
          10000,
        );
      }
    } catch {
      // Proceed resetting UI state even if server already purged the demo run
    } finally {
      setDemoData(null);
      setStage(0);
      setElapsedSec(0);
      setRevealedCount(0);
      setExecPaused(false);
      setPlaybackIndex(0);
      setIsPlaying(false);
      setInspectedEventIndex(0);
      setTamperResult(null);
      setTamperError(null);
      setLaunchError(null);
      setPassportVerifyResult(null);
      setPassportError(null);
      setAutoAdvance(false);
      setResetting(false);
      onDataChanged();
    }
  }, [demoData, resetting, onDataChanged]);

  const goToStage = useCallback(
    (nextStage: number) => {
      if (nextStage < 0 || nextStage >= DEMO_STAGES.length) return;
      if (nextStage > 0 && !demoData) return;
      setStage(nextStage);
      if (nextStage === 1 && demoData && revealedCount === 0) {
        setRevealedCount(1);
      }
      if (nextStage === 3 && demoData) {
        setPlaybackIndex(0);
        setIsPlaying(true);
      } else {
        setIsPlaying(false);
      }
    },
    [demoData, revealedCount],
  );

  // Presentation keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (inInput) return;

      if (e.key === 'ArrowRight' && stage < DEMO_STAGES.length - 1 && (stage === 0 ? Boolean(demoData) : true)) {
        e.preventDefault();
        goToStage(stage + 1);
      } else if (e.key === 'ArrowLeft' && stage > 0) {
        e.preventDefault();
        goToStage(stage - 1);
      } else if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === ' ') {
        if (stage === 3 && demoData) {
          e.preventDefault();
          setIsPlaying((p) => !p);
        } else if (stage === 1 && demoData) {
          e.preventDefault();
          setExecPaused((p) => !p);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [stage, demoData, goToStage, toggleFullscreen]);

  // Build React Flow graph for Stage 2 (Live Execution) and Stage 4 (Time Machine)
  const visibleEvents = useMemo(() => {
    if (!demoData) return [];
    if (stage === 1) return demoData.events.slice(0, revealedCount);
    if (stage === 3) return demoData.events.slice(0, playbackIndex + 1);
    return demoData.events;
  }, [demoData, stage, revealedCount, playbackIndex]);

  const { graphNodes, graphEdges } = useMemo(() => {
    const activeEvent =
      stage === 3 && demoData
        ? demoData.events[playbackIndex]
        : stage === 1 && demoData && revealedCount > 0 && revealedCount < demoData.events.length
          ? demoData.events[revealedCount - 1]
          : null;

    const nodes: Node<AgentNodeData>[] = PIPELINE_AGENTS.map((agent, idx) => {
      const matchingVisible = visibleEvents.filter((e) => e.agentId === agent.id);
      const isActive = activeEvent?.agentId === agent.id;
      const allDone =
        stage === 1
          ? matchingVisible.length > 0 && revealedCount >= (demoData?.events.length ?? 99)
          : false;
      const hasCompletedLater =
        matchingVisible.length > 0 &&
        activeEvent != null &&
        PIPELINE_AGENTS.findIndex((a) => a.id === activeEvent.agentId) > idx;

      let state: AgentNodeData['state'] = 'pending';
      if (isActive) {
        state = 'active';
      } else if (allDone || hasCompletedLater || (stage === 3 && matchingVisible.length > 0 && !isActive)) {
        state = 'completed';
      } else if (matchingVisible.length > 0) {
        state = 'completed';
      }

      const lastEv = matchingVisible[matchingVisible.length - 1];
      const totalDur = matchingVisible.reduce((acc, e) => acc + (e.durationMs || 0), 0);

      return {
        id: agent.id,
        type: 'pipelineAgent',
        position: { x: agent.x, y: agent.y },
        draggable: false,
        selectable: false,
        data: {
          stepNumber: idx + 1,
          title: agent.title,
          subtitle: agent.subtitle,
          state,
          durationLabel: totalDur > 0 ? formatDuration(totalDur) : '—',
          eventCount: matchingVisible.length,
          hashPreview: lastEv ? formatShortHash(lastEv.eventHash, 8, 6) : null,
        },
      };
    });

    const edgeLabels = ['4 findings', 'Risk: MEDIUM (0.42)', 'Chain + Merkle'];
    const edges: Edge[] = [0, 1, 2].map((i) => {
      const src = PIPELINE_AGENTS[i].id;
      const dst = PIPELINE_AGENTS[i + 1].id;
      const dstReached = visibleEvents.some((e) => e.agentId === dst);
      const activeToDst = activeEvent?.agentId === dst;
      return {
        id: `edge-${src}-${dst}`,
        source: src,
        target: dst,
        label: edgeLabels[i],
        animated: activeToDst || (stage === 1 && !dstReached && visibleEvents.some((e) => e.agentId === src)),
        markerEnd: {
          type: MarkerType.ArrowClosed,
          color: dstReached ? chartTheme.edgeAccent : chartTheme.edgeDefault,
        },
        style: {
          stroke: dstReached ? chartTheme.edgeAccent : chartTheme.edgeDefault,
          strokeWidth: dstReached ? 2.25 : 1.5,
        },
        labelBgStyle: {
          fill: chartTheme.edgeLabelBg,
          stroke: chartTheme.tooltipBorder,
        },
        labelStyle: {
          fill: chartTheme.edgeLabelText,
          fontSize: 10,
          fontWeight: 600,
        },
      };
    });

    return { graphNodes: nodes, graphEdges: edges };
  }, [visibleEvents, stage, demoData, revealedCount, playbackIndex, chartTheme]);

  const activePlaybackEvent = demoData?.events[playbackIndex] ?? null;
  const inspectedEvent = demoData?.events[inspectedEventIndex] ?? null;
  const tamperDetected =
    tamperResult != null && tamperResult.tamperedVerification.status !== 'verified';
  const originalVerified = demoData?.verification.status === 'verified';

  const stage3Checks = useMemo(() => {
    if (!demoData) return [];
    const details = demoData.verification.details;
    const allSeqValid = details.every((d) => d.sequenceValid !== false && d.parentValid);
    const allComplete = details.every(
      (d) =>
        d.hashFormatValid !== false &&
        d.executionIdValid !== false &&
        d.uniqueEventId !== false &&
        d.timestampValid !== false,
    );
    const hashChainOk = demoData.verification.status === 'verified';

    return [
      {
        label: 'Total Events Checked',
        value: `${demoData.verification.validEventsCount} / ${demoData.verification.totalEventsChecked}`,
        passed: demoData.verification.validEventsCount === demoData.verification.totalEventsChecked,
        detail: 'All recorded pf-ev-v2 events checked end-to-end.',
      },
      {
        label: 'Hash-Chain Integrity',
        value: hashChainOk ? 'Valid' : 'Failed',
        passed: hashChainOk,
        detail: 'RFC 8785 canonical JSON + SHA-256 previous-hash linkage.',
      },
      {
        label: 'Ed25519 Signature',
        value: demoData.signatureValid ? 'Valid' : 'Invalid',
        passed: demoData.signatureValid,
        detail:
          demoData.signingKeyTrust === 'trusted_registry'
            ? `Signed by trusted registry key ${demoData.signingKeyId}`
            : `Signed by ephemeral demo key ${demoData.signingKeyId} (configure PROOFFLOW_SIGNING_PRIVATE_KEY for persistent identity)`,
      },
      {
        label: 'Record Completeness',
        value: allComplete ? 'Complete' : 'Incomplete',
        passed: allComplete,
        detail: 'Required IDs, timestamps, execution refs, and SHA-256 formats present.',
      },
      {
        label: 'Sequence Consistency',
        value: allSeqValid ? 'Consistent' : 'Broken',
        passed: allSeqValid,
        detail: 'Contiguous 0..N ordering and intact parent event pointers.',
      },
      {
        label: 'Checkpoint Status',
        value: demoData.checkpoint ? 'Pinned (Local)' : 'Unavailable',
        passed: Boolean(demoData.checkpoint),
        detail: `Merkle root stored in local checkpoint ${demoData.checkpoint?.checkId ?? '—'}.`,
      },
    ];
  }, [demoData]);

  return (
    <div
      ref={containerRef}
      className="min-h-screen bg-pf-bg text-pf-text flex flex-col"
    >
      {/* Top Presentation Bar */}
      <header className="sticky top-0 z-40 h-15 px-4 sm:px-6 bg-pf-header/95 backdrop-blur border-b border-pf-border flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <BrandMark className="h-7 w-7 shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-semibold tracking-tight font-display text-pf-text">
                ProofFlow
              </span>
              <span className="hidden sm:inline text-pf-border-hover">/</span>
              <span className="hidden sm:inline text-xs font-semibold text-pf-accent-text whitespace-nowrap">
                Hackathon Demo Mode
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-pf-muted truncate">
              <span
                className="inline-block h-1.5 w-1.5 rounded-full bg-pf-warning shrink-0"
                aria-hidden="true"
              />
              <span className="truncate">
                Local Demo Mode · Deterministic Irys Adapter (No Live Irys Network)
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Elapsed / Target Timer */}
          <div
            className="hidden md:inline-flex items-center gap-1.5 rounded-lg border border-pf-border bg-pf-surface px-2.5 py-1.5 font-mono text-xs text-pf-secondary tabular-nums"
            title="Elapsed presentation time vs 3-minute hackathon target"
          >
            <Clock className="h-3.5 w-3.5 text-pf-muted" aria-hidden="true" />
            <span className="font-semibold text-pf-text">{formatTimer(elapsedSec)}</span>
            <span className="text-pf-muted">/ {formatTimer(TOTAL_TARGET_SEC)}</span>
          </div>

          <ThemeSwitcher variant="menu" />

          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen presentation mode'}
            title="Fullscreen (F)"
            className="p-2 rounded-lg border border-pf-border bg-pf-card text-pf-secondary hover:text-pf-text hover:bg-pf-surface transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleResetDemo()}
            disabled={resetting}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-secondary hover:text-pf-text hover:bg-pf-surface transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${resetting ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Reset</span>
          </button>

          <button
            type="button"
            onClick={onExitDemo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface transition-colors cursor-pointer"
          >
            <span>Exit Demo</span>
          </button>
        </div>
      </header>

      {/* Stepper Progress Bar */}
      <div className="border-b border-pf-border bg-pf-card px-4 sm:px-6 py-2.5">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-4 overflow-x-auto">
          <ol className="flex items-center gap-1.5 min-w-max" aria-label="Demo stages">
            {DEMO_STAGES.map((s, idx) => {
              const isCurrent = idx === stage;
              const isDone = idx < stage && Boolean(demoData);
              const disabled = idx > 0 && !demoData;
              return (
                <li key={s.id} className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => goToStage(idx)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      isCurrent
                        ? 'bg-pf-nav-active text-pf-accent-text border border-pf-accent/35'
                        : isDone
                          ? 'bg-pf-verified-bg/70 text-pf-verified-text border border-pf-verified/25 hover:bg-pf-verified-bg'
                          : 'bg-pf-surface text-pf-muted border border-transparent hover:text-pf-text'
                    } ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <span className="font-mono text-[10px] font-semibold">
                        {idx < 7 ? idx + 1 : '✓'}
                      </span>
                    )}
                    <span>{s.short}</span>
                  </button>
                  {idx < DEMO_STAGES.length - 1 && (
                    <span className="h-px w-3 bg-pf-border" aria-hidden="true" />
                  )}
                </li>
              );
            })}
          </ol>
          <div className="hidden xl:flex items-center gap-2 text-[11px] text-pf-muted shrink-0">
            <kbd className="font-mono border border-pf-border bg-pf-surface rounded px-1.5 py-0.5">← →</kbd>
            <span>navigate</span>
            <kbd className="font-mono border border-pf-border bg-pf-surface rounded px-1.5 py-0.5">Space</kbd>
            <span>play/pause</span>
            <kbd className="font-mono border border-pf-border bg-pf-surface rounded px-1.5 py-0.5">F</kbd>
            <span>fullscreen</span>
          </div>
        </div>
      </div>

      {/* Main Stage Body */}
      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 lg:py-8 pf-page-enter">
        {/* STAGE 1: Start the Workflow */}
        {stage === 0 && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-pf-border bg-pf-card p-6 sm:p-8 lg:p-10 pf-shadow-card">
              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span className="inline-flex items-center gap-1.5 rounded-md border border-pf-accent/30 bg-pf-nav-active px-2.5 py-1 text-xs font-semibold text-pf-accent-text">
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  Irys Hackathon – Hack2skill
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-md border border-pf-border bg-pf-surface px-2.5 py-1 text-xs font-medium text-pf-secondary">
                  3-Minute Interactive Demo
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-md border border-pf-warning/35 bg-pf-warning-bg px-2.5 py-1 text-xs font-medium text-pf-warning-text">
                  <Layers className="h-3.5 w-3.5" aria-hidden="true" />
                  Local Adapter Mode
                </span>
              </div>

              <h1 className="font-display text-3xl sm:text-4xl lg:text-[42px] font-semibold tracking-tight text-pf-text leading-[1.12] max-w-4xl">
                Autonomous AI workflows make decisions every second. Can you prove what actually happened?
              </h1>
              <p className="mt-4 text-base sm:text-lg text-pf-secondary max-w-3xl leading-relaxed">
                Launch an isolated <strong className="text-pf-text font-semibold">Enterprise AI Research and Risk Analysis</strong>{' '}
                workflow across four verified components, watch every handoff hash-chain in real time, tamper with an
                isolated copy, inspect the resulting incident, and export a verifiable Proof Passport.
              </p>

              {/* 4-Component Pipeline Preview */}
              <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {PIPELINE_AGENTS.map((agent, idx) => (
                  <div
                    key={agent.id}
                    className="rounded-xl border border-pf-border bg-pf-surface p-4 flex flex-col justify-between"
                  >
                    <div>
                      <div className="font-mono text-[11px] font-semibold text-pf-accent-text mb-1">
                        0{idx + 1} · {idx < 3 ? 'Agent' : 'Verifier'}
                      </div>
                      <div className="text-sm font-semibold text-pf-text">{agent.title}</div>
                      <p className="mt-1 text-xs text-pf-secondary leading-relaxed">
                        {agent.subtitle}
                      </p>
                    </div>
                  </div>
                ))}
              </div>

              {/* Topic & Launch */}
              <div className="mt-7 grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                <div className="lg:col-span-2 space-y-3">
                  <label
                    htmlFor="demo-topic"
                    className="block text-xs font-semibold uppercase tracking-wide text-pf-secondary"
                  >
                    Analysis Scenario Prompt
                  </label>
                  <textarea
                    id="demo-topic"
                    rows={2}
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    className="w-full pf-input px-3.5 py-2.5 text-sm text-pf-text resize-none"
                    placeholder="Enter a risk analysis scenario..."
                  />
                  <div className="flex flex-wrap gap-2">
                    {PRESET_TOPICS.map((preset, i) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setTopic(preset)}
                        className={`text-[11px] px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                          topic === preset
                            ? 'border-pf-accent/40 bg-pf-nav-active text-pf-accent-text font-medium'
                            : 'border-pf-border bg-pf-surface text-pf-secondary hover:text-pf-text'
                        }`}
                      >
                        Preset {i + 1}: {i === 0 ? 'Vendor Review' : i === 1 ? 'Credit Swarm' : 'Clinical Triage'}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-xl border border-pf-border bg-pf-surface p-4 space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-pf-secondary">
                    Approved Sample Sources
                  </div>
                  <ul className="space-y-1.5 text-xs text-pf-secondary">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-pf-verified shrink-0" aria-hidden="true" />
                      EU AI Act Article 12 (Record-Keeping)
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-pf-verified shrink-0" aria-hidden="true" />
                      NIST AI RMF 1.0 (GOVERN / MEASURE)
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-pf-verified shrink-0" aria-hidden="true" />
                      RFC 8785 (Canonical JSON / JCS)
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="h-3.5 w-3.5 text-pf-verified shrink-0" aria-hidden="true" />
                      RFC 8032 (Ed25519 Signatures)
                    </li>
                  </ul>
                </div>
              </div>

              {launchError && (
                <div
                  role="alert"
                  className="mt-5 rounded-xl border border-pf-failed/40 bg-pf-failed-bg px-4 py-3 text-sm text-pf-failed-text flex items-center justify-between gap-3"
                >
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                    {launchError}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleLaunchWorkflow()}
                    className="text-xs font-semibold underline cursor-pointer shrink-0"
                  >
                    Retry
                  </button>
                </div>
              )}

              <div className="mt-7 flex flex-wrap items-center justify-between gap-4 pt-5 border-t border-pf-border">
                <div className="flex items-start gap-2.5 text-xs text-pf-secondary max-w-2xl">
                  <Info className="h-4 w-4 text-pf-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <span>
                    Honest integration note: Upstream{' '}
                    <code className="font-mono text-pf-text">dl1683/irys-stateful-swarms</code> has no published
                    npm/PyPI SDK. This demo runs deterministically via the local{' '}
                    <code className="font-mono text-pf-text">irys-blackboard-adapter-v1</code> with{' '}
                    <strong className="text-pf-text">real</strong> RFC 8785 canonical hashing, Merkle roots, and Ed25519
                    signing.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLaunchWorkflow()}
                  disabled={launching}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold pf-btn-primary disabled:opacity-60 cursor-pointer shrink-0"
                >
                  {launching ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Launching Workflow…</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>Launch Workflow</span>
                    </>
                  )}
                </button>
              </div>
            </section>
          </div>
        )}

        {/* STAGE 2: Live Multi-Agent Execution */}
        {stage === 1 && demoData && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1">
                  Stage 2 of 7 · Live Multi-Agent Execution
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-pf-text">
                  {demoData.workflowName}
                </h2>
                <p className="mt-1 text-sm text-pf-secondary">
                  Execution ID:{' '}
                  <code className="font-mono text-pf-text font-semibold">{demoData.executionId}</code> ·{' '}
                  {revealedCount} of {totalEvents} hash-chained events revealed
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                    wsConnected
                      ? 'border-pf-verified/30 bg-pf-verified-bg text-pf-verified-text'
                      : 'border-pf-border bg-pf-surface text-pf-secondary'
                  }`}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${wsConnected ? 'bg-pf-verified' : 'bg-pf-warning'}`}
                    aria-hidden="true"
                  />
                  {wsConnected
                    ? 'WebSocket live'
                    : pollingStatus === 'fallback'
                      ? 'Polling fallback active'
                      : 'Snapshot synced'}
                </span>
                <button
                  type="button"
                  onClick={() => setExecPaused((p) => !p)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
                >
                  {execPaused ? <Play className="h-3.5 w-3.5" aria-hidden="true" /> : <Pause className="h-3.5 w-3.5" aria-hidden="true" />}
                  {execPaused ? 'Resume' : 'Pause'}
                </button>
                {revealedCount < totalEvents && (
                  <button
                    type="button"
                    onClick={() => setRevealedCount(totalEvents)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
                  >
                    Reveal All Now
                  </button>
                )}
              </div>
            </div>

            {/* React Flow Multi-Agent Graph */}
            <div className="rounded-2xl border border-pf-border bg-pf-card overflow-hidden pf-shadow-card">
              <div className="px-4 py-2.5 border-b border-pf-border bg-pf-surface flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-2 font-semibold text-pf-text">
                  <GitBranch className="h-3.5 w-3.5 text-pf-accent" aria-hidden="true" />
                  Intelligence Graph (Live Handoffs)
                </span>
                <span className="font-mono text-pf-muted">
                  Adapter: {demoData.irysIntegration.adapterVersion} · Live Irys Network: No
                </span>
              </div>
              <div className="h-[290px] w-full" style={{ backgroundColor: chartTheme.canvasBg }}>
                <ReactFlow
                  nodes={graphNodes}
                  edges={graphEdges}
                  nodeTypes={NODE_TYPES}
                  fitView
                  fitViewOptions={{ padding: 0.2 }}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  elementsSelectable={false}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={18} size={1} color={chartTheme.canvasDot} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>
            </div>

            {/* Live Event Feed */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {visibleEvents.map((ev) => (
                <article
                  key={ev.eventId}
                  className="rounded-xl border border-pf-border bg-pf-card p-4 pf-shadow-card"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-semibold text-pf-accent-text">
                          #{ev.sequenceIndex + 1}
                        </span>
                        <span className="text-xs font-semibold text-pf-text">{ev.agentName}</span>
                        <span className="rounded bg-pf-surface border border-pf-border px-1.5 py-0.5 font-mono text-[10px] text-pf-secondary">
                          {ev.eventType}
                        </span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-pf-text">{ev.label}</h3>
                    </div>
                    <span className="font-mono text-[11px] text-pf-muted shrink-0">
                      {formatDuration(ev.durationMs)}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-pf-secondary leading-relaxed">
                    {String(ev.outputPayload.summary ?? '')}
                  </p>
                  <div className="mt-3">
                    <HashDisplay value={ev.eventHash} truncate startChars={14} endChars={10} tone="accent" />
                  </div>
                </article>
              ))}
            </div>
          </div>
        )}

        {/* STAGE 3: Cryptographic Verification */}
        {stage === 2 && demoData && (
          <div className="space-y-5">
            <div
              className={`rounded-2xl border p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4 ${
                originalVerified
                  ? 'border-pf-verified/35 bg-pf-verified-bg'
                  : 'border-pf-failed/40 bg-pf-failed-bg'
              }`}
            >
              <div className="flex items-start gap-3">
                {originalVerified ? (
                  <ShieldCheck className="h-7 w-7 text-pf-verified shrink-0 mt-0.5" aria-hidden="true" />
                ) : (
                  <ShieldAlert className="h-7 w-7 text-pf-failed shrink-0 mt-0.5" aria-hidden="true" />
                )}
                <div>
                  <h2
                    className={`font-display text-xl sm:text-2xl font-semibold ${
                      originalVerified ? 'text-pf-verified-text' : 'text-pf-failed-text'
                    }`}
                  >
                    {originalVerified
                      ? 'Proof Chain Cryptographically Verified'
                      : 'Verification Check Failed'}
                  </h2>
                  <p className="mt-1 text-sm text-pf-text/85">{demoData.verification.summary}</p>
                </div>
              </div>
              {demoData.trustScore && (
                <div className="rounded-xl border border-pf-border bg-pf-card px-4 py-2.5 text-center pf-shadow-card">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wide text-pf-muted">
                    Trust Score
                  </div>
                  <div className="font-display text-2xl font-bold text-pf-text tabular-nums">
                    {demoData.trustScore.overallScore}
                    <span className="text-sm font-normal text-pf-muted">/100</span>
                  </div>
                </div>
              )}
            </div>

            {/* 6 Verification Check Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {stage3Checks.map((chk) => (
                <div
                  key={chk.label}
                  className="rounded-xl border border-pf-border bg-pf-card p-4 pf-shadow-card"
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-xs font-semibold text-pf-secondary">{chk.label}</span>
                    {chk.passed ? (
                      <CheckCircle2 className="h-4 w-4 text-pf-verified shrink-0" aria-hidden="true" />
                    ) : (
                      <XCircle className="h-4 w-4 text-pf-failed shrink-0" aria-hidden="true" />
                    )}
                  </div>
                  <div className="text-lg font-semibold text-pf-text tabular-nums">{chk.value}</div>
                  <p className="mt-1 text-xs text-pf-muted leading-relaxed">{chk.detail}</p>
                </div>
              ))}
            </div>

            {/* Merkle Root & Interactive Event Hash Inspector */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-5 rounded-2xl border border-pf-border bg-pf-card p-4 pf-shadow-card space-y-2">
                <h3 className="text-sm font-semibold text-pf-text px-1 mb-2">
                  Inspect Event Hashes ({demoData.events.length})
                </h3>
                <div className="space-y-1.5 max-h-[360px] overflow-y-auto pr-1">
                  {demoData.events.map((ev, idx) => (
                    <button
                      key={ev.eventId}
                      type="button"
                      onClick={() => setInspectedEventIndex(idx)}
                      className={`w-full text-left rounded-lg border px-3 py-2.5 transition-colors cursor-pointer ${
                        inspectedEventIndex === idx
                          ? 'border-pf-accent/45 bg-pf-nav-active'
                          : 'border-pf-border bg-pf-surface hover:bg-pf-card'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-pf-text truncate">
                          #{idx + 1} · {ev.label}
                        </span>
                        <CheckCircle2 className="h-3.5 w-3.5 text-pf-verified shrink-0" aria-hidden="true" />
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-pf-muted truncate">
                        {formatShortHash(ev.eventHash, 16, 12)}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="lg:col-span-7 rounded-2xl border border-pf-border bg-pf-card p-5 pf-shadow-card space-y-4">
                <HashDisplay label="Merkle Root (Domain-Separated SHA-256)" value={demoData.merkleRoot} tone="verified" />
                {inspectedEvent && (
                  <>
                    <div className="pt-3 border-t border-pf-border space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-semibold text-pf-text">
                          Step #{inspectedEvent.sequenceIndex + 1}: {inspectedEvent.label}
                        </div>
                        <span className="font-mono text-[11px] text-pf-muted">
                          {inspectedEvent.hashVersion}
                        </span>
                      </div>
                      <HashDisplay label="Previous Event Hash (prevHash)" value={inspectedEvent.prevHash} />
                      <HashDisplay label="Canonical Event Hash (eventHash)" value={inspectedEvent.eventHash} tone="verified" />
                      <div className="rounded-lg border border-pf-border bg-pf-code-bg p-3">
                        <div className="text-[11px] font-semibold text-pf-secondary mb-1.5">
                          Recorded Output Payload
                        </div>
                        <pre className="font-mono text-[11px] text-pf-code-text overflow-x-auto whitespace-pre-wrap">
                          {JSON.stringify(inspectedEvent.outputPayload, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-pf-border bg-pf-surface px-4 py-3 text-xs text-pf-secondary flex items-start gap-2.5">
              <Info className="h-4 w-4 text-pf-accent shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="text-pf-text">Important distinction:</strong> Cryptographic integrity proves that
                these execution records have not been altered since they were recorded and hashed. It does{' '}
                <strong className="text-pf-text">not</strong> prove that an AI model&rsquo;s factual conclusions are
                correct.
              </span>
            </div>
          </div>
        )}

        {/* STAGE 4: Execution Time Machine */}
        {stage === 3 && demoData && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1">
                  Stage 4 of 7 · Execution Time Machine
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-pf-text">
                  Historical Execution Playback
                </h2>
                <p className="mt-1 text-sm text-pf-secondary">
                  Step through the recorded state of every agent handoff and hash digest — without re-executing external tools.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-pf-accent/30 bg-pf-nav-active px-3 py-1.5 text-xs font-semibold text-pf-accent-text">
                <History className="h-3.5 w-3.5" aria-hidden="true" />
                Historical Playback Only · Zero Re-Execution
              </span>
            </div>

            {/* Graph synchronized with playback index */}
            <div className="rounded-2xl border border-pf-border bg-pf-card overflow-hidden pf-shadow-card">
              <div className="h-[265px] w-full" style={{ backgroundColor: chartTheme.canvasBg }}>
                <ReactFlow
                  nodes={graphNodes}
                  edges={graphEdges}
                  nodeTypes={NODE_TYPES}
                  fitView
                  fitViewOptions={{ padding: 0.2 }}
                  nodesDraggable={false}
                  nodesConnectable={false}
                  elementsSelectable={false}
                  proOptions={{ hideAttribution: true }}
                >
                  <Background variant={BackgroundVariant.Dots} gap={18} size={1} color={chartTheme.canvasDot} />
                  <Controls showInteractive={false} />
                </ReactFlow>
              </div>

              {/* Playback Controls Bar */}
              <div className="border-t border-pf-border bg-pf-surface px-4 py-3.5 space-y-3">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, totalEvents - 1)}
                  value={playbackIndex}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setPlaybackIndex(Number(e.target.value));
                  }}
                  aria-label="Execution timeline scrubber"
                  className="w-full accent-pf-accent cursor-pointer"
                />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setPlaybackIndex((p) => Math.max(0, p - 1));
                      }}
                      disabled={playbackIndex === 0}
                      aria-label="Previous event"
                      className="p-2 rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface disabled:opacity-40 cursor-pointer"
                    >
                      <SkipBack className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (playbackIndex >= totalEvents - 1 && !isPlaying) {
                          setPlaybackIndex(0);
                          setIsPlaying(true);
                        } else {
                          setIsPlaying((p) => !p);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold pf-btn-primary cursor-pointer"
                    >
                      {isPlaying ? (
                        <>
                          <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Pause</span>
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{playbackIndex >= totalEvents - 1 ? 'Replay' : 'Play'}</span>
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        setPlaybackIndex((p) => Math.min(totalEvents - 1, p + 1));
                      }}
                      disabled={playbackIndex >= totalEvents - 1}
                      aria-label="Next event"
                      className="p-2 rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface disabled:opacity-40 cursor-pointer"
                    >
                      <SkipForward className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="font-mono text-xs font-semibold text-pf-text tabular-nums">
                    Step {playbackIndex + 1} / {totalEvents}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] text-pf-muted mr-1">Speed</span>
                    {[0.5, 1, 1.5, 2].map((spd) => (
                      <button
                        key={spd}
                        type="button"
                        onClick={() => setPlaybackSpeed(spd)}
                        className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold border cursor-pointer ${
                          playbackSpeed === spd
                            ? 'border-pf-accent bg-pf-nav-active text-pf-accent-text'
                            : 'border-pf-border bg-pf-card text-pf-secondary hover:text-pf-text'
                        }`}
                      >
                        {spd}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {activePlaybackEvent && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="rounded-2xl border border-pf-border bg-pf-card p-5 pf-shadow-card space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-pf-accent-text">
                        {activePlaybackEvent.agentName}
                      </div>
                      <h3 className="text-lg font-semibold text-pf-text">{activePlaybackEvent.label}</h3>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-md bg-pf-verified-bg px-2 py-1 text-[11px] font-semibold text-pf-verified-text">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Step Hash Valid
                    </span>
                  </div>
                  <p className="text-sm text-pf-secondary leading-relaxed">
                    {String(activePlaybackEvent.outputPayload.summary ?? '')}
                  </p>
                  <HashDisplay label="Step Hash" value={activePlaybackEvent.eventHash} tone="accent" truncate startChars={16} endChars={12} />
                  <div className="rounded-lg border border-pf-border bg-pf-code-bg p-3">
                    <div className="text-[11px] font-semibold text-pf-secondary mb-1">Recorded Input</div>
                    <pre className="font-mono text-[11px] text-pf-code-text overflow-x-auto whitespace-pre-wrap">
                      {JSON.stringify(activePlaybackEvent.inputPayload, null, 2)}
                    </pre>
                  </div>
                </div>

                <div className="rounded-2xl border border-pf-border bg-pf-card p-5 pf-shadow-card space-y-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-pf-secondary">
                    Recorded Agent State &amp; Output
                  </div>
                  <div className="rounded-lg border border-pf-border bg-pf-code-bg p-3 max-h-[260px] overflow-auto">
                    <pre className="font-mono text-[11px] text-pf-code-text whitespace-pre-wrap">
                      {JSON.stringify(activePlaybackEvent.outputPayload, null, 2)}
                    </pre>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-pf-muted">
                    <span>Type: <code className="font-mono text-pf-text">{activePlaybackEvent.eventType}</code></span>
                    <span>Duration: <code className="font-mono text-pf-text">{formatDuration(activePlaybackEvent.durationMs)}</code></span>
                    <span>Recorded: <code className="font-mono text-pf-text">{new Date(activePlaybackEvent.eventTimestamp).toLocaleTimeString()}</code></span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 5: Simulate Integrity Violation (Isolated Clone Only) */}
        {stage === 4 && demoData && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1">
                  Stage 5 of 7 · Isolated Tamper Detection
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-pf-text">
                  Simulate Integrity Violation
                </h2>
                <p className="mt-1 text-sm text-pf-secondary">
                  Modify a single field inside an <strong>isolated in-memory clone</strong>. The original database record is never altered.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-pf-verified/35 bg-pf-verified-bg px-3 py-1.5 text-xs font-semibold text-pf-verified-text">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                Original DB Record Protected
              </span>
            </div>

            {/* Field selector + Trigger */}
            <div className="rounded-2xl border border-pf-border bg-pf-card p-5 pf-shadow-card space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {TAMPER_FIELD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTamperField(opt.id)}
                    className={`text-left rounded-xl border p-4 transition-colors cursor-pointer ${
                      tamperField === opt.id
                        ? 'border-pf-accent bg-pf-nav-active'
                        : 'border-pf-border bg-pf-surface hover:bg-pf-card'
                    }`}
                  >
                    <div className="text-xs font-semibold text-pf-text">{opt.label}</div>
                    <div className="mt-0.5 font-mono text-[10px] text-pf-accent-text">{opt.target}</div>
                    <p className="mt-1.5 text-xs text-pf-secondary leading-relaxed">{opt.description}</p>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-pf-border">
                <span className="text-xs text-pf-muted">
                  Runs ProofFlow&rsquo;s real SHA-256 chain verifier, Merkle root check, and Ed25519 signature verifier.
                </span>
                <button
                  type="button"
                  onClick={() => void handleSimulateTamper()}
                  disabled={tampering}
                  className="inline-flex items-center gap-2 rounded-lg bg-pf-failed px-5 py-2.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50 transition-opacity cursor-pointer"
                >
                  {tampering ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Verifying Tampered Clone…</span>
                    </>
                  ) : (
                    <>
                      <FlaskConical className="h-4 w-4" aria-hidden="true" />
                      <span>Simulate Data Tampering</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {tamperError && (
              <div
                role="alert"
                className="rounded-xl border border-pf-failed/40 bg-pf-failed-bg px-4 py-3 text-sm text-pf-failed-text"
              >
                {tamperError}
              </div>
            )}

            {/* Real Cryptographic Tamper Detection Output */}
            {tamperResult && (
              <div className="space-y-4">
                {tamperDetected ? (
                  <div className="rounded-2xl border-2 border-pf-failed bg-pf-failed-bg p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <ShieldAlert className="h-8 w-8 text-pf-failed shrink-0 mt-0.5" aria-hidden="true" />
                      <div>
                        <h3 className="font-display text-2xl font-semibold text-pf-failed-text">
                          Integrity Violation Detected
                        </h3>
                        <p className="mt-1 text-sm text-pf-text/90">
                          {tamperResult.tamperedVerification.summary}
                        </p>
                      </div>
                    </div>
                    <span className="rounded-lg border border-pf-failed/40 bg-pf-card px-3 py-1.5 font-mono text-xs font-semibold text-pf-failed-text">
                      status: {tamperResult.tamperedVerification.status}
                    </span>
                  </div>
                ) : (
                  <div className="rounded-2xl border border-pf-border bg-pf-surface p-5 text-sm text-pf-text">
                    Verifier returned status: <strong>{tamperResult.tamperedVerification.status}</strong>.
                  </div>
                )}

                {/* Before / After Diff + Hash Mismatch */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-pf-verified/35 bg-pf-card p-5 space-y-3 pf-shadow-card">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-pf-verified-text">
                        Original Verified Record (Untouched)
                      </span>
                      <span className="font-mono text-[10px] text-pf-muted">
                        DB status: {tamperResult.originalVerification.status}
                      </span>
                    </div>
                    <div className="rounded-lg border border-pf-border bg-pf-surface p-3 font-mono text-xs text-pf-text">
                      {tamperResult.beforeValue}
                    </div>
                    <HashDisplay label="Stored Event Hash" value={tamperResult.originalHash} tone="verified" />
                    <HashDisplay
                      label="Original Merkle Root"
                      value={tamperResult.signatureVerification.originalMerkleRoot ?? 'Unavailable'}
                      tone="verified"
                    />
                  </div>

                  <div className="rounded-2xl border border-pf-failed/45 bg-pf-card p-5 space-y-3 pf-shadow-card">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold uppercase tracking-wide text-pf-failed-text">
                        Modified Isolated Clone
                      </span>
                      <span className="font-mono text-[10px] text-pf-failed-text">
                        {tamperResult.tamperedEventId}
                      </span>
                    </div>
                    <div className="rounded-lg border border-pf-failed/35 bg-pf-failed-bg p-3 font-mono text-xs text-pf-failed-text">
                      {tamperResult.afterValue}
                    </div>
                    <HashDisplay label="Recomputed Event Hash (Mismatch)" value={tamperResult.recomputedHash} tone="failed" />
                    <HashDisplay
                      label="Recomputed Merkle Root (Mismatch)"
                      value={tamperResult.signatureVerification.recomputedMerkleRoot}
                      tone="failed"
                    />
                  </div>
                </div>

                <div className="rounded-xl border border-pf-border bg-pf-card p-4 pf-shadow-card flex flex-wrap items-center justify-between gap-4">
                  <div className="text-xs text-pf-secondary">
                    <strong className="text-pf-text">Signature Check:</strong>{' '}
                    {tamperResult.signatureVerification.valid
                      ? 'Valid'
                      : tamperResult.signatureVerification.reason || 'Invalid'}
                  </div>
                  <div className="text-xs text-pf-secondary">
                    <strong className="text-pf-text">Downstream Broken Links:</strong>{' '}
                    <span className="font-mono text-pf-failed-text font-semibold">
                      {tamperResult.downstreamEventIds.length} event(s)
                    </span>
                    {tamperResult.downstreamEventIds.length > 0 && (
                      <span className="ml-2 font-mono text-[11px] text-pf-muted">
                        ({tamperResult.downstreamEventIds.join(', ')})
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 6: Incident Investigation */}
        {stage === 5 && demoData && (
          <div className="space-y-5">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1">
                Stage 6 of 7 · Automated Incident Investigation
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-semibold text-pf-text">
                Forensic Root-Cause Report
              </h2>
              <p className="mt-1 text-sm text-pf-secondary">
                Generated directly by ProofFlow&rsquo;s <code className="font-mono text-pf-text">investigateExecution()</code> engine from the isolated violation.
              </p>
            </div>

            {!tamperResult ? (
              <div className="rounded-2xl border border-pf-border bg-pf-card p-8 text-center space-y-4 pf-shadow-card">
                <ShieldAlert className="h-9 w-9 text-pf-warning mx-auto" aria-hidden="true" />
                <div className="text-base font-semibold text-pf-text">
                  No isolated violation simulated yet
                </div>
                <p className="text-sm text-pf-secondary max-w-md mx-auto">
                  Return to Stage 5 to run an isolated tamper simulation, or click below to trigger one immediately.
                </p>
                <div className="flex items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => goToStage(4)}
                    className="px-4 py-2 text-xs font-medium rounded-lg border border-pf-border bg-pf-surface text-pf-text hover:bg-pf-card cursor-pointer"
                  >
                    Go to Stage 5
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSimulateTamper()}
                    disabled={tampering}
                    className="px-4 py-2 text-xs font-semibold pf-btn-primary cursor-pointer"
                  >
                    {tampering ? 'Simulating…' : 'Simulate Tampering Now'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                {/* Plain-English Judge Summary */}
                <div className="rounded-2xl border border-pf-accent/30 bg-pf-nav-active p-5">
                  <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1.5">
                    Plain-English Summary
                  </div>
                  <p className="text-base text-pf-text leading-relaxed font-medium">
                    {tamperResult.plainEnglishSummary}
                  </p>
                </div>

                {/* Real Incident Cards */}
                <div className="space-y-4">
                  {tamperResult.incidents.map((inc) => (
                    <article
                      key={inc.incidentId}
                      className="rounded-2xl border border-pf-border bg-pf-card p-5 sm:p-6 pf-shadow-card space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2 mb-1.5">
                            <span
                              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold ${
                                inc.category === 'cryptographic'
                                  ? 'bg-pf-failed-bg text-pf-failed-text border border-pf-failed/30'
                                  : 'bg-pf-warning-bg text-pf-warning-text border border-pf-warning/30'
                              }`}
                            >
                              {inc.category === 'cryptographic'
                                ? 'Confirmed Cryptographic Violation'
                                : 'Heuristic Behavioral Anomaly'}
                            </span>
                            <span className="font-mono text-[11px] text-pf-muted">
                              {inc.incidentId}
                            </span>
                          </div>
                          <h3 className="text-lg font-semibold text-pf-text">{inc.title}</h3>
                        </div>
                        <span className="rounded-md bg-pf-failed-bg px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-pf-failed-text">
                          {inc.severity}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                        <div className="rounded-lg border border-pf-border bg-pf-surface p-3">
                          <div className="text-pf-muted mb-0.5">Workflow</div>
                          <div className="font-semibold text-pf-text">{inc.workflowName}</div>
                        </div>
                        <div className="rounded-lg border border-pf-border bg-pf-surface p-3">
                          <div className="text-pf-muted mb-0.5">Affected Agent(s)</div>
                          <div className="font-semibold text-pf-text">
                            {inc.affectedAgents.join(', ') || tamperResult.tamperedAgentName}
                          </div>
                        </div>
                        <div className="rounded-lg border border-pf-border bg-pf-surface p-3">
                          <div className="text-pf-muted mb-0.5">First Inconsistent Event</div>
                          <div className="font-mono font-semibold text-pf-failed-text">
                            {tamperResult.tamperedEventId}
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div className="space-y-2">
                          <div className="text-xs font-semibold text-pf-secondary">Cryptographic Evidence</div>
                          <ul className="space-y-1.5 text-xs text-pf-text">
                            {inc.evidence.map((item, i) => (
                              <li
                                key={i}
                                className="rounded-lg border border-pf-border bg-pf-surface px-3 py-2 font-mono text-[11px]"
                              >
                                {item}
                              </li>
                            ))}
                          </ul>
                        </div>
                        <div className="space-y-3">
                          <div>
                            <div className="text-xs font-semibold text-pf-secondary mb-1">Potential Impact</div>
                            <p className="text-xs text-pf-text leading-relaxed">{inc.potentialImpact}</p>
                          </div>
                          <div>
                            <div className="text-xs font-semibold text-pf-secondary mb-1">Recommended Remediation</div>
                            <p className="text-xs text-pf-text leading-relaxed">{inc.remediation}</p>
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* STAGE 7: Proof Passport (Original Unmodified Execution) */}
        {stage === 6 && demoData && demoData.passport && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text mb-1">
                  Stage 7 of 7 · Portable Proof Passport
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-pf-text">
                  Original Unmodified Execution Certificate
                </h2>
                <p className="mt-1 text-sm text-pf-secondary">
                  Shareable, redacted <code className="font-mono text-pf-text">pf-passport-v1</code> bundle. Contains{' '}
                  <strong>zero private signing keys</strong>.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-pf-verified/35 bg-pf-verified-bg px-3 py-1.5 text-xs font-semibold text-pf-verified-text">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Original Run Status: {demoData.passport.verificationResult.status}
              </span>
            </div>

            <section className="rounded-2xl border border-pf-border bg-pf-card p-6 sm:p-7 pf-shadow-card space-y-6">
              <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-pf-border">
                <div className="flex items-start gap-3">
                  <div className="h-11 w-11 rounded-xl bg-pf-nav-active text-pf-accent flex items-center justify-center shrink-0">
                    <FileBadge2 className="h-6 w-6" aria-hidden="true" />
                  </div>
                  <div>
                    <div className="font-mono text-[11px] text-pf-muted">
                      {demoData.passport.passportSchemaVersion} · Issued{' '}
                      {new Date(demoData.passport.issuedAt).toLocaleString()}
                    </div>
                    <h3 className="text-xl font-semibold text-pf-text">{demoData.passport.workflowName}</h3>
                    <div className="mt-0.5 font-mono text-xs text-pf-secondary">
                      {demoData.passport.workflowId} · {demoData.passport.executionId}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-4 text-center">
                  <div>
                    <div className="text-[11px] text-pf-muted">Agents</div>
                    <div className="font-display text-xl font-bold text-pf-text tabular-nums">
                      {demoData.passport.agents.length}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-pf-muted">Events</div>
                    <div className="font-display text-xl font-bold text-pf-text tabular-nums">
                      {demoData.passport.eventCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-pf-muted">Trust</div>
                    <div className="font-display text-xl font-bold text-pf-verified-text tabular-nums">
                      {demoData.passport.trustScore.overallScore}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <HashDisplay
                  label="Merkle Root (Proof Fingerprint)"
                  value={demoData.passport.merkleRoot ?? 'Unavailable'}
                  tone="verified"
                />
                <HashDisplay
                  label="Terminal Event Hash"
                  value={demoData.passport.terminalEventHash ?? 'Unavailable'}
                />
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <div className="rounded-xl border border-pf-border bg-pf-surface p-3.5">
                  <div className="text-pf-muted mb-1">Ed25519 Signature Key ID</div>
                  <div className="font-mono font-semibold text-pf-text break-all">
                    {demoData.passport.signature?.keyId ?? 'Unsigned'}
                  </div>
                  <div className="mt-1 text-[11px] text-pf-muted">
                    Trust:{' '}
                    {demoData.signingKeyTrust === 'trusted_registry'
                      ? 'Trusted server registry'
                      : 'Ephemeral demo key'}
                  </div>
                </div>
                <div className="rounded-xl border border-pf-border bg-pf-surface p-3.5">
                  <div className="text-pf-muted mb-1">Checkpoint References</div>
                  <div className="font-mono font-semibold text-pf-text">
                    {demoData.passport.trustedCheckpointReferences.length} local reference(s)
                  </div>
                  <div className="mt-1 text-[11px] text-pf-muted">
                    External blockchain/Irys network anchoring not connected.
                  </div>
                </div>
                <div className="rounded-xl border border-pf-border bg-pf-surface p-3.5">
                  <div className="text-pf-muted mb-1">Private Key Exposure</div>
                  <div className="font-semibold text-pf-verified-text">None (Zero Secrets)</div>
                  <div className="mt-1 text-[11px] text-pf-muted">
                    Only the public verification key and commitment signature are included.
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={handleDownloadPassportJson}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold pf-btn-primary cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyFingerprint()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
                >
                  {copiedFingerprint ? (
                    <Check className="h-3.5 w-3.5 text-pf-verified" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedFingerprint ? 'Copied Fingerprint' : 'Copy Fingerprint'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleVerifyPassport()}
                  disabled={verifyingPassport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-pf-accent/40 bg-pf-nav-active text-pf-accent-text hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  {verifyingPassport ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Independent Verify</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadMarkdownReport()}
                  disabled={downloadingReport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{downloadingReport ? 'Exporting…' : 'Export Report (.md)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenIntegrity(demoData.executionId)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-secondary hover:text-pf-text hover:bg-pf-surface cursor-pointer"
                >
                  <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open Verification Interface</span>
                </button>
              </div>

              {passportError && (
                <div
                  role="alert"
                  className="rounded-xl border border-pf-failed/40 bg-pf-failed-bg px-4 py-3 text-xs text-pf-failed-text"
                >
                  {passportError}
                </div>
              )}

              {passportVerifyResult && (
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    passportVerifyResult.result.status === 'verified'
                      ? 'border-pf-verified/35 bg-pf-verified-bg'
                      : 'border-pf-failed/40 bg-pf-failed-bg'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-semibold text-pf-text flex items-center gap-2">
                      {passportVerifyResult.result.status === 'verified' ? (
                        <CheckCircle2 className="h-4 w-4 text-pf-verified" aria-hidden="true" />
                      ) : (
                        <XCircle className="h-4 w-4 text-pf-failed" aria-hidden="true" />
                      )}
                      Independent Verification: {passportVerifyResult.result.status.toUpperCase()}
                    </div>
                    <span className="font-mono text-[11px] text-pf-secondary">
                      Checkpoint: {passportVerifyResult.result.checkpointStatus}
                    </span>
                  </div>
                  <p className="text-xs text-pf-text/90">{passportVerifyResult.result.summary}</p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                    <div className="rounded-lg border border-pf-border bg-pf-card px-3 py-2">
                      <strong>Internal Consistency:</strong>{' '}
                      {passportVerifyResult.result.internallyConsistent ? 'Passed' : 'Failed'}
                    </div>
                    <div className="rounded-lg border border-pf-border bg-pf-card px-3 py-2">
                      <strong>Trusted Checkpoint Match:</strong>{' '}
                      {passportVerifyResult.result.matchesTrustedCheckpoint ? 'Matched' : 'Not matched'}
                    </div>
                    <div className="rounded-lg border border-pf-border bg-pf-card px-3 py-2">
                      <strong>Key Trust:</strong>{' '}
                      {passportVerifyResult.result.keyTrustLevel === 'trusted_registry'
                        ? 'Trusted registry'
                        : passportVerifyResult.result.keyTrustLevel === 'self_embedded'
                          ? 'Self-embedded (ephemeral)'
                          : passportVerifyResult.result.keyTrustLevel}
                    </div>
                  </div>
                </div>
              )}

              <div className="rounded-xl border border-pf-border bg-pf-surface px-4 py-3 text-xs text-pf-secondary">
                <strong className="text-pf-text">Why both checks matter:</strong> Internal consistency confirms a file
                agrees with itself (which an attacker could recompute). Comparing against an{' '}
                <strong className="text-pf-text">independent checkpoint</strong> detects full-chain rewrites and tail
                truncation.
              </div>
            </section>
          </div>
        )}

        {/* COMPLETION SCREEN */}
        {stage === 7 && demoData && (
          <div className="rounded-2xl border border-pf-border bg-pf-card p-8 sm:p-10 lg:p-12 text-center pf-shadow-card space-y-6">
            <div className="h-14 w-14 rounded-2xl bg-pf-verified-bg text-pf-verified mx-auto flex items-center justify-center">
              <ShieldCheck className="h-8 w-8" aria-hidden="true" />
            </div>

            <div className="space-y-2 max-w-2xl mx-auto">
              <div className="text-xs font-semibold uppercase tracking-wide text-pf-accent-text">
                Demonstration Complete · {formatTimer(elapsedSec)} Elapsed
              </div>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-pf-text">
                ProofFlow transforms AI execution records into verifiable evidence.
              </h2>
              <p className="text-lg font-medium text-pf-accent-text">
                Don&rsquo;t just trust AI. Verify it.
              </p>
            </div>

            {/* Real Metrics From This Completed Run */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5 max-w-3xl mx-auto pt-2">
              <div className="rounded-xl border border-pf-border bg-pf-surface p-4">
                <div className="text-[11px] text-pf-muted">Events Verified</div>
                <div className="mt-1 font-display text-2xl font-bold text-pf-text tabular-nums">
                  {demoData.verification.validEventsCount}/{demoData.verification.totalEventsChecked}
                </div>
              </div>
              <div className="rounded-xl border border-pf-border bg-pf-surface p-4">
                <div className="text-[11px] text-pf-muted">Trust Score</div>
                <div className="mt-1 font-display text-2xl font-bold text-pf-verified-text tabular-nums">
                  {demoData.trustScore?.overallScore ?? '—'}
                </div>
              </div>
              <div className="rounded-xl border border-pf-border bg-pf-surface p-4">
                <div className="text-[11px] text-pf-muted">Tamper Simulation</div>
                <div className="mt-1 text-sm font-semibold text-pf-text">
                  {tamperDetected ? 'Violation Caught' : 'Not Triggered'}
                </div>
              </div>
              <div className="rounded-xl border border-pf-border bg-pf-surface p-4">
                <div className="text-[11px] text-pf-muted">Passport Verify</div>
                <div className="mt-1 text-sm font-semibold text-pf-text">
                  {passportVerifyResult
                    ? passportVerifyResult.result.status.toUpperCase()
                    : 'Ready'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-3 pt-4">
              <button
                type="button"
                onClick={() => void handleResetDemo()}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold pf-btn-primary cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Run Demo Again</span>
              </button>
              <button
                type="button"
                onClick={onExploreDashboard}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
              >
                <span>Explore Dashboard</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadPassportJson}
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface cursor-pointer"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>Download Proof Passport</span>
              </button>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg border border-pf-border bg-pf-card text-pf-secondary hover:text-pf-text hover:bg-pf-surface"
              >
                <span>View GitHub</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>
        )}
      </main>

      {/* Bottom Sticky Controls Bar */}
      <footer className="sticky bottom-0 z-30 border-t border-pf-border bg-pf-header/95 backdrop-blur px-4 sm:px-6 py-3">
        <div className="max-w-[1440px] mx-auto flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => goToStage(stage - 1)}
            disabled={stage === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-pf-border bg-pf-card text-pf-text hover:bg-pf-surface disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Previous</span>
          </button>

          <div className="flex items-center gap-3 min-w-0">
            <span className="hidden sm:inline text-xs font-semibold text-pf-text truncate">
              {activeStageMeta.title}
            </span>
            {demoData && (stage === 1 || stage === 3) && (
              <button
                type="button"
                onClick={() => setAutoAdvance((a) => !a)}
                className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  autoAdvance
                    ? 'border-pf-accent bg-pf-nav-active text-pf-accent-text'
                    : 'border-pf-border bg-pf-surface text-pf-secondary hover:text-pf-text'
                }`}
              >
                {autoAdvance ? <Pause className="h-3 w-3" aria-hidden="true" /> : <Play className="h-3 w-3" aria-hidden="true" />}
                {autoAdvance ? 'Auto-Advance On' : 'Auto-Advance Off'}
              </button>
            )}
          </div>

          {stage === 0 && !demoData ? (
            <button
              type="button"
              onClick={() => void handleLaunchWorkflow()}
              disabled={launching}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold pf-btn-primary disabled:opacity-60 cursor-pointer"
            >
              <span>{launching ? 'Launching…' : 'Launch Workflow'}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => goToStage(stage + 1)}
              disabled={stage >= DEMO_STAGES.length - 1 || !demoData}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold pf-btn-primary disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <span>
                {stage === DEMO_STAGES.length - 1
                  ? 'Finished'
                  : stage === 6
                    ? 'Finish Demo'
                    : `Next: ${DEMO_STAGES[stage + 1].short}`}
              </span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
