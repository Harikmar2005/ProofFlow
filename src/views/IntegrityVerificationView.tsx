import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  CheckCircle2,
  FlaskConical,
  Info,
  Loader2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {
  ExecutionEventDTO,
  ExecutionSummary,
  IntegrityCheckDTO,
} from '../shared/types.ts';
import { apiFetch } from '../lib/firebase.ts';
import { formatDateTime, formatShortHash } from '../lib/format.ts';
import { IntegrityStatusText } from '../components/StatusIndicator.tsx';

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
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Cryptographic Integrity Verification
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Recalculate canonical SHA-256 digests and validate previous-hash chain linkage across stored events
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Select execution to verify"
            value={activeExec?.executionId ?? ''}
            onChange={(e) => onSelectExecution(e.target.value)}
            className="rounded-lg bg-[#111826] border border-slate-700/80 px-3 py-2 text-xs font-mono text-slate-100 focus:border-blue-500 focus:outline-none max-w-xs"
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
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-cyan-600 rounded-lg hover:bg-cyan-500 disabled:opacity-60 transition-colors whitespace-nowrap"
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
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 px-4 py-3 flex items-start gap-3 text-xs text-slate-300">
        <Info className="h-4 w-4 text-cyan-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong className="text-white font-medium">Verification scope:</strong> SHA-256 hash chaining detects post-recording modifications and broken links within the available event chain. Hash chaining alone does not prove external origin authenticity or prevent complete chain deletion/truncation without external anchoring or digital signatures.
        </p>
      </div>

      {/* Interactive Tamper Demo Controls */}
      {activeExec && (
        <div className="rounded-xl bg-[#111826] border border-slate-800/80 px-5 py-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <FlaskConical className="h-4 w-4 text-violet-400" />
              <span>Interactive Tampering Demonstration</span>
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Intentionally modify a recorded event payload in PostgreSQL without rehashing, then click <span className="text-slate-200 font-medium">VERIFY EXECUTION</span> to observe detection.
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              disabled={tampering}
              onClick={() => handleSimulateTamper()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-rose-300 bg-rose-500/10 border border-rose-500/35 rounded-lg hover:bg-rose-500/20 disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              {tampering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
              <span>Modify Event</span>
            </button>
            {hasTamperedBackup && (
              <button
                type="button"
                disabled={restoring}
                onClick={handleRestoreDemo}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-200 bg-[#0B0F17] border border-slate-700 rounded-lg hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
              >
                {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                <span>Restore Original</span>
              </button>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div className="rounded-xl bg-[#111826] border border-amber-500/40 px-4 py-3 text-xs text-amber-300">
          {feedback}
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-[#111826] border border-rose-500/40 px-4 py-3 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Verification Result Banner */}
      {report && (
        <div
          className={`rounded-xl border px-5 py-4 ${
            report.status === 'verified'
              ? 'bg-emerald-500/10 border-emerald-500/40'
              : 'bg-rose-500/10 border-rose-500/40'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              {report.status === 'verified' ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-rose-400 shrink-0 mt-0.5" />
              )}
              <div>
                <h2
                  className={`text-sm font-semibold ${
                    report.status === 'verified' ? 'text-emerald-300' : 'text-rose-300'
                  }`}
                >
                  {report.status === 'verified' ? 'VERIFIED' : 'TAMPERING DETECTED'}
                </h2>
                <p className="mt-0.5 text-xs text-slate-200">{report.summary}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                  <span>Check {report.checkId}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {report.validEventsCount} / {report.totalEventsChecked} valid records
                  </span>
                  {report.firstBrokenEventId && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-rose-300">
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
                className="text-xs font-medium text-cyan-300 hover:underline whitespace-nowrap shrink-0"
              >
                Inspect Graph
              </button>
            )}
          </div>
        </div>
      )}

      {/* Visual SHA-256 Hash Chain */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 p-5">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-sm font-semibold text-white">Hash-Chain Event Inspection</h2>
            <p className="text-xs text-slate-400">
              Event N hash = SHA-256(Canonical Event N Payload + Event N−1 Hash)
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 tabular-nums">
            {events.length} chained record(s)
          </span>
        </div>

        {loadingEvents ? (
          <div className="py-12 flex justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-cyan-400" />
          </div>
        ) : (
          <div className="space-y-2">
            {events.map((ev, idx) => {
              const detail = detailMap.get(ev.eventId);
              const isDigestBad = detail ? !detail.digestValid : false;
              const isLinkBad = detail ? !detail.prevLinkValid : false;
              const isUpstreamBroken = Boolean(detail && detail.issue && !isDigestBad && !isLinkBad);

              let cardStyle = 'border-slate-800 bg-[#0B0F17]';
              if (isDigestBad) cardStyle = 'border-rose-500/70 bg-rose-500/5';
              else if (isLinkBad || isUpstreamBroken) cardStyle = 'border-amber-500/50 bg-amber-500/5';
              else if (detail?.digestValid && detail?.prevLinkValid) cardStyle = 'border-emerald-500/35 bg-[#0B0F17]';

              return (
                <div key={ev.eventId}>
                  <div className={`rounded-xl border p-4 ${cardStyle}`}>
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-xs font-mono text-slate-500 tabular-nums">
                          Event {idx + 1}
                        </span>
                        <span className="text-xs font-semibold text-white">{ev.label}</span>
                        <span className="text-[11px] font-mono text-cyan-400">{ev.eventId}</span>
                        {ev.isTamperedDemo && (
                          <span className="text-[11px] text-rose-400 font-medium">
                            · Demo edit applied
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-3">
                        {detail ? (
                          detail.issue ? (
                            <span className="text-xs font-medium text-rose-400">
                              {isDigestBad ? 'Digest mismatch' : isLinkBad ? 'Link mismatch' : 'Downstream affected'}
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-emerald-400">Match verified</span>
                          )
                        ) : (
                          <span className="text-xs text-slate-500">Pending verification</span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleSimulateTamper(ev.eventId)}
                          className="text-[11px] text-slate-400 hover:text-rose-300 transition-colors"
                        >
                          Edit event
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-3 text-[11px] font-mono">
                      <div>
                        <span className="text-slate-500 block mb-0.5">Previous Hash</span>
                        <span className="text-slate-400 break-all">{ev.prevHash}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block mb-0.5">Stored Event Hash</span>
                        <span className="text-slate-200 break-all">{ev.eventHash}</span>
                      </div>
                      {detail && (
                        <div className="lg:col-span-2">
                          <span className="text-slate-500 block mb-0.5">Recomputed SHA-256 Hash</span>
                          <span
                            className={`break-all ${
                              isDigestBad ? 'text-rose-300' : 'text-emerald-300'
                            }`}
                          >
                            {detail.recomputedHash}
                          </span>
                        </div>
                      )}
                    </div>

                    {detail?.issue && (
                      <p className="mt-2.5 text-xs text-rose-300">{detail.issue}</p>
                    )}
                  </div>

                  {idx < events.length - 1 && (
                    <div className="flex justify-center py-1">
                      <ArrowDown className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Recent Verification Reports Table */}
      <div className="rounded-xl bg-[#111826] border border-slate-800/80 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800/70">
          <h2 className="text-sm font-semibold text-white">Recent Verification Reports</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-slate-400">
                <th className="py-2.5 px-5 font-medium">Check ID</th>
                <th className="py-2.5 px-3 font-medium">Execution</th>
                <th className="py-2.5 px-3 font-medium">Result</th>
                <th className="py-2.5 px-3 font-medium text-right">Valid Events</th>
                <th className="py-2.5 px-3 font-medium">First Break</th>
                <th className="py-2.5 px-3 font-medium">Checked By</th>
                <th className="py-2.5 px-5 font-medium text-right">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {history.slice(0, 10).map((chk) => (
                <tr
                  key={chk.checkId}
                  onClick={() => onSelectExecution(chk.executionId)}
                  className="hover:bg-[#172133]/70 transition-colors cursor-pointer"
                >
                  <td className="py-2.5 px-5 font-mono text-slate-300">{chk.checkId}</td>
                  <td className="py-2.5 px-3 font-mono text-cyan-400">{chk.executionId}</td>
                  <td className="py-2.5 px-3">
                    <IntegrityStatusText status={chk.status} />
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-300">
                    {chk.validEventsCount} / {chk.totalEventsChecked}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-400">
                    {chk.firstBrokenEventId ? formatShortHash(chk.firstBrokenEventId, 14, 4) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-slate-400 truncate max-w-[140px]">
                    {chk.checkedBy}
                  </td>
                  <td className="py-2.5 px-5 text-right font-mono tabular-nums text-slate-400 whitespace-nowrap">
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
