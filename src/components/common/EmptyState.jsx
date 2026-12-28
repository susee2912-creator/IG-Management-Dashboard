import { Inbox, RotateCcw } from 'lucide-react';

export default function EmptyState({
  title = 'No matching records found',
  description = 'Try clearing your search query or adjusting the active date and status filters.',
  onReset,
  resetLabel = 'Reset filters',
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-[#E9B949]/65 bg-gradient-to-br from-[#FFF9ED] via-white to-[#fff5da] px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E9B949]/55 bg-[#F7D982]/35 text-[#541D27] shadow-xs">
        <Inbox className="h-6 w-6" />
      </div>
      <h4 className="ig-heading mt-3.5 text-sm font-bold text-[#541D27]">{title}</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-[#75645F]">
        {description}
      </p>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="ig-btn-gold mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {resetLabel}
        </button>
      )}
    </div>
  );
}
