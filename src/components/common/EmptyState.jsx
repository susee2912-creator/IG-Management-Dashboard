import { Inbox, RotateCcw } from 'lucide-react';

export default function EmptyState({
  title = 'No matching records found',
  description = 'Try clearing your search query or adjusting the active date and status filters.',
  onReset,
  resetLabel = 'Reset filters',
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-slate-50/60 px-6 py-12 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-400 shadow-xs">
        <Inbox className="h-6 w-6" />
      </div>
      <h4 className="mt-3 text-sm font-semibold text-navy-900">{title}</h4>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
        {description}
      </p>
      {onReset && (
        <button
          type="button"
          onClick={onReset}
          className="mt-4 inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-navy-900 shadow-xs transition-colors hover:bg-slate-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          {resetLabel}
        </button>
      )}
    </div>
  );
}
