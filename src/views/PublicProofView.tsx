import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { PublicProofSnapshotDTO } from '../shared/types.ts';
import { formatDateTime } from '../lib/format.ts';
import { buildApiUrl, isJsonContentType, parseJsonResponse } from '../lib/api-response.ts';
import { BrandMark } from '../components/BrandMark.tsx';
import { HashDisplay } from '../components/ui/HashDisplay.tsx';

interface PublicProofViewProps {
  shareId: string;
  onBack: () => void;
}

export function PublicProofView({ shareId, onBack }: PublicProofViewProps) {
  const [proof, setProof] = useState<PublicProofSnapshotDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [revoked, setRevoked] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setError(null);
      setRevoked(false);
      try {
        const res = await fetch(buildApiUrl(`/api/v1/public/proof/${encodeURIComponent(shareId)}`));
        if (!res.ok && isJsonContentType(res.headers.get('content-type'))) {
          const errData = (await res.json().catch(() => null)) as { isRevoked?: boolean; error?: string } | null;
          if (errData?.isRevoked) setRevoked(true);
          throw new Error(errData?.error || 'Public proof not found.');
        }
        const data = await parseJsonResponse<{ publicProof: PublicProofSnapshotDTO }>(
          res,
          'Public proof not found',
        );
        if (!cancelled) setProof(data.publicProof);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load public proof.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [shareId]);

  function handleDownload() {
    if (!proof) return;
    const blob = new Blob([JSON.stringify(proof, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proofflow-public-proof-${proof.shareId}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="min-h-screen bg-pf-bg text-pf-text p-6 sm:p-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <BrandMark className="h-7 w-7" />
            <div>
              <div className="font-semibold text-base font-display tracking-tight">ProofFlow</div>
              <div className="text-[11px] text-pf-muted">Public Verification Record</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onBack}
            className="pf-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Open Dashboard</span>
          </button>
        </div>

        {loading ? (
          <div className="pf-card py-20 flex justify-center">
            <Loader2 className="h-6 w-6 animate-spin text-pf-accent" />
          </div>
        ) : error ? (
          <div className="pf-card p-10 text-center space-y-3">
            <ShieldAlert className="h-10 w-10 text-pf-failed-text mx-auto" aria-hidden="true" />
            <h1 className="text-lg font-semibold text-pf-text">
              {revoked ? 'Verification Link Revoked' : 'Proof Unavailable'}
            </h1>
            <p className="text-xs text-pf-secondary">{error}</p>
          </div>
        ) : proof ? (
          <div className="pf-card p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-pf-border pb-5">
              <div className="space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider">
                  {proof.verificationStatus === 'verified' ? (
                    <ShieldCheck className="h-4 w-4 text-pf-verified-text" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="h-4 w-4 text-pf-failed-text" aria-hidden="true" />
                  )}
                  <span
                    className={
                      proof.verificationStatus === 'verified' ? 'text-pf-verified-text' : 'text-pf-failed-text'
                    }
                  >
                    {proof.verificationStatus}
                  </span>
                </div>
                <h1 className="text-xl font-semibold text-pf-text">
                  {proof.workflowSummary.title}
                </h1>
                <p className="text-xs text-pf-muted font-mono">
                  {proof.shareId} · {proof.workflowSummary.workflowName}
                </p>
              </div>
              <button
                type="button"
                onClick={handleDownload}
                className="pf-btn-primary inline-flex items-center gap-1.5 px-4 py-2 text-xs shrink-0"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Download JSON</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Assurance Score</div>
                <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                  {proof.assuranceScore} / 100
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Agents</div>
                <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                  {proof.agentCount}
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Events Verified</div>
                <div className="mt-1 font-mono text-lg font-semibold text-pf-text tabular-nums">
                  {proof.eventCount}
                </div>
              </div>
              <div className="rounded-lg bg-pf-bg border border-pf-border p-3.5">
                <div className="text-pf-muted">Signature</div>
                <div className="mt-1 font-medium text-sm text-pf-text">
                  {proof.signed ? 'Ed25519' : 'Unsigned'}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <HashDisplay
                label="Proof Fingerprint"
                value={proof.proofFingerprint}
                tone="accent"
              />
              <HashDisplay
                label="Merkle Root"
                value={proof.merkleRoot ?? 'None'}
                tone={proof.merkleRoot ? 'verified' : 'default'}
              />
              <HashDisplay
                label="Terminal Event Hash"
                value={proof.terminalEventHash ?? 'None'}
              />
              <div className="text-xs font-mono text-pf-muted pt-1">
                Recorded: {formatDateTime(proof.recordedAt)}
              </div>
            </div>

            <p className="text-[11px] text-pf-muted leading-relaxed border-t border-pf-border pt-4">
              {proof.privacyNotice}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
