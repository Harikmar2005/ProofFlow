import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  CheckCircle2,
  Download,
  FileCheck2,
  FlaskConical,
  Info,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  ExecutionEventDTO,
  ExecutionSummary,
  IntegrityCheckDTO,
  VerificationStatus,
} from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDateTime, formatShortHash } from '../lib/format.ts';
import { IntegrityStatusText } from '../components/StatusIndicator.tsx';
import {
  verifyProofBundleInBrowser,
  type BrowserOfflineResult,
} from '../lib/offline-verify.ts';

interface IntegrityVerificationViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onDataChanged: () => void;
  onInspectExecution: (executionId: string) => void;
}

export function IntegrityVerificationView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onDataChanged,
  onInspectExecution,
}: IntegrityVerificationViewProps) {
  const [events, setEvents] = useState<ExecutionEventDTO[]>([]);
  const [report, setReport] = useState<IntegrityCheckDTO | null>(null);
  const [history, setHistory] = useState<IntegrityCheckDTO[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [tampering, setTampering] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [downloadingBundle, setDownloadingBundle] = useState(false);
  const [offlineResult, setOfflineResult] = useState<BrowserOfflineResult | null>(null);
  const [offlineFileName, setOfflineFileName] = useState<string | null>(null);
  const [runningSuite, setRunningSuite] = useState(false);
  const [suiteReport, setSuiteReport] = useState<{
    executionId: string;
    original: { status: VerificationStatus; verified: boolean; summary: string };
    attacks: Array<{
      attackId: string;
      label: string;
      description: string;
      verification: {
        status: VerificationStatus;
        verified: boolean;
        issues: string[];
        summary: string;
      };
    }>;
    allAttacksDetected: boolean;
  } | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activeExec = useMemo(
    () => executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
    [executions, selectedExecutionId],
  );

  async function loadExecutionData(execId: string) {
    setLoadingEvents(true);
    setError(null);
    try {
      const [evRes, exRes, histRes] = await Promise.all([
        apiFetch(`/api/v1/executions/${encodeURIComponent(execId)}/events`),
        apiFetch(`/api/v1/executions/${encodeURIComponent(execId)}`),
        apiFetch('/api/v1/integrity/checks'),
      ]);
      const evData = await evRes.json();
      const exData = await exRes.json();
      const histData = await histRes.json();

      if (evRes.ok) setEvents(evData.events ?? []);
      if (exRes.ok && Array.isArray(exData.integrityChecks) && exData.integrityChecks.length > 0) {
        setReport(exData.integrityChecks[0]);
      } else {
        setReport(null);
      }
      if (histRes.ok) setHistory(histData.checks ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load execution records.');
    } finally {
      setLoadingEvents(false);
    }
  }

  useEffect(() => {
    if (!activeExec) return;
    setFeedback(null);
    setSuiteReport(null);
    loadExecutionData(activeExec.executionId);
  }, [activeExec?.executionId]);

  async function handleVerify() {
    if (!activeExec || verifying) return;
    setVerifying(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/verify`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Verification failed.');
      setReport(data.report);
      await loadExecutionData(activeExec.executionId);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed.');
    } finally {
      setVerifying(false);
    }
  }

  async function handleSimulateTamper(eventId?: string) {
    if (!activeExec || tampering) return;
    setTampering(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/tamper-demo`,
        {
          method: 'POST',
          body: JSON.stringify({ eventId }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not apply demo tamper.');
      setReport(null);
      setFeedback(data.message);
      await loadExecutionData(activeExec.executionId);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to simulate event modification.');
    } finally {
      setTampering(false);
    }
  }

  async function handleRestoreDemo() {
    if (!activeExec || restoring) return;
    setRestoring(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/restore-demo`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not restore demo record.');
      setReport(null);
      setFeedback(data.message);
      await loadExecutionData(activeExec.executionId);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore demo record.');
    } finally {
      setRestoring(false);
    }
  }

  async function handleFinalizeExecution() {
    if (!activeExec || finalizing) return;
    setFinalizing(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/finalize`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not finalize execution.');
      setFeedback(`Execution finalized and signed (key: ${data.signingKeyId ?? 'unknown'}).`);
      await loadExecutionData(activeExec.executionId);
      onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finalize execution.');
    } finally {
      setFinalizing(false);
    }
  }

  async function handleDownloadProofBundle() {
    if (!activeExec || downloadingBundle) return;
    setDownloadingBundle(true);
    setError(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/proof-bundle`,
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Proof bundle is unavailable (finalize execution first).');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `proofflow-bundle-${activeExec.executionId}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setFeedback(`Downloaded proof bundle for ${activeExec.executionId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download proof bundle.');
    } finally {
      setDownloadingBundle(false);
    }
  }

  async function handleRunTamperSuite() {
    if (!activeExec || runningSuite) return;
    setRunningSuite(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/tamper-bundle-demo`,
        { method: 'POST' },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not run proof bundle tamper suite.');
      }
      setSuiteReport(data);
      setFeedback(
        data.allAttacksDetected
          ? `Non-destructive tamper suite complete: original verified, all ${data.attacks.length} cloned attacks detected.`
          : 'Tamper suite completed with unexpected verification results — inspect rows below.',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run tamper suite.');
    } finally {
      setRunningSuite(false);
    }
  }

  async function handleOfflineFileChange(file: File | null) {
    if (!file) return;
    setError(null);
    setOfflineFileName(file.name);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const result = await verifyProofBundleInBrowser(parsed);
      setOfflineResult(result);
    } catch (err) {
      setOfflineResult({
        status: 'invalid',
        verified: false,
        executionId: null,
        eventCount: 0,
        chainStatus: 'invalid',
        merkleValid: false,
        merkleProofsValid: false,
        commitmentValid: false,
        signatureValid: false,
        keyTrusted: false,
        signingKeyId: null,
        merkleRoot: null,
        issues: [err instanceof Error ? err.message : 'Failed to parse JSON proof bundle.'],
        summary: 'Unable to parse uploaded proof bundle JSON.',
      });
    }
  }

  function statusBannerStyle(status: VerificationStatus): {
    container: string;
    heading: string;
    label: string;
  } {
    switch (status) {
      case 'verified':
        return {
          container: 'bg-green-50 border-green-200',
          heading: 'text-[#15803D]',
          label: 'VERIFIED',
        };
      case 'invalid':
        return {
          container: 'bg-orange-50 border-orange-200',
          heading: 'text-[#C2410C]',
          label: 'INVALID CHAIN',
        };
      case 'empty':
        return {
          container: 'bg-slate-50 border-slate-200',
          heading: 'text-[#475569]',
          label: 'EMPTY EXECUTION',
        };
      case 'unsupported_version':
        return {
          container: 'bg-indigo-50 border-indigo-200',
          heading: 'text-[#4338CA]',
          label: 'UNSUPPORTED VERSION',
        };
      default:
        return {
          container: 'bg-red-50 border-red-200',
          heading: 'text-[#DC2626]',
          label: 'TAMPERING DETECTED',
        };
    }
  }

  const hasTamperedBackup = events.some((ev) => ev.hasBackup);
  const detailMap = useMemo(() => {
    const map = new Map<string, IntegrityCheckDTO['details'][number]>();
    if (report) {
      for (const d of report.details) {
        map.set(d.eventId, d);
      }
    }
    return map;
  }, [report]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#172033]">
            Cryptographic Integrity Verification
          </h1>
          <p className="mt-1 text-sm text-[#64748B]">
            Recalculate canonical SHA-256 digests and validate previous-hash chain linkage across stored events
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Select execution to verify"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="rounded-xl bg-white border border-[#E5EAF1] px-3 py-2 text-xs font-mono text-[#172033] focus:border-[#0D9488] focus:outline-none max-w-xs shadow-2xs"
          >
            {executions.map((ex) => (
              <option key={ex.executionId} value={ex.executionId}>
                {ex.executionId} · {ex.workflowName} ({ex.integrityStatus})
              </option>
            ))}
          </select>

          <button
            type="button"
            disabled={!activeExec || verifying}
            onClick={handleVerify}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-[#0D9488] rounded-xl hover:bg-[#0F766E] disabled:opacity-60 transition-colors whitespace-nowrap shadow-xs"
          >
            {verifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" />
            )}
            <span>VERIFY EXECUTION</span>
          </button>
        </div>
      </div>

      {/* Honest Security Scope Notice */}
      <div className="pf-card bg-teal-50/40 border-teal-100 px-4 py-3 flex items-start gap-3 text-xs text-[#475569]">
        <Info className="h-4 w-4 text-[#0D9488] shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-[#172033] font-semibold">Verification scope:</strong> SHA-256 hash chaining detects post-recording modifications and broken links within the available event chain. Hash chaining alone does not prove external origin authenticity or prevent complete chain deletion/truncation without external anchoring or digital signatures.
        </p>
      </div>

      {/* Cryptographic Finalization & Offline Proof Bundle */}
      {activeExec && (
        <div className="pf-card px-5 py-4 flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#172033]">
                <Lock className="h-4 w-4 text-[#0D9488]" />
                <span>Signed Commitment &amp; Offline Proof Bundle</span>
              </div>
              <p className="text-xs text-[#64748B]">
                Finalize to seal the event chain with a Merkle root and Ed25519 signature, export the bundle, or verify any bundle offline in your browser.
              </p>
              {activeExec.finalizedAt && (
                <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-[#475569]">
                  <span>Finalized: {formatDateTime(activeExec.finalizedAt)}</span>
                  {activeExec.signingKeyId && <span>Key: {activeExec.signingKeyId}</span>}
                  {activeExec.merkleRoot && (
                    <span>Merkle: {formatShortHash(activeExec.merkleRoot, 12, 8)}</span>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!activeExec.finalizedAt && (
                <button
                  type="button"
                  disabled={finalizing}
                  onClick={handleFinalizeExecution}
                  className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-[#172033] rounded-xl hover:bg-[#0F172A] disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {finalizing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Lock className="h-3.5 w-3.5" />}
                  <span>Finalize &amp; Sign</span>
                </button>
              )}
              <button
                type="button"
                disabled={downloadingBundle || !activeExec.finalizedAt}
                onClick={handleDownloadProofBundle}
                title={activeExec.finalizedAt ? 'Download proof bundle JSON' : 'Finalize execution first'}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] rounded-xl hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {downloadingBundle ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                <span>Download Proof</span>
              </button>
              <button
                type="button"
                disabled={runningSuite || !activeExec.finalizedAt}
                onClick={handleRunTamperSuite}
                title={
                  activeExec.finalizedAt
                    ? 'Test 8 tamper attacks against cloned copies of this proof bundle without altering the database'
                    : 'Finalize execution first'
                }
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#4338CA] bg-indigo-50 border border-indigo-200 rounded-xl hover:bg-indigo-100 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {runningSuite ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                <span>Run 8-Attack Tamper Suite</span>
              </button>
              <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#0F766E] bg-teal-50 border border-teal-200 rounded-xl hover:bg-teal-100 cursor-pointer transition-colors whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" />
                <span>Verify Bundle Offline</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  className="sr-only"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    void handleOfflineFileChange(file);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>
          </div>

          {suiteReport && (
            <div className="rounded-xl border border-[#E5EAF1] bg-[#F8FAFC] p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-[#172033]">
                  <ShieldCheck className="h-4 w-4 text-[#0D9488]" />
                  <span>Non-Destructive Proof Bundle Tamper Suite</span>
                  <span className="font-mono font-normal text-[#64748B]">
                    ({suiteReport.executionId})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSuiteReport(null)}
                  className="text-[11px] text-[#64748B] hover:text-[#172033]"
                >
                  Dismiss
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                Every attack ran on an isolated in-memory clone of the signed proof bundle. The original stored execution was never modified.
              </p>
              <div className="overflow-x-auto rounded-lg border border-[#E5EAF1] bg-white">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                      <th className="py-2 px-3 font-medium">Scenario</th>
                      <th className="py-2 px-3 font-medium">Result</th>
                      <th className="py-2 px-3 font-medium">First Detection Signal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAF1]">
                    <tr className="bg-green-50/40">
                      <td className="py-2 px-3 font-semibold text-[#172033]">Original Signed Bundle</td>
                      <td className="py-2 px-3 font-mono font-semibold text-[#15803D]">
                        {suiteReport.original.verified ? 'VERIFIED' : suiteReport.original.status.toUpperCase()}
                      </td>
                      <td className="py-2 px-3 text-[#475569]">{suiteReport.original.summary}</td>
                    </tr>
                    {suiteReport.attacks.map((atk) => (
                      <tr key={atk.attackId}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-[#172033]">{atk.label}</div>
                          <div className="text-[10px] text-[#64748B]">{atk.description}</div>
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                          {!atk.verification.verified ? (
                            <span className="text-[#DC2626]">
                              {atk.verification.status.toUpperCase()}
                            </span>
                          ) : (
                            <span className="text-[#B45309]">BYPASSED</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-[#475569] max-w-md">
                          {atk.verification.issues[0] ?? atk.verification.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {offlineResult && (() => {
            const style = statusBannerStyle(offlineResult.status);
            return (
              <div className={`rounded-xl border px-4 py-3 text-xs ${style.container}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className={`flex items-center gap-1.5 font-bold ${style.heading}`}>
                      <FileCheck2 className="h-4 w-4 shrink-0" />
                      <span>OFFLINE CHECK: {style.label}</span>
                      {offlineFileName && (
                        <span className="font-mono font-normal text-[#64748B]">({offlineFileName})</span>
                      )}
                    </div>
                    <p className="text-[#172033]">{offlineResult.summary}</p>
                    <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-[#475569]">
                      <span>Chain: {offlineResult.chainStatus}</span>
                      <span>Merkle: {offlineResult.merkleValid ? 'valid' : 'invalid'}</span>
                      <span>Proofs: {offlineResult.merkleProofsValid ? 'valid' : 'invalid'}</span>
                      <span>Signature: {offlineResult.signatureValid ? 'valid' : 'invalid'}</span>
                      {offlineResult.signingKeyId && <span>Key: {offlineResult.signingKeyId}</span>}
                    </div>
                    {offlineResult.issues.length > 0 && (
                      <ul className="list-disc pl-4 text-[11px] text-[#DC2626] space-y-0.5 pt-1">
                        {offlineResult.issues.slice(0, 5).map((issue, idx) => (
                          <li key={idx}>{issue}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setOfflineResult(null)}
                    className="text-[11px] text-[#64748B] hover:text-[#172033] shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Interactive Tamper Demo Controls */}
      {activeExec && (
        <div className="pf-card px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#172033]">
              <FlaskConical className="h-4 w-4 text-[#6366F1]" />
              <span>Interactive Tampering Demonstration</span>
            </div>
            <p className="mt-1 text-xs text-[#64748B]">
              Intentionally modify a recorded event payload in PostgreSQL without rehashing, then click{' '}
              <span className="text-[#172033] font-semibold">VERIFY EXECUTION</span> to observe detection.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={tampering}
              onClick={() => handleSimulateTamper()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#DC2626] bg-red-50 border border-red-200 rounded-xl hover:bg-red-100 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {tampering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
              <span>Modify Event</span>
            </button>
            {hasTamperedBackup && (
              <button
                type="button"
                disabled={restoring}
                onClick={handleRestoreDemo}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#172033] bg-white border border-[#E5EAF1] rounded-xl hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                <span>Restore Original</span>
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-[#B45309] font-medium">
          {feedback}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-[#DC2626]">
          {error}
        </div>
      )}

      {/* Verification Result Banner */}
      {report && (() => {
        const banner = statusBannerStyle(report.status);
        return (
          <div className={`rounded-2xl border px-5 py-4 ${banner.container}`}>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                {report.status === 'verified' ? (
                  <CheckCircle2 className="h-5 w-5 text-[#16A34A] shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert className={`h-5 w-5 shrink-0 mt-0.5 ${banner.heading}`} />
                )}
                <div>
                  <h2 className={`text-sm font-bold ${banner.heading}`}>
                    {banner.label}
                  </h2>
                  <p className="mt-0.5 text-xs text-[#172033]">{report.summary}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#64748B] tabular-nums">
                    <span>Check {report.checkId}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {report.validEventsCount} / {report.totalEventsChecked} valid records
                    </span>
                    {report.hashVersionsSeen && report.hashVersionsSeen.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{report.hashVersionsSeen.join(', ')}</span>
                      </>
                    )}
                  {report.firstBrokenEventId && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#DC2626] font-medium">
                        First break: {report.firstBrokenEventId}
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{formatDateTime(report.checkedAt)}</span>
                </div>
              </div>
            </div>
            {activeExec && (
              <button
                type="button"
                onClick={() => onInspectExecution(activeExec.executionId)}
                className="text-xs font-semibold text-[#0D9488] hover:text-[#0F766E] hover:underline whitespace-nowrap shrink-0"
              >
                Inspect Graph
              </button>
            )}
          </div>
          </div>
        );
      })()}

      {/* Visual SHA-256 Hash Chain */}
      <div className="pf-card p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-[#172033]">Hash-Chain Event Inspection</h2>
            <p className="text-xs text-[#64748B]">
              Event N hash = SHA-256(Canonical Event N Payload + Event N−1 Hash)
            </p>
          </div>
          <span className="text-xs font-mono text-[#64748B] tabular-nums">
            {events.length} chained record(s)
          </span>
        </div>

        {loadingEvents ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-[#0D9488]" />
          </div>
        ) : (
          <div className="space-y-2">
            {events.map((ev, idx) => {
              const detail = detailMap.get(ev.eventId);
              const isDigestBad = detail ? !detail.digestValid : false;
              const isLinkBad = detail ? !detail.prevLinkValid : false;
              const isUpstreamBroken = Boolean(detail && detail.issue && !isDigestBad && !isLinkBad);

              let cardStyle = 'border-[#E5EAF1] bg-[#F8FAFC]';
              if (isDigestBad) cardStyle = 'border-red-300 bg-red-50/60';
              else if (isLinkBad || isUpstreamBroken) cardStyle = 'border-amber-300 bg-amber-50/60';
              else if (detail?.digestValid && detail?.prevLinkValid) cardStyle = 'border-green-200 bg-green-50/35';

              return (
                <div key={ev.eventId}>
                  <div className={`rounded-xl border p-4 ${cardStyle}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-xs font-mono text-[#94A3B8] tabular-nums">
                          Event {idx + 1}
                        </span>
                        <span className="text-xs font-semibold text-[#172033]">{ev.label}</span>
                        <span className="text-[11px] font-mono font-medium text-[#0D9488]">{ev.eventId}</span>
                        {ev.hashVersion && (
                          <span className="text-[11px] font-mono text-[#64748B]">· {ev.hashVersion}</span>
                        )}
                        {ev.isTamperedDemo && (
                          <span className="text-[11px] text-[#DC2626] font-medium">
                            · Demo edit applied
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        {detail ? (
                          detail.issue ? (
                            <span className="text-xs font-semibold text-[#DC2626]">
                              {isDigestBad ? 'Digest mismatch' : isLinkBad ? 'Link mismatch' : 'Downstream affected'}
                            </span>
                          ) : (
                            <span className="text-xs font-semibold text-[#15803D]">Match verified</span>
                          )
                        ) : (
                          <span className="text-xs text-[#94A3B8]">Pending verification</span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSimulateTamper(ev.eventId)}
                          className="text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] transition-colors"
                        >
                          Edit event
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px] font-mono">
                      <div>
                        <span className="text-[#94A3B8] block mb-0.5">Previous Hash</span>
                        <span className="text-[#64748B] break-all">{ev.prevHash}</span>
                      </div>
                      <div>
                        <span className="text-[#94A3B8] block mb-0.5">Stored Event Hash</span>
                        <span className="text-[#172033] break-all">{ev.eventHash}</span>
                      </div>
                      {detail && (
                        <div className="lg:col-span-2">
                          <span className="text-[#94A3B8] block mb-0.5">Recomputed SHA-256 Hash</span>
                          <span
                            className={`break-all font-medium ${
                              isDigestBad ? 'text-[#DC2626]' : 'text-[#15803D]'
                            }`}
                          >
                            {detail.recomputedHash}
                          </span>
                        </div>
                      )}
                    </div>

                    {detail?.issue && (
                      <p className="mt-2.5 text-xs font-medium text-[#DC2626]">{detail.issue}</p>
                    )}
                  </div>

                  {idx < events.length - 1 && (
                    <div className="flex justify-center py-1">
                      <ArrowDown className="h-3.5 w-3.5 text-[#CBD5E1]" aria-hidden="true" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Verification Reports Table */}
      <div className="pf-card overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E5EAF1]">
          <h2 className="text-sm font-semibold text-[#172033]">Recent Verification Reports</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#E5EAF1] bg-[#F8FAFC] text-[#64748B]">
                <th className="py-2.5 px-5 font-medium">Check ID</th>
                <th className="py-2.5 px-3 font-medium">Execution</th>
                <th className="py-2.5 px-3 font-medium">Result</th>
                <th className="py-2.5 px-3 font-medium text-right">Valid Events</th>
                <th className="py-2.5 px-3 font-medium">First Break</th>
                <th className="py-2.5 px-3 font-medium">Checked By</th>
                <th className="py-2.5 px-5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5EAF1]">
              {history.slice(0, 10).map((chk) => (
                <tr
                  key={chk.checkId}
                  onClick={() => onSelectExecution(chk.executionId)}
                  className="hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                >
                  <td className="py-2.5 px-5 font-mono text-[#475569]">{chk.checkId}</td>
                  <td className="py-2.5 px-3 font-mono font-medium text-[#0D9488]">{chk.executionId}</td>
                  <td className="py-2.5 px-3">
                    <IntegrityStatusText status={chk.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#172033]">
                    {chk.validEventsCount} / {chk.totalEventsChecked}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[#64748B]">
                    {chk.firstBrokenEventId ? formatShortHash(chk.firstBrokenEventId, 14, 4) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-[#64748B] truncate max-w-[140px]">
                    {chk.checkedBy}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                    {formatDateTime(chk.checkedAt)}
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
