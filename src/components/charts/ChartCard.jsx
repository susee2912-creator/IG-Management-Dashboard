export default function ChartCard({ title, subtitle, children, rightSlot }) {
  return (
    <section className="ig-card relative flex min-w-0 flex-col overflow-hidden rounded-3xl p-5 sm:p-6">
      <div
        className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-[#F7D982] via-[#E9B949] to-[#8F2635]"
        aria-hidden="true"
      />
      <div className="mb-4 flex flex-wrap items-start justify-between gap-2 pt-0.5">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#E9B949] ring-2 ring-[#F7D982]/60" />
            <h3 className="ig-heading text-sm font-extrabold tracking-tight text-[#541D27] sm:text-base">
              {title}
            </h3>
          </div>
          {subtitle && (
            <p className="mt-0.5 pl-4.5 text-xs text-[#75645F]">{subtitle}</p>
          )}
        </div>
        {rightSlot && <div className="flex items-center gap-2">{rightSlot}</div>}
      </div>

      <div className="h-64 w-full min-w-0 sm:h-72">{children}</div>
    </section>
  );
}
