import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from 'lucide-react';

interface OverviewMetricCardProps {
  title: string;
  value: string;
  icon: LucideIcon;
  iconClassName: string;
  iconBgClassName: string;
  trendValue: number | null;
  trendUnit?: '%' | ' pts' | '';
  invertTrendColor?: boolean;
  comparisonLabel: string;
  subtitle?: string;
  onClick?: () => void;
}

export function OverviewMetricCard({
  title,
  value,
  icon: Icon,
  iconClassName,
  iconBgClassName,
  trendValue,
  trendUnit = '%',
  invertTrendColor = false,
  comparisonLabel,
  subtitle,
  onClick,
}: OverviewMetricCardProps) {
  const hasTrend = trendValue !== null && Number.isFinite(trendValue);
  const isPositive = hasTrend && trendValue > 0;
  const isNegative = hasTrend && trendValue < 0;

  let trendColorClass = 'text-[#64748B]';
  if (isPositive) trendColorClass = invertTrendColor ? 'text-[#EF4444]' : 'text-[#0D9488]';
  if (isNegative) trendColorClass = invertTrendColor ? 'text-[#16A34A]' : 'text-[#EF4444]';

  const formattedTrend = hasTrend
    ? `${trendValue > 0 ? '+' : ''}${trendValue}${trendUnit}`
    : 'No prior data';

  return (
    <button
      type="button"
      onClick={onClick}
      className="group w-full text-left rounded-2xl pf-card hover:border-[#CBD5E1] p-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0D9488]/40"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium text-[#64748B] group-hover:text-[#172033] transition-colors">
          {title}
        </span>
        <div
          className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${iconBgClassName}`}
        >
          <Icon className={`h-4 w-4 ${iconClassName}`} aria-hidden="true" />
        </div>
      </div>

      <div className="mt-3 text-3xl font-semibold tracking-tight text-[#172033] font-mono tabular-nums">
        {value}
      </div>

      <div className="mt-3 flex items-center gap-1.5 text-xs flex-wrap">
        <span className={`inline-flex items-center gap-0.5 font-medium font-mono tabular-nums ${trendColorClass}`}>
          {isPositive && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
          {isNegative && <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />}
          {!isPositive && !isNegative && hasTrend && <Minus className="h-3.5 w-3.5" aria-hidden="true" />}
          <span>{formattedTrend}</span>
        </span>
        <span className="text-[#94A3B8] truncate">
          {hasTrend ? comparisonLabel : subtitle || comparisonLabel}
        </span>
      </div>
    </button>
  );
}
