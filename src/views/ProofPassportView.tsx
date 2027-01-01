import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileBadge2,
  FileText,
  Globe,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  ExecutionSummary,
  ProofPassportDTO,
  ProofPassportVerifyResultDTO,
  PublicProofListItemDTO,
} from '../shared/types.ts';
import { apiFetch, authFetch } from '../lib/firebase.ts';
import { parseJsonResponse } from '../lib/api-response.ts';
import { copyToClipboard, formatDateTime, formatShortHash } from '../lib/format.ts';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';
import { ConfirmDialog } from '../components/ui/ConfirmDialog.tsx';
import { EmptyState, ErrorState } from '../components/ui/StatePanels.tsx';

interface ProofPassportViewProps {
  executions: ExecutionSummary[];
  selectedExecutionId: string | null;
  onSelectExecution: (executionId: string) => void;
  onOpenPublicProof: (shareId: string) => void;
}

export function ProofPassportView({
  executions,
  selectedExecutionId,
  onSelectExecution,
  onOpenPublicProof,
}: ProofPassportViewProps) {
  const activeExec = useMemo(
    () => executions.find((e) => e.executionId === selectedExecutionId) ?? executions[0] ?? null,
    [executions, selectedExecutionId],
  );

  const [passport, setPassport] = useState<ProofPassportDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [verifyFileName, setVerifyFileName] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<ProofPassportVerifyResultDTO | null>(null);
  const [verifyingUpload, setVerifyingUpload] = useState(false);

  const [shares, setShares] = useState<PublicProofListItemDTO[]>([]);
  const [shareTitle, setShareTitle] = useState('');
  const [creatingShare, setCreatingShare] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<PublicProofListItemDTO | null>(null);
  const [revoking, setRevoking] = useState(false);

  useEffect(() => {
    if (!activeExec) return;
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const res = await apiFetch(
          `/api/v1/executions/${encodeURIComponent(activeExec!.executionId)}/passport`,
        );
        const data = await parseJsonResponse<ProofPassportDTO>(
          res,
          'Failed to load Proof Passport',
        );
        if (!cancelled) setPassport(data);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load Proof Passport.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [activeExec?.executionId]);

  async function loadShares() {
    try {
      const res = await authFetch('/api/v1/public-proofs');
      if (res.ok) {
        const data = await parseJsonResponse<{ shares?: PublicProofListItemDTO[] }>(
          res,
          'Failed to load public proofs',
        );
        setShares(data.shares ?? []);
      }
    } catch {
      // Guest user — public share management requires sign-in.
    }
  }

  useEffect(() => {
    void loadShares();
  }, []);

  function handleDownloadJson() {
    if (!passport) return;
    const blob = new Blob([JSON.stringify(passport, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proofflow-passport-${passport.executionId}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setFeedback(`Exported Proof Passport JSON for ${passport.executionId}.`);
  }

  async function handleDownloadMarkdown() {
    if (!activeExec) return;
    try {
      const res = await apiFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/passport/report`,
      );
      if (!res.ok) throw new Error('Could not generate audit report.');
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `proofflow-audit-report-${activeExec.executionId}.md`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setFeedback(`Downloaded audit report (.md) for ${activeExec.executionId}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to download audit report.');
    }
  }

  async function handleVerifyUpload(file: File | null) {
    if (!file) return;
    setVerifyingUpload(true);
    setVerifyFileName(file.name);
    setError(null);
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as unknown;
      const res = await apiFetch('/api/v1/passport/verify', {
        method: 'POST',
        body: JSON.stringify({ passport: parsed }),
      });
      const data = await parseJsonResponse<{ result: ProofPassportVerifyResultDTO }>(
        res,
        'Passport verification failed',
      );
      setVerifyResult(data.result);
    } catch (err) {
      setVerifyResult({
        internallyConsistent: false,
        matchesTrustedCheckpoint: false,
        keyTrustLevel: 'unsigned',
        checkpointStatus: 'unavailable',
        status: 'invalid',
        executionId: null,
        passportSchemaVersion: null,
        checks: [],
        issues: [err instanceof Error ? err.message : 'Invalid Proof Passport JSON file.'],
        summary: 'Unable to parse or verify the uploaded Proof Passport.',
      });
    } finally {
      setVerifyingUpload(false);
    }
  }

  async function handleCreatePublicShare(e: React.FormEvent) {
    e.preventDefault();
    if (!activeExec) return;
    setCreatingShare(true);
    setError(null);
    setFeedback(null);
    try {
      const res = await authFetch(
        `/api/v1/executions/${encodeURIComponent(activeExec.executionId)}/public-proof`,
        {
          method: 'POST',
          body: JSON.stringify({
            title: shareTitle.trim() || `${activeExec.workflowName} Proof`,
          }),
        },
      );
      if (res.status === 401) {
        throw new Error('Please sign in first to publish a public verification link.');
      }
      const data = await parseJsonResponse<{ share: { shareId: string } }>(
        res,
        'Failed to publish public proof',
      );
      setShareTitle('');
      setFeedback(`Published public verification link: ${data.share.shareId}`);
      await loadShares();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not publish public proof link.');
    } finally {
      setCreatingShare(false);
    }
  }

  async function confirmRevokeShare() {
    if (!pendingRevoke) return;
    setRevoking(true);
    setError(null);
    try {
      const res = await authFetch(
        `/api/v1/public-proofs/${encodeURIComponent(pendingRevoke.shareId)}/revoke`,
        { method: 'POST' },
      );
      await parseJsonResponse(res, 'Could not revoke link');
      setFeedback(`Revoked public proof link ${pendingRevoke.shareId}.`);
      setPendingRevoke(null);
      await loadShares();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke public proof link.');
    } finally {
      setRevoking(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Proof Passport</h1>
          <p className="mt-1 text-sm text-pf-secondary">
            Export portable, redacted verification certificates and manage revocable public proof links
          </p>
        </div>

        <select
          aria-label="Select execution for Proof Passport"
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

      {/* Digital Verification Certificate Card */}
      <div className="pf-card overflow-hidden">
        <div className="px-6 py-5 bg-pf-surface border-b border-pf-border flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-pf-nav-active border border-pf-accent/30 flex items-center justify-center shrink-0">
              <FileBadge2 className="h-5 w-5 text-pf-accent-text" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-pf-text">
                Digital Verification Certificate
              </h2>
              <p className="text-xs text-pf-secondary">
                Schema <span className="font-mono text-pf-text">pf-passport-v1</span> · Redacted,
                zero private keys or credentials embedded
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!passport || loading}
              onClick={handleDownloadJson}
              className="pf-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download JSON</span>
            </button>
            <button
              type="button"
              disabled={!activeExec || loading}
              onClick={() => void handleDownloadMarkdown()}
              className="pf-btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Audit Report (.md)</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-pf-accent" />
          </div>
        ) : passport ? (
          <div className="p-6 space-y-5">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Verification Status</div>
                <div
                  className={`mt-1 text-sm font-semibold uppercase inline-flex items-center gap-1.5 ${
                    passport.verificationResult.status === 'verified'
                      ? 'text-pf-verified-text'
                      : passport.verificationResult.status === 'tampered' ||
                          passport.verificationResult.status === 'invalid'
                        ? 'text-pf-failed-text'
                        : 'text-pf-warning-text'
                  }`}
                >
                  {passport.verificationResult.status === 'verified' ? (
                    <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>{passport.verificationResult.status}</span>
                </div>
                <div className="text-[11px] font-mono text-pf-muted mt-0.5 tabular-nums">
                  {passport.verificationResult.validEventsCount}/
                  {passport.verificationResult.totalEventsChecked} events valid
                </div>
              </div>

              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Trust Score</div>
                <div className="mt-1 font-mono text-base font-semibold text-pf-text tabular-nums">
                  {passport.trustScore.overallScore} / 100
                </div>
                <div className="text-[11px] uppercase text-pf-secondary">
                  {passport.trustScore.assuranceLevel} assurance
                </div>
              </div>

              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Recorded Scope</div>
                <div className="mt-1 font-mono text-sm font-semibold text-pf-text tabular-nums">
                  {passport.eventCount} events · {passport.agents.length} agents
                </div>
                <div className="text-[11px] text-pf-muted mt-0.5">
                  {passport.trustedCheckpointReferences.length} checkpoint ref(s)
                </div>
              </div>

              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Digital Signature</div>
                <div className="mt-1 text-sm font-medium text-pf-text truncate">
                  {passport.signature ? `Ed25519` : 'Unsigned'}
                </div>
                <div className="text-[11px] font-mono text-pf-muted truncate mt-0.5">
                  {passport.signature ? passport.signature.keyId : 'No signing key attached'}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <HashDisplay
                label="Merkle / Terminal Root"
                value={passport.merkleRoot || 'Not finalized'}
                tone={passport.merkleRoot ? 'accent' : 'default'}
              />
              <HashDisplay
                label="Execution ID & Issued Timestamp"
                value={`${passport.executionId} · ${formatDateTime(passport.issuedAt)}`}
                tone="default"
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* Upload & Verify Passport */}
      <div className="pf-card p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Verify Uploaded Proof Passport</h2>
            <p className="text-xs text-pf-secondary">
              Re-computes internal hash-chain consistency and checks against server checkpoints.
            </p>
          </div>
          <label className="pf-btn-secondary inline-flex items-center gap-2 px-4 py-2 text-xs cursor-pointer shrink-0">
            {verifyingUpload ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-pf-accent" />
            ) : (
              <Upload className="h-3.5 w-3.5 text-pf-accent-text" aria-hidden="true" />
            )}
            <span>Upload JSON</span>
            <input
              type="file"
              accept="application/json,.json"
              className="sr-only"
              onChange={(e) => {
                void handleVerifyUpload(e.target.files?.[0] ?? null);
                e.currentTarget.value = '';
              }}
            />
          </label>
        </div>

        {verifyResult && (
          <div
            className={`rounded-xl border p-4 space-y-3 text-xs ${
              verifyResult.status === 'verified'
                ? 'bg-pf-verified-bg border-pf-verified/30'
                : verifyResult.status === 'tampered' || verifyResult.status === 'invalid'
                  ? 'bg-pf-failed-bg border-pf-failed/35'
                  : 'bg-pf-warning-bg border-pf-warning/35'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2 font-semibold text-pf-text">
                  {verifyResult.status === 'verified' ? (
                    <CheckCircle2 className="h-4 w-4 text-pf-verified-text" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-pf-failed-text" aria-hidden="true" />
                  )}
                  <span>
                    {verifyResult.status.toUpperCase()}
                    {verifyFileName ? ` · ${verifyFileName}` : ''}
                  </span>
                </div>
                <p className="text-pf-text">{verifyResult.summary}</p>
                <div className="flex flex-wrap gap-3 font-mono text-[11px] text-pf-secondary">
                  <span>Consistent: {verifyResult.internallyConsistent ? 'Yes' : 'No'}</span>
                  <span>Checkpoint: {verifyResult.checkpointStatus}</span>
                  <span>Key Trust: {verifyResult.keyTrustLevel}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVerifyResult(null)}
                className="text-[11px] text-pf-secondary hover:text-pf-text"
              >
                Dismiss
              </button>
            </div>
            {verifyResult.checks.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 pt-1">
                {verifyResult.checks.map((c) => (
                  <div key={c.id} className="rounded-lg bg-pf-bg border border-pf-border p-2.5">
                    <div className="flex items-center justify-between font-medium text-pf-text">
                      <span>{c.label}</span>
                      <span
                        className={`text-[10px] font-mono font-semibold ${
                          c.passed === true
                            ? 'text-pf-verified-text'
                            : c.passed === false
                              ? 'text-pf-failed-text'
                              : 'text-pf-muted'
                        }`}
                      >
                        {c.passed === true ? 'PASS' : c.passed === false ? 'FAIL' : 'N/A'}
                      </span>
                    </div>
                    <p className="text-[11px] text-pf-muted mt-0.5">{c.detail}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Public Proof Share Links */}
      <div className="pf-card p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Globe className="h-5 w-5 text-pf-accent-text shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-pf-text">Public Proof Verification Links</h2>
            <p className="text-xs text-pf-secondary">
              Workflows stay private by default. Shared links expose only summary status, proof
              fingerprint, agent count, and integrity outcome.
            </p>
          </div>
        </div>

        <form onSubmit={handleCreatePublicShare} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            value={shareTitle}
            onChange={(e) => setShareTitle(e.target.value)}
            placeholder="Optional public title (e.g. Q4 Compliance Audit)"
            aria-label="Public proof title"
            className="pf-input flex-1 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={!activeExec || creatingShare}
            className="pf-btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs disabled:opacity-50 shrink-0"
          >
            {creatingShare ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Publish Link</span>
          </button>
        </form>

        {shares.length === 0 ? (
          <div className="rounded-xl bg-pf-bg border border-pf-border">
            <EmptyState
              icon={Globe}
              title="No public verification links"
              description="Sign in and publish a shareable link above to let auditors verify this run."
            />
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-pf-border">
            <table className="w-full text-left text-xs">
              <thead className="bg-pf-surface border-b border-pf-border text-pf-muted">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Share ID / Title</th>
                  <th className="py-2.5 px-3 font-medium">Fingerprint</th>
                  <th className="py-2.5 px-3 font-medium">Status</th>
                  <th className="py-2.5 px-3 font-medium">Created</th>
                  <th className="py-2.5 px-4 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pf-border">
                {shares.map((sh) => {
                  const shareUrl = `${window.location.origin}/?proof=${encodeURIComponent(sh.shareId)}`;
                  return (
                    <tr key={sh.shareId} className="hover:bg-pf-surface">
                      <td className="py-3 px-4">
                        <div className="font-medium text-pf-text">{sh.title}</div>
                        <div className="font-mono text-[10px] text-pf-muted">
                          {sh.shareId} · {sh.executionId}
                        </div>
                      </td>
                      <td className="py-3 px-3 font-mono text-[11px] text-pf-secondary">
                        {formatShortHash(sh.proofFingerprint, 8, 6)}
                      </td>
                      <td className="py-3 px-3">
                        <span
                          className={`text-[11px] font-medium ${
                            sh.isRevoked ? 'text-pf-failed-text' : 'text-pf-verified-text'
                          }`}
                        >
                          {sh.isRevoked ? 'Revoked' : 'Active'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-[11px] font-mono text-pf-muted whitespace-nowrap">
                        {formatDateTime(sh.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-3">
                        <button
                          type="button"
                          onClick={() => onOpenPublicProof(sh.shareId)}
                          className="inline-flex items-center gap-1 text-pf-accent-text hover:text-pf-accent font-medium"
                        >
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          <span>View</span>
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await copyToClipboard(shareUrl);
                            setCopiedId(sh.shareId);
                            setTimeout(() => setCopiedId(null), 1500);
                          }}
                          className="inline-flex items-center gap-1 text-pf-secondary hover:text-pf-text"
                        >
                          {copiedId === sh.shareId ? (
                            <Check className="h-3 w-3 text-pf-verified-text" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3 w-3" aria-hidden="true" />
                          )}
                          <span>{copiedId === sh.shareId ? 'Copied' : 'Copy'}</span>
                        </button>
                        {!sh.isRevoked && (
                          <button
                            type="button"
                            onClick={() => setPendingRevoke(sh)}
                            className="inline-flex items-center gap-1 text-pf-failed-text hover:text-pf-failed-text"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            <span>Revoke</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(pendingRevoke)}
        title="Revoke public proof link?"
        description={
          pendingRevoke
            ? `External viewers will no longer be able to verify "${pendingRevoke.title}" via ${pendingRevoke.shareId}. This action cannot be undone.`
            : ''
        }
        confirmLabel={revoking ? 'Revoking…' : 'Revoke Link'}
        destructive
        loading={revoking}
        onConfirm={() => void confirmRevokeShare()}
        onCancel={() => setPendingRevoke(null)}
      />
    </div>
  );
}
