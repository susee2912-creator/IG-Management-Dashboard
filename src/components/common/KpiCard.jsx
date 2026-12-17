import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';

export default function KpiCard({
  label,
  value,
  change,
  trend = 'neutral',
  subtitle,
  icon: Icon,
  accent = 'navy',
}) {
  const trendConfig = {
    up: {
      icon: ArrowUpRight,
      classes: 'bg-orchard-50 text-orchard-700 border-orchard-700/20',
    },
    down: {
      icon: ArrowDownRight,
      classes: 'bg-amber-50 text-amber-800 border-amber-300/80',
    },
    neutral: {
      icon: Minus,
      classes: 'bg-slate-100 text-slate-600 border-slate-200',
    },
  };

  const { icon: TrendIcon, classes } = trendConfig[trend] || trendConfig.neutral;
  const iconContainerClass =
    accent === 'green'
      ? 'bg-orchard-50 text-orchard-700 border-orchard-700/15'
      : 'bg-navy-50 text-navy-900 border-navy-900/10';

  return (
    <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs transition-shadow hover:shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
            {label}
          </p>
          <p className="mt-2 text-2xl font-bold tracking-tight text-navy-900 sm:text-3xl">
            {value}
          </p>
        </div>
        {Icon && (
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border ${iconContainerClass}`}
          >
            <Icon className="h-5 w-5" />
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
        {change && (
          <span
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium ${classes}`}
          >
            <TrendIcon className="h-3.5 w-3.5" />
            {change}
          </span>
        )}
        {subtitle && (
          <span className="text-[11px] font-medium text-slate-400">
            {subtitle}
          </span>
        )}
      </div>
    </div>
  );
}
