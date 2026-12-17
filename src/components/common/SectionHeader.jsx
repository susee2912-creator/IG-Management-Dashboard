import { Calendar } from 'lucide-react';
import { DATE_FILTER_OPTIONS } from '../../data/navigationData';

export default function SectionHeader({
  title,
  description,
  dateRange,
  onDateRangeChange,
  actions,
}) {
  return (
    <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-xl font-bold tracking-tight text-navy-900 sm:text-2xl">
            {title}
          </h1>
        </div>
        {description && (
          <p className="mt-1 max-w-3xl text-sm text-slate-600">{description}</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2.5">
        {onDateRangeChange && (
          <label className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs">
            <Calendar className="h-4 w-4 shrink-0 text-navy-800" />
            <span className="sr-only">Filter by date range</span>
            <select
              value={dateRange}
              onChange={(e) => onDateRangeChange(e.target.value)}
              className="bg-transparent text-xs font-semibold text-navy-900 focus:outline-none"
            >
              {DATE_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        )}
        {actions}
      </div>
    </div>
  );
}
