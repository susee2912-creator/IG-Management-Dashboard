import { Calendar } from 'lucide-react';
import { DATE_FILTER_OPTIONS } from '../../data/navigationData';

export default function SectionHeader({
  title,
  description,
  dateRange,
  onDateRangeChange,
  actions,
  eyebrow,
}) {
  return (
    <div className="relative overflow-hidden rounded-3xl border border-[#E9B949]/40 bg-gradient-to-r from-[#FFFFFF] via-[#FFFFFF] to-[#FFF9ED] p-5 shadow-[0_6px_22px_-14px_rgba(84,29,39,0.16)] sm:p-6">
      <div
        className="pointer-events-none absolute -top-12 -right-10 h-36 w-36 rounded-full bg-[#F7D982]/25 blur-2xl"
        aria-hidden="true"
      />
      <div className="relative flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0">
          {eyebrow && (
            <p className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-[#E9B949]/50 bg-[#FFF9ED] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#8F2635] uppercase">
              <span className="h-1.5 w-1.5 rounded-full bg-[#E9B949]" />
              {eyebrow}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <span
              className="h-7 w-1.5 rounded-full bg-gradient-to-b from-[#E9B949] to-[#8F2635]"
              aria-hidden="true"
            />
            <h1 className="ig-heading text-xl font-extrabold tracking-tight text-[#541D27] sm:text-2xl">
              {title}
            </h1>
          </div>
          {description && (
            <p className="mt-1.5 max-w-3xl text-xs leading-relaxed text-[#75645F] sm:text-sm">
              {description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onDateRangeChange && (
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E9B949]/45 bg-white px-3.5 py-1.5 text-xs font-semibold text-[#541D27] shadow-2xs transition-colors hover:border-[#E9B949] hover:bg-[#FFF9ED]">
              <Calendar className="h-4 w-4 shrink-0 text-[#8F2635]" />
              <span className="sr-only">Filter by date range</span>
              <select
                value={dateRange}
                onChange={(e) => onDateRangeChange(e.target.value)}
                className="cursor-pointer bg-transparent text-xs font-bold text-[#541D27] focus:outline-none"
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
    </div>
  );
}
