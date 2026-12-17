export default function ChartCard({ title, subtitle, children, rightSlot }) {
  return (
    <section className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-navy-900 sm:text-base">
            {title}
          </h3>
          {subtitle && (
            <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>
          )}
        </div>
        {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
      </div>

      <div className="h-64 w-full min-w-0 sm:h-72">{children}</div>
    </section>
  );
}
