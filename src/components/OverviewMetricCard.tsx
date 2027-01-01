import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from 'lucide-react';

interface OverviewMetricCardProps {
  title: string;
  value: string;
  icon: LucideIcon;
  iconClassName?: string;
  iconBgClassName?: string;
  trendValue?: number | null;
  trendUnit?: '%' | ' pts' | '';
  invertTrendColor?: boolean;
  comparisonLabel?: string;
  subtitle?: string;
  onClick?: () => void;
}

export function OverviewMetricCard({
  title,
  value,
  icon: Icon,
  iconClassName = 'text-pf-secondary',
  iconBgClassName = 'bg-pf-surface border border-pf-border',
  trendValue = null,
  trendUnit = '%',
  invertTrendColor = false,
  comparisonLabel = '',
  subtitle,
  onClick,
}: OverviewMetricCardProps) {
  const hasTrend = trendValue !== null && trendValue !== undefined && Number.isFinite(trendValue);
  const isPositive = hasTrend && trendValue > 0;
  const isNegative = hasTrend && trendValue < 0;

  let trendColorClass = 'text-pf-muted';
  if (isPositive) trendColorClass = invertTrendColor ? 'text-pf-failed-text' : 'text-pf-verified-text';
  if (isNegative) trendColorClass = invertTrendColor ? 'text-pf-verified-text' : 'text-pf-failed-text';

  const formattedTrend = hasTrend
    ? `${trendValue > 0 ? '+' : ''}${trendValue}${trendUnit}`
    : null;

  const content = (
    <>
      <div className="flex items-start justify-between gap-3">
        <span className="text-[13px] font-medium text-pf-secondary group-hover:text-pf-text transition-colors truncate">
          {title}
        </span>
        <div
          className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${iconBgClassName}`}
        >
          <Icon className={`h-4 w-4 ${iconClassName}`} aria-hidden="true" />
        </div>
      </div>

      <div className="mt-3 text-[28px] sm:text-[30px] leading-tight font-bold tracking-tight text-pf-text font-mono tabular-nums">
        {value}
      </div>

      <div className="mt-2.5 flex items-center gap-1.5 text-xs min-w-0">
        {formattedTrend ? (
          <>
            <span
              className={`inline-flex items-center gap-0.5 font-medium font-mono tabular-nums shrink-0 ${trendColorClass}`}
            >
              {isPositive && <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />}
              {isNegative && <ArrowDownRight className="h-3.5 w-3.5" aria-hidden="true" />}
              {!isPositive && !isNegative && <Minus className="h-3.5 w-3.5" aria-hidden="true" />}
              <span>{formattedTrend}</span>
            </span>
            <span className="text-pf-muted truncate">{comparisonLabel || subtitle}</span>
          </>
        ) : (
          <span className="text-pf-muted truncate">{subtitle || comparisonLabel || 'No prior window data'}</span>
        )}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group w-full text-left pf-card hover:border-pf-border-hover hover:bg-pf-subtle p-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pf-accent/40 cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return <div className="group w-full text-left pf-card p-5">{content}</div>;
}
