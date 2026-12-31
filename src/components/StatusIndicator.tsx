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
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] whitespace-nowrap">
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{status === 'active' ? 'Active' : 'Completed'}</span>
      </span>
    );
  }
  if (status === 'failed' || status === 'timeout') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#DC2626] whitespace-nowrap">
        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{status === 'timeout' ? 'Timeout' : 'Failed'}</span>
      </span>
    );
  }
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0D9488] whitespace-nowrap">
        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Running</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] whitespace-nowrap">
      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="capitalize">{status}</span>
    </span>
  );
}

export function IntegrityStatusText({ status }: { status: IntegrityStatus | string }) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0F766E] whitespace-nowrap">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Verified</span>
      </span>
    );
  }
  if (status === 'tampered') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#DC2626] whitespace-nowrap">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Tampered</span>
      </span>
    );
  }
  if (status === 'invalid') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#C2410C] whitespace-nowrap">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Invalid Chain</span>
      </span>
    );
  }
  if (status === 'empty') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] whitespace-nowrap">
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Empty</span>
      </span>
    );
  }
  if (status === 'unsupported_version') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4338CA] whitespace-nowrap">
        <ShieldQuestion className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>Unsupported Ver.</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B45309] whitespace-nowrap">
      <ShieldQuestion className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>Pending</span>
    </span>
  );
}

export function SeverityText({ severity }: { severity: AnomalySeverity | string }) {
  switch (severity) {
    case 'critical':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-medium text-[#DC2626] whitespace-nowrap">
          <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Critical</span>
        </span>
      );
    case 'high':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-orange-50 border border-orange-200 px-2 py-0.5 text-[11px] font-medium text-[#C2410C] whitespace-nowrap">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>High</span>
        </span>
      );
    case 'medium':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 border border-amber-200 px-2 py-0.5 text-[11px] font-medium text-[#B45309] whitespace-nowrap">
          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Medium</span>
        </span>
      );
    case 'low':
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-[11px] font-medium text-[#4338CA] whitespace-nowrap">
          <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Low</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-[#475569] whitespace-nowrap">
          <Info className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Informational</span>
        </span>
      );
  }
}

export function AnomalyStatusText({ status }: { status: AnomalyStatus | string }) {
  if (status === 'acknowledged') {
    return (
      <span className="inline-flex items-center rounded-md bg-green-50 border border-green-200 px-2 py-0.5 text-[11px] font-medium text-[#15803D] whitespace-nowrap">
        Acknowledged
      </span>
    );
  }
  if (status === 'investigating') {
    return (
      <span className="inline-flex items-center rounded-md bg-teal-50 border border-teal-200 px-2 py-0.5 text-[11px] font-medium text-[#0F766E] whitespace-nowrap">
        Investigating
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md bg-red-50 border border-red-200 px-2 py-0.5 text-[11px] font-medium text-[#DC2626] whitespace-nowrap">
      Open
    </span>
  );
}
