import { Eye, Filter, Pencil, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import EmptyState from '../common/EmptyState';
import StatusBadge from '../common/StatusBadge';

export default function DataTable({
  title,
  columns,
  rows,
  searchPlaceholder = 'Search records...',
  filterKey,
  filterLabel = 'All',
  emptyTitle = 'No records available',
  emptyDescription = 'Upload a CSV file or add a record to populate this table.',
  onViewRow,
  onEditRow,
  onDeleteRow,
  canEdit = false,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFilter, setSelectedFilter] = useState('all');

  const filterOptions = useMemo(() => {
    if (!filterKey) return [];
    const values = new Set(rows.map((r) => r[filterKey]).filter(Boolean));
    return Array.from(values);
  }, [rows, filterKey]);

  const filteredRows = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return rows.filter((row) => {
      if (filterKey && selectedFilter !== 'all' && row[filterKey] !== selectedFilter) {
        return false;
      }

      if (!query) return true;

      return columns.some((col) => {
        const val = row[col.key];
        return val !== undefined && val !== null && String(val).toLowerCase().includes(query);
      });
    });
  }, [rows, columns, searchQuery, filterKey, selectedFilter]);

  const handleReset = () => {
    setSearchQuery('');
    setSelectedFilter('all');
  };

  const hasActiveFilters = searchQuery.trim() !== '' || selectedFilter !== 'all';
  const showActionsColumn = Boolean(onViewRow || (canEdit && (onEditRow || onDeleteRow)));

  return (
    <section className="ig-card min-w-0 overflow-hidden rounded-3xl">
      <div className="flex flex-col gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-[#FFFFFF] via-[#FFFFFF] to-[#FFF9ED] p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="h-5 w-1.5 rounded-full bg-gradient-to-b from-[#E9B949] to-[#8F2635]" />
          <h3 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
            {title}
          </h3>
          <span className="rounded-full border border-[#E9B949]/55 bg-[#FFF9ED] px-2.5 py-0.5 text-xs font-bold text-[#541D27] tabular-nums">
            {filteredRows.length} {filteredRows.length === 1 ? 'record' : 'records'}
          </span>
        </div>

        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex-1 sm:w-64">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8F2635]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              className="min-h-10 w-full rounded-xl border border-[#E9B949]/45 bg-white pr-8 pl-9 text-xs text-[#541D27] placeholder:text-[#75645F]/75 focus:border-[#E9B949] focus:ring-2 focus:ring-[#F7D982]/50 focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[#75645F] hover:text-[#541D27]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {filterKey && filterOptions.length > 0 && (
            <label className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-[#E9B949]/45 bg-white px-3 text-xs text-[#541D27] transition-colors hover:border-[#E9B949]">
              <Filter className="h-3.5 w-3.5 shrink-0 text-[#8F2635]" />
              <select
                value={selectedFilter}
                onChange={(e) => setSelectedFilter(e.target.value)}
                aria-label="Filter table records"
                className="bg-transparent text-xs font-bold text-[#541D27] focus:outline-none"
              >
                <option value="all">{filterLabel}</option>
                {filterOptions.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </label>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleReset}
              className="min-h-10 rounded-xl border border-[#E9B949]/60 bg-[#FFF9ED] px-3 text-xs font-bold text-[#541D27] transition-colors hover:bg-[#F7D982]/40"
            >
              Clear
            </button>
          )}
        </div>
      </div>

      {filteredRows.length === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            title={emptyTitle}
            description={emptyDescription}
            onReset={hasActiveFilters ? handleReset : undefined}
          />
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                {columns.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    className="px-4 py-3 text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase"
                  >
                    {col.label}
                  </th>
                ))}
                {showActionsColumn && (
                  <th
                    scope="col"
                    className="px-4 py-3 text-right text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase"
                  >
                    Actions
                  </th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2e8d4] bg-white">
              {filteredRows.map((row, idx) => (
                <tr
                  key={row.id || row._id || idx}
                  className="transition-colors hover:bg-[#FFF9ED]/75"
                >
                  {columns.map((col) => {
                    const value = row[col.key];
                    const display =
                      value === undefined || value === null || value === ''
                        ? '—'
                        : String(value);

                    return (
                      <td
                        key={col.key}
                        className="whitespace-nowrap px-4 py-3.5 text-xs text-[#541D27]/90 sm:text-sm"
                      >
                        {col.type === 'badge' && display !== '—' ? (
                          <StatusBadge status={display} />
                        ) : (
                          <span
                            className={
                              col.key === columns[0]?.key
                                ? 'font-bold text-[#541D27]'
                                : 'text-[#75645F]'
                            }
                          >
                            {display}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  {showActionsColumn && (
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {onViewRow && (
                          <button
                            type="button"
                            onClick={() => onViewRow(row)}
                            title="View record details"
                            aria-label="View record details"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E9B949]/45 bg-white text-[#541D27] transition-colors hover:bg-[#FFF9ED]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEdit && onEditRow && (
                          <button
                            type="button"
                            onClick={() => onEditRow(row)}
                            title="Edit record"
                            aria-label="Edit record"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E9B949]/45 bg-white text-[#541D27] transition-colors hover:bg-[#FFF9ED]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        )}
                        {canEdit && onDeleteRow && (
                          <button
                            type="button"
                            onClick={() => onDeleteRow(row)}
                            title="Delete record"
                            aria-label="Delete record"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#8F2635]/25 bg-white text-[#8F2635] transition-colors hover:bg-[#fcf4f5]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
