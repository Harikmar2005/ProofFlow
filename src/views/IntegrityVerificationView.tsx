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
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { ErrorState } from '../components/ui/StatePanels.tsx';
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
    void loadExecutionData(activeExec.executionId);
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
      let trustedPublicKeys: Record<string, string> | undefined;
      try {
        const keyRes = await fetch('/.well-known/proofflow-keys.json');
        if (keyRes.ok) {
          const keyData = (await keyRes.json()) as {
            keys?: Array<{ keyId?: string; publicKeyPem?: string }>;
          };
          const mapped: Record<string, string> = {};
          for (const k of keyData.keys ?? []) {
            if (k.keyId && k.publicKeyPem) {
              mapped[k.keyId] = k.publicKeyPem;
            }
          }
          if (Object.keys(mapped).length > 0) {
            trustedPublicKeys = mapped;
          }
        }
      } catch {
        // Offline / unreachable registry
      }
      const result = await verifyProofBundleInBrowser(
        parsed,
        trustedPublicKeys ? { trustedPublicKeys } : undefined,
      );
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
        keyTrustLevel: 'untrusted',
        signingKeyId: null,
        merkleRoot: null,
        issues: [err instanceof Error ? err.message : 'Failed to parse JSON proof bundle.'],
        summary: 'Unable to parse uploaded proof bundle JSON.',
      });
    }
  }

  function handleExportAuditReport() {
    if (!report) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      executionId: report.executionId,
      report,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `proofflow-audit-${report.executionId}-${report.checkId}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setFeedback(`Exported audit report for ${report.executionId}.`);
  }

  function statusBannerStyle(status: VerificationStatus): {
    container: string;
    heading: string;
    label: string;
  } {
    switch (status) {
      case 'verified':
        return {
          container: 'bg-pf-verified-bg border-pf-verified/35',
          heading: 'text-pf-verified-text',
          label: 'VERIFIED',
        };
      case 'invalid':
        return {
          container: 'bg-pf-warning-bg border-pf-warning/35',
          heading: 'text-pf-warning-text',
          label: 'INVALID CHAIN',
        };
      case 'empty':
        return {
          container: 'bg-pf-surface border-pf-border',
          heading: 'text-pf-secondary',
          label: 'EMPTY EXECUTION',
        };
      case 'unsupported_version':
        return {
          container: 'bg-pf-nav-active border-pf-accent/35',
          heading: 'text-pf-accent-text',
          label: 'UNSUPPORTED VERSION',
        };
      default:
        return {
          container: 'bg-pf-failed-bg border-pf-failed/40',
          heading: 'text-pf-failed-text',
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
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">
            Integrity Verification
          </h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Recalculate canonical SHA-256 digests, Merkle commitments, and chain linkage across
            events
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select execution to verify"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="pf-input px-3 py-2 text-xs font-mono max-w-xs"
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
            onClick={() => void handleVerify()}
            className="pf-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs disabled:opacity-60 whitespace-nowrap"
          >
            {verifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Verify Execution</span>
          </button>
        </div>
      </div>

      {/* Security Scope Notice */}
      <div className="pf-card bg-pf-nav-active border-pf-accent/25 px-4 py-3 flex items-start gap-2.5 text-xs text-pf-secondary">
        <Info className="h-4 w-4 text-pf-accent-text shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-pf-text font-medium">Verification Scope:</strong> SHA-256 hash
          chaining detects post-recording edits and broken links inside the event sequence. External
          origin authenticity and truncation resistance require Ed25519 signatures and pinned
          trusted keys or checkpoints.
        </p>
      </div>

      {/* Finalization & Offline Bundle Card */}
      {activeExec && (
        <div className="pf-card p-5 flex flex-col gap-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-pf-text">
                <Lock className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
                <span>Signed Commitment &amp; Offline Proof Bundle</span>
              </div>
              <p className="text-xs text-pf-secondary">
                Seal the event chain with a Merkle root and Ed25519 signature, export the bundle, or
                verify any bundle directly in your browser.
              </p>
              {activeExec.finalizedAt && (
                <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-pf-muted">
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
                  onClick={() => void handleFinalizeExecution()}
                  className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-60 whitespace-nowrap"
                >
                  {finalizing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>Finalize &amp; Sign</span>
                </button>
              )}
              <button
                type="button"
                disabled={downloadingBundle || !activeExec.finalizedAt}
                onClick={() => void handleDownloadProofBundle()}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-45 whitespace-nowrap"
              >
                {downloadingBundle ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Download Proof</span>
              </button>
              <button
                type="button"
                disabled={runningSuite || !activeExec.finalizedAt}
                onClick={() => void handleRunTamperSuite()}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs text-pf-accent-text disabled:opacity-45 whitespace-nowrap"
              >
                {runningSuite ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>8-Attack Suite</span>
              </button>
              <label className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs text-pf-verified-text cursor-pointer whitespace-nowrap">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Verify Offline</span>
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
            <div className="rounded-lg border border-pf-border bg-pf-bg p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-pf-text">
                  <ShieldCheck className="h-4 w-4 text-pf-verified-text" aria-hidden="true" />
                  <span>Non-Destructive Proof Bundle Tamper Suite</span>
                  <span className="font-mono font-normal text-pf-muted">
                    ({suiteReport.executionId})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSuiteReport(null)}
                  className="text-[11px] text-pf-secondary hover:text-pf-text"
                >
                  Dismiss
                </button>
              </div>
              <div className="overflow-x-auto rounded-lg border border-pf-border">
                <table className="w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                      <th className="py-2 px-3 font-medium">Scenario</th>
                      <th className="py-2 px-3 font-medium">Result</th>
                      <th className="py-2 px-3 font-medium">First Detection Signal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pf-border">
                    <tr className="bg-pf-verified-bg">
                      <td className="py-2 px-3 font-semibold text-pf-text">
                        Original Signed Bundle
                      </td>
                      <td className="py-2 px-3 font-mono font-semibold text-pf-verified-text">
                        {suiteReport.original.verified
                          ? 'VERIFIED'
                          : suiteReport.original.status.toUpperCase()}
                      </td>
                      <td className="py-2 px-3 text-pf-secondary">{suiteReport.original.summary}</td>
                    </tr>
                    {suiteReport.attacks.map((atk) => (
                      <tr key={atk.attackId}>
                        <td className="py-2 px-3">
                          <div className="font-medium text-pf-text">{atk.label}</div>
                          <div className="text-[10px] text-pf-muted">{atk.description}</div>
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold whitespace-nowrap">
                          {!atk.verification.verified ? (
                            <span className="text-pf-failed-text">
                              {atk.verification.status.toUpperCase()}
                            </span>
                          ) : (
                            <span className="text-pf-warning-text">BYPASSED</span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-pf-secondary max-w-md">
                          {atk.verification.issues[0] ?? atk.verification.summary}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {offlineResult &&
            (() => {
              const style = statusBannerStyle(offlineResult.status);
              return (
                <div className={`rounded-lg border px-4 py-3 text-xs ${style.container}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className={`flex items-center gap-1.5 font-semibold ${style.heading}`}>
                        <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>OFFLINE CHECK: {style.label}</span>
                        {offlineFileName && (
                          <span className="font-mono font-normal text-pf-secondary">
                            ({offlineFileName})
                          </span>
                        )}
                      </div>
                      <p className="text-pf-text">{offlineResult.summary}</p>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-pf-secondary">
                        <span>Chain: {offlineResult.chainStatus}</span>
                        <span>Merkle: {offlineResult.merkleValid ? 'valid' : 'invalid'}</span>
                        <span>Proofs: {offlineResult.merkleProofsValid ? 'valid' : 'invalid'}</span>
                        <span>
                          Signature: {offlineResult.signatureValid ? 'valid' : 'invalid'}
                        </span>
                        <span
                          className={
                            offlineResult.keyTrustLevel === 'trusted_registry'
                              ? 'text-pf-verified-text font-medium'
                              : offlineResult.keyTrustLevel === 'self_embedded'
                                ? 'text-pf-warning-text font-medium'
                                : 'text-pf-failed-text font-medium'
                          }
                        >
                          Key Trust: {offlineResult.keyTrustLevel}
                        </span>
                      </div>
                      {offlineResult.issues.length > 0 && (
                        <ul className="list-disc pl-4 text-[11px] text-pf-failed-text space-y-0.5 pt-1">
                          {offlineResult.issues.slice(0, 5).map((issue, idx) => (
                            <li key={idx}>{issue}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setOfflineResult(null)}
                      className="text-[11px] text-pf-secondary hover:text-pf-text shrink-0"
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
            <div className="flex items-center gap-2 text-xs font-semibold text-pf-text">
              <FlaskConical className="h-4 w-4 text-pf-accent-text" aria-hidden="true" />
              <span>Interactive Tampering Demonstration</span>
            </div>
            <p className="mt-1 text-xs text-pf-secondary">
              Modify a stored event payload without rehashing, then click{' '}
              <strong className="text-pf-text">Verify Execution</strong> to observe detection.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={tampering}
              onClick={() => void handleSimulateTamper()}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs text-pf-failed-text border-pf-failed/35 hover:bg-pf-failed-bg disabled:opacity-60 whitespace-nowrap"
            >
              {tampering ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>Modify Event</span>
            </button>
            {hasTamperedBackup && (
              <button
                type="button"
                disabled={restoring}
                onClick={() => void handleRestoreDemo()}
                className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-60 whitespace-nowrap"
              >
                {restoring ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Restore Original</span>
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          className="rounded-lg bg-pf-warning-bg border border-pf-warning/30 px-4 py-3 text-xs text-pf-warning-text"
        >
          {feedback}
        </div>
      )}
      {error && <ErrorState message={error} />}

      {/* Verification Result Banner */}
      {report &&
        (() => {
          const banner = statusBannerStyle(report.status);
          return (
            <div className={`rounded-xl border px-5 py-4 ${banner.container}`}>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  {report.status === 'verified' ? (
                    <CheckCircle2
                      className="h-5 w-5 text-pf-verified-text shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                  ) : (
                    <ShieldAlert
                      className={`h-5 w-5 shrink-0 mt-0.5 ${banner.heading}`}
                      aria-hidden="true"
                    />
                  )}
                  <div>
                    <h2 className={`text-sm font-semibold ${banner.heading}`}>{banner.label}</h2>
                    <p className="mt-0.5 text-xs text-pf-text">{report.summary}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-pf-secondary tabular-nums">
                      <span>Check {report.checkId}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {report.validEventsCount} / {report.totalEventsChecked} valid
                      </span>
                      {report.firstBrokenEventId && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-pf-failed-text">
                            First break: {report.firstBrokenEventId}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{formatDateTime(report.checkedAt)}</span>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={handleExportAuditReport}
                    className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs whitespace-nowrap"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Export Audit</span>
                  </button>
                  {activeExec && (
                    <button
                      type="button"
                      onClick={() => onInspectExecution(activeExec.executionId)}
                      className="text-xs font-medium text-pf-accent-text hover:text-pf-accent whitespace-nowrap"
                    >
                      Inspect Graph
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })()}

      {/* Hash-Chain Inspection */}
      <div className="pf-card p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Hash-Chain Event Inspection</h2>
            <p className="text-xs text-pf-secondary">
              Event N hash = SHA-256(Canonical Event N Payload + Event N−1 Hash)
            </p>
          </div>
          <span className="text-xs font-mono text-pf-muted tabular-nums">
            {events.length} event(s)
          </span>
        </div>

        {loadingEvents ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
          </div>
        ) : (
          <div className="space-y-2">
            {events.map((ev, idx) => {
              const detail = detailMap.get(ev.eventId);
              const isDigestBad = detail ? !detail.digestValid : false;
              const isLinkBad = detail ? !detail.prevLinkValid : false;
              const isUpstreamBroken = Boolean(detail && detail.issue && !isDigestBad && !isLinkBad);

              let cardStyle = 'border-pf-border bg-pf-surface';
              if (isDigestBad) cardStyle = 'border-pf-failed/50 bg-pf-failed-bg';
              else if (isLinkBad || isUpstreamBroken)
                cardStyle = 'border-pf-warning/45 bg-pf-warning-bg';
              else if (detail?.digestValid && detail?.prevLinkValid)
                cardStyle = 'border-pf-verified/30 bg-pf-verified-bg';

              return (
                <div key={ev.eventId}>
                  <div className={`rounded-xl border p-4 ${cardStyle}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono text-pf-muted tabular-nums">
                          #{idx + 1}
                        </span>
                        <span className="text-xs font-medium text-pf-text">{ev.label}</span>
                        <span className="text-[11px] font-mono text-pf-accent-text">{ev.eventId}</span>
                        {ev.hashVersion && (
                          <span className="text-[11px] font-mono text-pf-muted">
                            · {ev.hashVersion}
                          </span>
                        )}
                        {ev.isTamperedDemo && (
                          <span className="text-[11px] text-pf-failed-text">· Demo edit applied</span>
                        )}
                      </div>

                      <div className="flex items-center gap-3 text-xs">
                        {detail ? (
                          detail.issue ? (
                            <span className="font-medium text-pf-failed-text">
                              {isDigestBad
                                ? 'Digest mismatch'
                                : isLinkBad
                                  ? 'Link mismatch'
                                  : 'Downstream affected'}
                            </span>
                          ) : (
                            <span className="font-medium text-pf-verified-text">Verified</span>
                          )
                        ) : (
                          <span className="text-pf-muted">Pending</span>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleSimulateTamper(ev.eventId)}
                          className="text-[11px] font-medium text-pf-secondary hover:text-pf-failed-text transition-colors"
                        >
                          Edit event
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                      <HashDisplay label="Previous Hash" value={ev.prevHash} />
                      <HashDisplay
                        label="Stored Event Hash"
                        value={ev.eventHash}
                        tone={isDigestBad ? 'failed' : detail?.digestValid ? 'verified' : 'default'}
                      />
                      {detail && (
                        <HashDisplay
                          className="lg:col-span-2"
                          label="Recomputed SHA-256 Hash"
                          value={detail.recomputedHash}
                          tone={isDigestBad ? 'failed' : 'verified'}
                        />
                      )}
                    </div>

                    {detail?.issue && (
                      <p className="mt-2.5 text-xs font-medium text-pf-failed-text">{detail.issue}</p>
                    )}
                  </div>

                  {idx < events.length - 1 && (
                    <div className="flex justify-center py-1">
                      <ArrowDown className="h-3.5 w-3.5 text-pf-border-hover" aria-hidden="true" />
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
        <div className="px-5 py-3.5 border-b border-pf-border">
          <h2 className="text-sm font-semibold text-pf-text">Recent Verification Reports</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-pf-border bg-pf-surface text-pf-muted">
                <th className="py-2.5 px-5 font-medium">Check ID</th>
                <th className="py-2.5 px-3 font-medium">Execution</th>
                <th className="py-2.5 px-3 font-medium">Result</th>
                <th className="py-2.5 px-3 font-medium text-right">Valid</th>
                <th className="py-2.5 px-3 font-medium">First Break</th>
                <th className="py-2.5 px-3 font-medium">Checked By</th>
                <th className="py-2.5 px-5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-pf-border">
              {history.slice(0, 10).map((chk) => (
                <tr
                  key={chk.checkId}
                  onClick={() => onSelectExecution(chk.executionId)}
                  className="hover:bg-pf-surface transition-colors cursor-pointer"
                >
                  <td className="py-2.5 px-5 font-mono text-pf-secondary">{chk.checkId}</td>
                  <td className="py-2.5 px-3 font-mono font-medium text-pf-accent-text">
                    {chk.executionId}
                  </td>
                  <td className="py-2.5 px-3">
                    <IntegrityStatusText status={chk.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-pf-text">
                    {chk.validEventsCount} / {chk.totalEventsChecked}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-pf-muted">
                    {chk.firstBrokenEventId ? formatShortHash(chk.firstBrokenEventId, 14, 4) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-pf-secondary truncate max-w-[140px]">
                    {chk.checkedBy}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums text-pf-muted whitespace-nowrap">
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
