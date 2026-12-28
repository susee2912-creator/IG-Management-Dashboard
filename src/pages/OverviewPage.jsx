import {
  Activity,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Building2,
  Calendar,
  Database,
  Layers,
  Leaf,
  RefreshCw,
  Sparkles,
  TrendingUp,
  Upload,
  Wallet,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client';
import DepartmentChart from '../components/charts/DepartmentChart';
import EmptyState from '../components/common/EmptyState';
import StatusBadge from '../components/common/StatusBadge';
import { useDashboard } from '../context/useDashboard';
import { DATE_FILTER_OPTIONS } from '../data/navigationData';

const DEPT_VISUALS = {
  sales: {
    barGradient: 'from-[#F7D982] to-[#E9B949]',
    dot: 'bg-[#E9B949]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
  inventory: {
    barGradient: 'from-[#a83c4c] to-[#8F2635]',
    dot: 'bg-[#8F2635]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
  'import-procurement': {
    barGradient: 'from-[#E9B949] to-[#c99324]',
    dot: 'bg-[#d9a42f]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
  logistics: {
    barGradient: 'from-[#7b2330] to-[#541D27]',
    dot: 'bg-[#541D27]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
  finance: {
    barGradient: 'from-[#F7D982] to-[#E9B949]',
    dot: 'bg-[#E9B949]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
  'hr-workforce': {
    barGradient: 'from-[#9b3342] to-[#8F2635]',
    dot: 'bg-[#8F2635]',
    chip: 'border-[#541D27]/15 bg-white/90 text-[#541D27] hover:bg-white shadow-xs',
  },
};

function getTimeGreeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getActionTone(action = '') {
  if (action.includes('DELETE') || action.includes('CLEAR')) {
    return {
      dot: 'bg-[#8F2635] ring-[#f4e2e5]',
      badge: 'border-[#8F2635]/25 bg-[#fcf4f5] text-[#8F2635]',
    };
  }
  if (action.includes('UPLOAD')) {
    return {
      dot: 'bg-[#E9B949] ring-[#faefc9]',
      badge: 'border-[#E9B949]/60 bg-[#fff9eb] text-[#541D27]',
    };
  }
  if (action.includes('CREATE') || action.includes('SETUP')) {
    return {
      dot: 'bg-[#541D27] ring-[#f4e2e5]',
      badge: 'border-[#541D27]/20 bg-[#fcf4f5] text-[#541D27]',
    };
  }
  return {
    dot: 'bg-[#E9B949] ring-[#faefc9]',
    badge: 'border-[#E9B949]/60 bg-[#FFF9ED] text-[#541D27]',
  };
}

export default function OverviewPage() {
  const { dateRange, setDateRange, user } = useDashboard();

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);
  const [deptChartMetric, setDeptChartMetric] = useState('records'); // 'records' | 'amount'

  const canUpload =
    user?.role === 'super_admin' || user?.role === 'department_staff';

  const handleRefresh = useCallback(() => {
    setErrorMsg('');
    setLoading(true);
    setRefreshTick((t) => t + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadOverview() {
      try {
        const params = new URLSearchParams();
        params.set('dateRange', dateRange || 'all');
        const data = await apiRequest(`/api/overview?${params.toString()}`);
        if (!cancelled) {
          setOverview(data);
          setErrorMsg('');
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err.message || 'Failed to load overview data.');
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadOverview();
    return () => {
      cancelled = true;
    };
  }, [dateRange, refreshTick]);

  const summary = useMemo(
    () =>
      overview?.summary || {
        permittedDepartments: 0,
        enabledDepartments: 0,
        departmentsWithData: 0,
        totalRecords: 0,
        totalUploads: 0,
        totalQuantity: 0,
        numberOfContainers: 0,
        totalAmount: 0,
        totalsByCurrency: [],
      },
    [overview],
  );

  const departmentSummaries = useMemo(
    () => overview?.departmentSummaries || [],
    [overview],
  );
  const timelineChart = useMemo(
    () => overview?.timelineChart || [],
    [overview],
  );
  const recentActivity = useMemo(
    () => overview?.recentActivity || [],
    [overview],
  );

  const hasRecords = summary.totalRecords > 0;
  const hasInrAmountData = useMemo(
    () =>
      departmentSummaries.some(
        (d) => d.currency === 'INR' && typeof d.amountSum === 'number' && d.amountSum > 0,
      ),
    [departmentSummaries],
  );

  const deptComparisonChartConfig = useMemo(() => {
    const withRecords = departmentSummaries.filter((d) => d.recordCount > 0);
    if (withRecords.length === 0) return null;

    if (deptChartMetric === 'amount' && hasInrAmountData) {
      const inrRows = departmentSummaries
        .filter((d) => d.currency === 'INR' && typeof d.amountSum === 'number' && d.amountSum > 0)
        .map((d) => ({
          shortName: d.shortName,
          amountInr: d.amountSum,
        }));
      if (inrRows.length > 0) {
        return {
          type: 'bar',
          xKey: 'shortName',
          multiColor: true,
          series: [{ key: 'amountInr', name: 'INR Value', color: '#E9B949' }],
          data: inrRows,
        };
      }
    }

    return {
      type: 'bar',
      xKey: 'shortName',
      multiColor: true,
      series: [{ key: 'recordCount', name: 'Records', color: '#E9B949' }],
      data: departmentSummaries,
    };
  }, [departmentSummaries, deptChartMetric, hasInrAmountData]);

  const timelineChartConfig = useMemo(() => {
    if (timelineChart.length === 0) return null;
    return {
      type: 'area',
      xKey: 'period',
      series: [
        {
          key: 'records',
          name: 'Daily Records',
          color: '#8F2635',
          secondaryColor: '#F7D982',
        },
      ],
      data: timelineChart,
    };
  }, [timelineChart]);

  const nonInrCurrencies = useMemo(
    () =>
      (summary.totalsByCurrency || []).filter(
        (c) => c.currency !== 'INR' && c.amount > 0,
      ),
    [summary.totalsByCurrency],
  );

  const coveragePct = useMemo(() => {
    if (!summary.permittedDepartments) return 0;
    return Math.round(
      (summary.departmentsWithData / summary.permittedDepartments) * 100,
    );
  }, [summary.departmentsWithData, summary.permittedDepartments]);

  const maxDeptRecords = useMemo(
    () =>
      Math.max(
        1,
        ...departmentSummaries.map((d) => Number(d.recordCount || 0)),
      ),
    [departmentSummaries],
  );

  const topRankedDepartments = useMemo(
    () =>
      [...departmentSummaries]
        .filter((d) => d.recordCount > 0)
        .sort((a, b) => b.recordCount - a.recordCount)
        .slice(0, 4),
    [departmentSummaries],
  );

  const firstName = (user?.name || 'Executive').split(' ')[0];

  return (
    <div className="ig-fade-up flex flex-col gap-6">
      {/* 1. Restrained Yellow-to-Gold Welcome Banner */}
      <section className="ig-hero-gold relative overflow-hidden rounded-[28px] border border-[#c79526]/45 p-6 text-[#541D27] sm:p-8">
        {/* Tasteful restrained geometric & botanical motif */}
        <svg
          viewBox="0 0 320 220"
          className="pointer-events-none absolute -right-10 -bottom-10 h-60 w-80 opacity-20 sm:opacity-25"
          fill="none"
          aria-hidden="true"
        >
          <circle cx="220" cy="120" r="95" stroke="#FFF9ED" strokeWidth="2.5" />
          <circle cx="220" cy="120" r="72" stroke="#541D27" strokeWidth="1.5" strokeDasharray="6 6" />
          <path d="M220 25V215M125 120H315M153 53L287 187M287 53L153 187" stroke="#FFF9ED" strokeWidth="1.5" />
          <path
            d="M112 64C126 30 162 18 194 26C184 58 156 78 122 76"
            fill="#8F2635"
            fillOpacity="0.28"
          />
          <circle cx="88" cy="155" r="24" fill="#541D27" fillOpacity="0.16" />
        </svg>

        <div className="relative flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0 space-y-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#541D27] px-3 py-1 text-[11px] font-bold tracking-wider text-[#F7D982] uppercase shadow-sm">
                <Sparkles className="h-3.5 w-3.5 text-[#F7D982]" />
                IG International • Command Center
              </span>
            </div>

            <div>
              <h1 className="ig-heading text-2xl font-black tracking-tight text-[#541D27] sm:text-4xl">
                {getTimeGreeting()}, {firstName}
              </h1>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed font-medium text-[#541D27]/90 sm:text-sm">
                Real-time global fresh trade intelligence across{' '}
                <strong className="font-extrabold text-[#541D27]">
                  {summary.permittedDepartments}
                </strong>{' '}
                permitted business units, tracking{' '}
                <strong className="font-extrabold text-[#541D27]">
                  {summary.totalRecords.toLocaleString()}
                </strong>{' '}
                stored records and{' '}
                <strong className="font-extrabold text-[#541D27]">
                  {(summary.numberOfContainers ?? 0).toLocaleString()}
                </strong>{' '}
                active container references.
              </p>
            </div>

            {departmentSummaries.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {departmentSummaries.slice(0, 6).map((dept) => {
                  const visual = DEPT_VISUALS[dept.departmentId] || DEPT_VISUALS.sales;
                  return (
                    <Link
                      key={dept.departmentId}
                      to={dept.route || `/${dept.departmentId}`}
                      className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold transition-all hover:-translate-y-0.5 ${visual.chip}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${visual.dot}`} />
                      <span>{dept.shortName || dept.name}</span>
                      <span className="rounded-full bg-[#541D27] px-1.5 py-0.5 text-[10px] font-bold text-[#F7D982] tabular-nums">
                        {dept.recordCount.toLocaleString()}
                      </span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>

          {/* Integrated Hero Actions */}
          <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-center">
            <label className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#541D27]/20 bg-white/90 px-4 py-2 text-xs font-bold text-[#541D27] shadow-sm backdrop-blur-xs transition-colors hover:bg-white">
              <Calendar className="h-4 w-4 shrink-0 text-[#8F2635]" />
              <span className="sr-only">Filter by date range</span>
              <select
                value={dateRange}
                onChange={(e) => {
                  setLoading(true);
                  setDateRange(e.target.value);
                }}
                className="cursor-pointer bg-transparent text-xs font-bold text-[#541D27] focus:outline-none"
              >
                {DATE_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#541D27]/20 bg-white/90 px-4 py-2 text-xs font-bold text-[#541D27] shadow-sm backdrop-blur-xs transition-all hover:bg-white disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>

            {canUpload && (
              <Link
                to="/data-upload"
                className="ig-btn-primary inline-flex min-h-11 items-center gap-2 rounded-full px-5 py-2 text-xs font-bold"
              >
                <Upload className="h-3.5 w-3.5 text-[#F7D982]" />
                Upload Data
              </Link>
            )}
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="rounded-2xl border border-[#8F2635]/25 bg-[#fcf4f5] px-4 py-3 text-xs font-semibold text-[#8F2635] shadow-xs">
          {errorMsg}
        </div>
      )}

      {loading && !overview ? (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="ig-bento-card h-64 animate-pulse p-6 lg:col-span-6" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-6">
            <div className="ig-bento-card h-32 animate-pulse p-5 sm:col-span-2" />
            <div className="ig-bento-card h-28 animate-pulse p-5" />
            <div className="ig-bento-card h-28 animate-pulse p-5" />
          </div>
        </div>
      ) : (
        <>
          {/* 2. Varied Bento KPI Grid (Burgundy Financial Spotlight + Alternating Berry & Golden Cards) */}
          <section
            aria-label="Overview KPIs"
            className="grid grid-cols-1 gap-5 lg:grid-cols-12"
          >
            {/* Large Dark Burgundy & Golden-Yellow Financial Spotlight Card */}
            <div className="ig-bento-card relative flex flex-col justify-between overflow-hidden border-[#3a1119] bg-gradient-to-br from-[#541D27] via-[#481720] to-[#3a1119] p-6 text-[#FFF9ED] shadow-xl shadow-[#3a1119]/20 lg:col-span-6">
              <div
                className="pointer-events-none absolute -top-14 -right-14 h-48 w-48 rounded-full bg-[#E9B949]/16 blur-2xl"
                aria-hidden="true"
              />
              <div
                className="pointer-events-none absolute right-6 bottom-24 text-[64px] font-black tracking-tighter text-white/[0.04] select-none"
                aria-hidden="true"
              >
                INR
              </div>

              <div className="relative flex flex-wrap items-start justify-between gap-4">
                <div>
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F7D982]/35 bg-[#E9B949]/15 px-3 py-1 text-[11px] font-bold tracking-wider text-[#F7D982] uppercase">
                    <Wallet className="h-3.5 w-3.5" />
                    Consolidated Financial Footprint
                  </span>
                  <p className="mt-3 text-xs font-medium text-[#e9d7d4]">
                    Verified Sales &amp; Inventory INR Valuation
                  </p>
                  <p className="ig-heading mt-1 text-3xl font-black tracking-tight text-[#F7D982] tabular-nums sm:text-4xl xl:text-[42px]">
                    ₹{Number(summary.totalAmount || 0).toLocaleString()}
                  </p>
                </div>

                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-lg shadow-black/25">
                  <TrendingUp className="h-6 w-6" />
                </div>
              </div>

              {nonInrCurrencies.length > 0 && (
                <div className="relative mt-4 flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold tracking-wide text-[#F7D982]/85 uppercase">
                    Other Currencies:
                  </span>
                  {nonInrCurrencies.map((cur) => (
                    <span
                      key={cur.currency}
                      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-3 py-1 text-xs font-bold text-[#FFF9ED] tabular-nums"
                    >
                      <span className="h-1.5 w-1.5 rounded-full bg-[#E9B949]" />
                      {cur.currency} {cur.amount.toLocaleString()}
                    </span>
                  ))}
                </div>
              )}

              <div className="relative mt-6 grid grid-cols-3 gap-3 rounded-2xl border border-white/12 bg-black/15 p-3.5 backdrop-blur-xs">
                <div>
                  <p className="text-[10px] font-bold tracking-wider text-[#e9d7d4] uppercase">
                    Total Records
                  </p>
                  <p className="ig-heading mt-1 text-lg font-extrabold text-[#FFF9ED] tabular-nums sm:text-xl">
                    {summary.totalRecords.toLocaleString()}
                  </p>
                </div>
                <div className="border-x border-white/12 px-3">
                  <p className="text-[10px] font-bold tracking-wider text-[#e9d7d4] uppercase">
                    File Batches
                  </p>
                  <p className="ig-heading mt-1 text-lg font-extrabold text-[#F7D982] tabular-nums sm:text-xl">
                    {summary.totalUploads.toLocaleString()}
                  </p>
                </div>
                <div className="pl-1">
                  <p className="text-[10px] font-bold tracking-wider text-[#e9d7d4] uppercase">
                    Enabled Units
                  </p>
                  <p className="ig-heading mt-1 text-lg font-extrabold text-[#E9B949] tabular-nums sm:text-xl">
                    {summary.enabledDepartments} / {summary.permittedDepartments}
                  </p>
                </div>
              </div>
            </div>

            {/* Varied Right Cluster: Deep Berry Coverage Card + Alternating Golden & Soft Berry Compact Cards */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:col-span-6">
              {/* Wide Deep Berry Red Coverage Card */}
              <div className="ig-bento-card relative flex flex-col justify-between overflow-hidden border-[#8F2635]/40 bg-gradient-to-r from-[#8F2635] to-[#6b1d28] p-5 text-[#FFF9ED] shadow-lg shadow-[#541D27]/15 sm:col-span-2">
                <Leaf
                  className="pointer-events-none absolute -right-4 -bottom-4 h-28 w-28 text-white/10"
                  aria-hidden="true"
                />
                <div className="relative flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold tracking-wider text-[#F7D982]/90 uppercase">
                      Active Department Coverage
                    </p>
                    <div className="mt-1.5 flex items-baseline gap-2.5">
                      <p className="ig-heading text-3xl font-black tabular-nums">
                        {summary.departmentsWithData} / {summary.permittedDepartments}
                      </p>
                      <span className="rounded-full bg-[#F7D982] px-2.5 py-0.5 text-xs font-extrabold text-[#541D27] tabular-nums shadow-xs">
                        {coveragePct}% populated
                      </span>
                    </div>
                  </div>
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-white/15 text-[#F7D982] backdrop-blur-xs">
                    <Building2 className="h-5 w-5" />
                  </div>
                </div>
                <div className="relative mt-4">
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-black/25">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#F7D982] to-[#FFF9ED] transition-all duration-500"
                      style={{ width: `${Math.min(100, Math.max(0, coveragePct))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Split-Layout Golden Containers Card */}
              <div className="ig-bento-card relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-white via-[#FFFFFF] to-[#FFF9ED] p-5">
                <div
                  className="absolute inset-y-0 left-0 w-1.5 bg-gradient-to-b from-[#F7D982] to-[#E9B949]"
                  aria-hidden="true"
                />
                <div className="flex items-center justify-between gap-2 pl-1.5">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-sm shadow-[#E9B949]/30">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-bold tracking-wider text-[#75645F] uppercase">
                      Containers
                    </p>
                    <p className="ig-heading mt-1 text-2xl font-black tracking-tight text-[#541D27] tabular-nums sm:text-3xl">
                      {(summary.numberOfContainers ?? 0).toLocaleString()}
                    </p>
                  </div>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-[#E9B949]/25 pt-2.5 pl-1.5">
                  <span className="rounded-full bg-[#fff5d6] px-2.5 py-0.5 text-[10px] font-bold text-[#541D27] uppercase">
                    Active Fleet
                  </span>
                  <p className="text-[11px] font-semibold text-[#75645F]">
                    Distinct references
                  </p>
                </div>
              </div>

              {/* Soft Berry Red Total Quantity Card */}
              <div className="ig-bento-card relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-white via-[#FFFFFF] to-[#fcf4f5] p-5">
                <div
                  className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#8F2635] to-[#b54252]"
                  aria-hidden="true"
                />
                <div className="flex items-start justify-between gap-2 pt-1">
                  <div>
                    <span className="inline-block rounded-full border border-[#8F2635]/25 bg-[#fcf4f5] px-2.5 py-0.5 text-[10px] font-bold tracking-wider text-[#8F2635] uppercase">
                      Total Quantity
                    </span>
                    <p className="ig-heading mt-2 text-2xl font-black tracking-tight text-[#541D27] tabular-nums sm:text-3xl">
                      {Number(summary.totalQuantity || 0).toLocaleString()}
                    </p>
                  </div>
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#8F2635] to-[#541D27] text-[#FFF9ED] shadow-sm shadow-[#8F2635]/25">
                    <Boxes className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-3 text-[11px] font-semibold text-[#75645F]">
                  Across all active records
                </p>
              </div>
            </div>
          </section>

          {/* 3. Asymmetrical Charts Showcase */}
          {!hasRecords ? (
            <EmptyState
              title="No operational records yet"
              description={
                dateRange !== 'all'
                  ? 'No MongoDB records match the selected date range. Try switching to All Dates or upload new CSV/Excel records.'
                  : 'Upload CSV/Excel records or add entries in your departments to populate cross-departmental KPIs, charts, and comparisons.'
              }
              onReset={
                dateRange !== 'all'
                  ? () => {
                      setLoading(true);
                      setDateRange('all');
                    }
                  : undefined
              }
              resetLabel="Show All Dates"
            />
          ) : (
            <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              {/* Prominent Department Performance Chart */}
              <div className="ig-bento-card relative flex min-w-0 flex-col overflow-hidden p-5 sm:p-6 xl:col-span-7">
                <div
                  className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#F7D982] via-[#E9B949] to-[#8F2635]"
                  aria-hidden="true"
                />
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-sm">
                      <BarChart3 className="h-5 w-5" />
                    </div>
                    <div>
                      <h2 className="ig-heading text-base font-extrabold tracking-tight text-[#541D27]">
                        Department Performance Breakdown
                      </h2>
                      <p className="text-xs text-[#75645F]">
                        {deptChartMetric === 'amount'
                          ? 'Verified INR valuation across INR-denominated departments'
                          : 'Stored record volume across permitted departments'}
                      </p>
                    </div>
                  </div>

                  {hasInrAmountData && (
                    <div className="inline-flex rounded-xl border border-[#E9B949]/45 bg-[#FFF9ED] p-1 text-xs font-bold">
                      <button
                        type="button"
                        onClick={() => setDeptChartMetric('records')}
                        className={`rounded-lg px-3 py-1 transition-all ${
                          deptChartMetric === 'records'
                            ? 'bg-[#541D27] text-[#F7D982] shadow-xs'
                            : 'text-[#75645F] hover:text-[#541D27]'
                        }`}
                      >
                        Records
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeptChartMetric('amount')}
                        className={`rounded-lg px-3 py-1 transition-all ${
                          deptChartMetric === 'amount'
                            ? 'bg-[#541D27] text-[#F7D982] shadow-xs'
                            : 'text-[#75645F] hover:text-[#541D27]'
                        }`}
                      >
                        INR Value
                      </button>
                    </div>
                  )}
                </div>

                <div className="h-72 w-full min-w-0 sm:h-88">
                  {deptComparisonChartConfig ? (
                    <DepartmentChart config={deptComparisonChartConfig} />
                  ) : (
                    <EmptyState
                      title="No department chart data"
                      description="No records found for permitted departments."
                    />
                  )}
                </div>
              </div>

              {/* Right Column: Velocity Area Chart + Top Volume Share Bars */}
              <div className="flex flex-col gap-5 xl:col-span-5">
                <div className="ig-bento-card relative flex min-w-0 flex-1 flex-col overflow-hidden p-5 sm:p-6">
                  <div
                    className="absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-[#8F2635] to-[#E9B949]"
                    aria-hidden="true"
                  />
                  <div className="mb-3 flex items-center justify-between gap-2 pt-1">
                    <div>
                      <h2 className="ig-heading text-base font-extrabold tracking-tight text-[#541D27]">
                        Records Timeline
                      </h2>
                      <p className="text-xs text-[#75645F]">
                        Daily ingestion velocity by record date
                      </p>
                    </div>
                    <span className="inline-flex items-center gap-1 rounded-full border border-[#E9B949]/55 bg-[#FFF9ED] px-2.5 py-0.5 text-[11px] font-bold text-[#541D27]">
                      <Database className="h-3 w-3 text-[#8F2635]" />
                      {timelineChart.length} day(s)
                    </span>
                  </div>

                  <div className="h-56 w-full min-w-0 sm:h-64">
                    {timelineChartConfig ? (
                      <DepartmentChart config={timelineChartConfig} />
                    ) : (
                      <EmptyState
                        title="No timeline data"
                        description="No dated records available for the selected range."
                      />
                    )}
                  </div>
                </div>

                {topRankedDepartments.length > 0 && (
                  <div className="ig-bento-card bg-gradient-to-br from-white via-[#FFFFFF] to-[#FFF9ED] p-5">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-extrabold tracking-wider text-[#541D27] uppercase">
                        Highest Volume Units
                      </p>
                      <span className="rounded-full border border-[#8F2635]/20 bg-[#fcf4f5] px-2.5 py-0.5 text-[10px] font-bold text-[#8F2635]">
                        Top {topRankedDepartments.length}
                      </span>
                    </div>
                    <div className="mt-3 space-y-2.5">
                      {topRankedDepartments.map((dept) => {
                        const visual =
                          DEPT_VISUALS[dept.departmentId] || DEPT_VISUALS.sales;
                        const share = Math.round(
                          (dept.recordCount / Math.max(1, summary.totalRecords)) * 100,
                        );
                        return (
                          <div key={dept.departmentId} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-bold text-[#541D27]">
                                {dept.name}
                              </span>
                              <span className="font-extrabold text-[#541D27] tabular-nums">
                                {dept.recordCount.toLocaleString()}{' '}
                                <span className="font-semibold text-[#75645F]">
                                  ({share}%)
                                </span>
                              </span>
                            </div>
                            <div className="h-2 w-full overflow-hidden rounded-full bg-[#f5ecd4]">
                              <div
                                className={`h-full rounded-full bg-gradient-to-r ${visual.barGradient}`}
                                style={{
                                  width: `${Math.max(4, Math.round((dept.recordCount / maxDeptRecords) * 100))}%`,
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}

          {/* 4. Asymmetrical Lower Grid (8 cols Department Matrix + 4 cols Live Audit Timeline) */}
          <section className="grid grid-cols-1 gap-5 xl:grid-cols-12">
            {/* Department Comparison Matrix */}
            <div className="ig-bento-card min-w-0 overflow-hidden xl:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9B949]/30 bg-gradient-to-r from-[#FFFFFF] via-[#FFFFFF] to-[#FFF9ED] p-5">
                <div>
                  <h2 className="ig-heading text-base font-extrabold tracking-tight text-[#541D27]">
                    Department Comparison Matrix
                  </h2>
                  <p className="text-xs text-[#75645F]">
                    Live MongoDB record counts, container footprint, and currency totals.
                  </p>
                </div>
                <span className="rounded-full border border-[#E9B949]/55 bg-[#FFF9ED] px-3 py-1 text-xs font-bold text-[#541D27]">
                  {departmentSummaries.length}{' '}
                  {departmentSummaries.length === 1 ? 'unit' : 'units'}
                </span>
              </div>

              {departmentSummaries.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    title="No departments available"
                    description="No departments are currently assigned to your account."
                  />
                </div>
              ) : (
                <div className="w-full overflow-x-auto">
                  <table className="w-full min-w-[680px] border-collapse text-left text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                        <th className="px-5 py-3 text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Department
                        </th>
                        <th className="px-4 py-3 text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Status
                        </th>
                        <th className="px-4 py-3 text-right text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Records
                        </th>
                        <th className="px-4 py-3 text-right text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Containers
                        </th>
                        <th className="px-4 py-3 text-right text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Financial Total
                        </th>
                        <th className="px-5 py-3 text-right text-[11px] font-extrabold tracking-wider text-[#541D27] uppercase">
                          Latest
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#f2e8d4] bg-white">
                      {departmentSummaries.map((dept) => {
                        const visual =
                          DEPT_VISUALS[dept.departmentId] || DEPT_VISUALS.sales;
                        const relWidth =
                          dept.recordCount > 0
                            ? Math.max(
                                6,
                                Math.round((dept.recordCount / maxDeptRecords) * 100),
                              )
                            : 0;

                        return (
                          <tr
                            key={dept.departmentId}
                            className="group transition-colors hover:bg-[#FFF9ED]/75"
                          >
                            <td className="px-5 py-3.5">
                              <Link
                                to={dept.route || `/${dept.departmentId}`}
                                className="inline-flex items-center gap-2.5 font-bold text-[#541D27] transition-colors group-hover:text-[#8F2635]"
                              >
                                <span
                                  className={`h-2.5 w-2.5 shrink-0 rounded-full ${visual.dot}`}
                                />
                                <span>{dept.name}</span>
                                <ArrowUpRight className="h-3.5 w-3.5 text-[#75645F]/50 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[#8F2635]" />
                              </Link>
                              <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-[#f5ecd4]">
                                <div
                                  className={`h-full rounded-full bg-gradient-to-r ${visual.barGradient}`}
                                  style={{ width: `${relWidth}%` }}
                                />
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <StatusBadge
                                status={dept.enabled === false ? 'Disabled' : 'Enabled'}
                              />
                            </td>
                            <td className="px-4 py-3.5 text-right font-extrabold text-[#541D27] tabular-nums">
                              {dept.recordCount.toLocaleString()}
                            </td>
                            <td className="px-4 py-3.5 text-right text-[#75645F] tabular-nums">
                              {Number(dept.containerCount || 0).toLocaleString()}
                            </td>
                            <td className="px-4 py-3.5 text-right font-bold text-[#541D27] tabular-nums">
                              {dept.multiCurrency && Array.isArray(dept.totalsByCurrency)
                                ? dept.totalsByCurrency
                                    .filter((c) => c.amount > 0)
                                    .map((c) => `${c.currency} ${c.amount.toLocaleString()}`)
                                    .join(' · ') || '0'
                                : dept.valuationConfirmed === false
                                  ? 'Unconfirmed'
                                  : dept.amountSum !== null && dept.amountSum !== undefined
                                    ? `${dept.currency === 'INR' ? '₹' : dept.currency ? `${dept.currency} ` : ''}${Number(dept.amountSum).toLocaleString()}`
                                    : '—'}
                            </td>
                            <td className="px-5 py-3.5 text-right text-xs text-[#75645F] tabular-nums">
                              {dept.lastRecordAt
                                ? new Date(dept.lastRecordAt).toLocaleDateString()
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Recent Audit Timeline */}
            <div className="ig-bento-card flex min-w-0 flex-col overflow-hidden xl:col-span-4">
              <div className="flex items-center gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-[#FFFFFF] to-[#FFF9ED] p-5">
                <div className="flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8F2635] to-[#541D27] text-[#F7D982] shadow-sm">
                  <Activity className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="ig-heading text-base font-extrabold tracking-tight text-[#541D27]">
                    Audit Feed
                  </h2>
                  <p className="text-xs text-[#75645F]">
                    Recent system events
                  </p>
                </div>
              </div>

              {recentActivity.length === 0 ? (
                <div className="p-5">
                  <EmptyState
                    title="No recent activity"
                    description="Audit events such as file uploads, record updates, and configuration changes will appear here."
                  />
                </div>
              ) : (
                <ul className="relative flex-1 space-y-4 overflow-y-auto p-5">
                  {recentActivity.map((log, idx) => {
                    const tone = getActionTone(log.action);
                    const isLast = idx === recentActivity.length - 1;
                    return (
                      <li key={log._id} className="relative pl-6">
                        {!isLast && (
                          <span
                            className="absolute top-4 bottom-[-18px] left-[5px] w-px bg-[#e8d9bc]"
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`absolute top-1.5 left-0 h-2.5 w-2.5 rounded-full ring-4 ${tone.dot}`}
                          aria-hidden="true"
                        />
                        <div className="rounded-2xl border border-[#efe2c4] bg-[#FFF9ED]/65 p-3 transition-colors hover:border-[#E9B949] hover:bg-white">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase ${tone.badge}`}
                            >
                              {log.action}
                            </span>
                            {log.departmentId && (
                              <span className="rounded-md bg-white px-2 py-0.5 text-[10px] font-semibold text-[#541D27] ring-1 ring-[#E9B949]/40">
                                {log.departmentId}
                              </span>
                            )}
                          </div>
                          <p className="mt-1.5 text-xs font-medium leading-relaxed text-[#541D27]">
                            {log.summary}
                          </p>
                          <div className="mt-2 flex items-center justify-between text-[10px] text-[#75645F]">
                            <span className="font-bold text-[#541D27]">
                              {log.performedByName}
                            </span>
                            <span>{new Date(log.createdAt).toLocaleString()}</span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
