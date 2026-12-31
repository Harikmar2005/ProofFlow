import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Info,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  XCircle,
} from 'lucide-react';
import type { AnomalySeverity, AnomalyStatus, ExecutionStatus, IntegrityStatus } from '../shared/types.ts';

export function ExecutionStatusText({ status }: { status: ExecutionStatus | string }) {
  if (status === 'success' || status === 'active') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{status === 'active' ? 'Active' : 'Success'}</span>
      </span>
    );
  }
  if (status === 'failed' || status === 'timeout') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{status === 'timeout' ? 'Timeout' : 'Failed'}</span>
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Running</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="capitalize">{status}</span>
    </span>
  );
}

export function IntegrityStatusText({ status }: { status: IntegrityStatus | string }) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400 whitespace-nowrap">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Verified</span>
      </span>
    );
  }
  if (status === 'tampered') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Tampering detected</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
      <ShieldQuestion className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Unverified</span>
    </span>
  );
}

export function SeverityText({ severity }: { severity: AnomalySeverity | string }) {
  switch (severity) {
    case 'critical':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-400 whitespace-nowrap">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Critical</span>
        </span>
      );
    case 'high':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-orange-400 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>High</span>
        </span>
      );
    case 'medium':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 whitespace-nowrap">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Medium</span>
        </span>
      );
    case 'low':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-400 whitespace-nowrap">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Low</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400 whitespace-nowrap">
          <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Informational</span>
        </span>
      );
  }
}

export function AnomalyStatusText({ status }: { status: AnomalyStatus | string }) {
  if (status === 'acknowledged') {
    return <span className="text-xs font-medium text-emerald-400 whitespace-nowrap">Acknowledged</span>;
  }
  if (status === 'investigating') {
    return <span className="text-xs font-medium text-cyan-400 whitespace-nowrap">Investigating</span>;
  }
  return <span className="text-xs font-medium text-rose-400 whitespace-nowrap">Open</span>;
}
