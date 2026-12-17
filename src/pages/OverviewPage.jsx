import {
  Activity,
  Building2,
  Database,
  DollarSign,
  Layers,
  RefreshCw,
  Upload,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../api/client';
import ChartCard from '../components/charts/ChartCard';
import DepartmentChart from '../components/charts/DepartmentChart';
import EmptyState from '../components/common/EmptyState';
import KpiCard from '../components/common/KpiCard';
import SectionHeader from '../components/common/SectionHeader';
import StatusBadge from '../components/common/StatusBadge';
import { useDashboard } from '../context/useDashboard';

export default function OverviewPage() {
  const { dateRange, setDateRange, user } = useDashboard();

  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [refreshTick, setRefreshTick] = useState(0);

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

  const summary = overview?.summary || {
    permittedDepartments: 0,
    enabledDepartments: 0,
    departmentsWithData: 0,
    totalRecords: 0,
    totalUploads: 0,
    totalQuantity: 0,
    numberOfContainers: 0,
    totalAmount: 0,
  };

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

  const deptComparisonChartConfig = useMemo(() => {
    const withRecords = departmentSummaries.filter((d) => d.recordCount > 0);
    if (withRecords.length === 0) return null;
    return {
      type: 'bar',
      xKey: 'shortName',
      series: [{ key: 'recordCount', name: 'Records', color: '#0f2744' }],
      data: departmentSummaries,
    };
  }, [departmentSummaries]);

  const timelineChartConfig = useMemo(() => {
    if (timelineChart.length === 0) return null;
    return {
      type: 'area',
      xKey: 'period',
      series: [{ key: 'records', name: 'Records', color: '#15803d' }],
      data: timelineChart,
    };
  }, [timelineChart]);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="Executive Operations Overview"
        description="Cross-departmental operations overview derived from uploaded and stored database records."
        dateRange={dateRange}
        onDateRangeChange={(val) => {
          setLoading(true);
          setDateRange(val);
        }}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRefresh}
              disabled={loading}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-navy-900 shadow-xs hover:bg-slate-50 disabled:opacity-60"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            {canUpload && (
              <Link
                to="/data-upload"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-navy-800"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload CSV
              </Link>
            )}
          </div>
        }
      />

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          {errorMsg}
        </div>
      )}

      {loading && !overview ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Loading overview metrics from MongoDB...
        </div>
      ) : (
        <>
          {/* KPIs */}
          <section
            aria-label="Overview KPIs"
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            <KpiCard
              label="Total Records"
              value={summary.totalRecords.toLocaleString()}
              subtitle={`${summary.totalUploads} CSV upload(s)`}
              icon={Database}
              accent="navy"
            />
            <KpiCard
              label="Active Departments"
              value={`${summary.departmentsWithData} / ${summary.permittedDepartments}`}
              subtitle={`${summary.enabledDepartments} enabled`}
              icon={Building2}
              accent="green"
            />
            <KpiCard
              label="Number of Containers"
              value={(summary.numberOfContainers ?? 0).toLocaleString()}
              subtitle="Distinct container references"
              icon={Layers}
              accent="navy"
            />
            <KpiCard
              label="Total Value (INR)"
              value={`₹${Number(summary.totalAmount || 0).toLocaleString()}`}
              subtitle={
                Array.isArray(summary.totalsByCurrency) &&
                summary.totalsByCurrency.filter((c) => c.currency !== 'INR' && c.amount > 0).length > 0
                  ? `Plus ${summary.totalsByCurrency
                      .filter((c) => c.currency !== 'INR' && c.amount > 0)
                      .map((c) => `${c.currency} ${c.amount.toLocaleString()}`)
                      .join(' · ')}`
                  : 'Verified Sales + Inventory INR'
              }
              icon={DollarSign}
              accent="green"
            />
          </section>

          {/* Charts */}
          {!hasRecords ? (
            <EmptyState
              title="No operational records yet"
              description={
                dateRange !== 'all'
                  ? 'No MongoDB records match the selected date range. Try switching to All Dates or upload new CSV records.'
                  : 'Upload CSV records or add entries in your departments to populate cross-departmental KPIs, charts, and comparisons.'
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
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <ChartCard
                title="Records by Department"
                subtitle="Record volume across permitted departments"
              >
                {deptComparisonChartConfig ? (
                  <DepartmentChart config={deptComparisonChartConfig} />
                ) : (
                  <EmptyState
                    title="No department chart data"
                    description="No records found for permitted departments."
                  />
                )}
              </ChartCard>

              <ChartCard
                title="Records Over Time"
                subtitle="Daily record volume by mapped record date or upload date"
              >
                {timelineChartConfig ? (
                  <DepartmentChart config={timelineChartConfig} />
                ) : (
                  <EmptyState
                    title="No timeline data"
                    description="No dated records available for the selected range."
                  />
                )}
              </ChartCard>
            </div>
          )}

          {/* Department Comparisons */}
          <section className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 p-4 sm:p-5">
              <div>
                <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
                  Department Comparison
                </h2>
                <p className="text-xs text-slate-500">
                  Live MongoDB totals across all departments you are permitted to view.
                </p>
              </div>
              <span className="rounded-md bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                {departmentSummaries.length}{' '}
                {departmentSummaries.length === 1 ? 'department' : 'departments'}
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
                    <tr className="border-b border-slate-200 bg-slate-50/80">
                      <th className="px-4 py-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Department
                      </th>
                      <th className="px-4 py-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Code
                      </th>
                      <th className="px-4 py-3 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Status
                      </th>
                      <th className="px-4 py-3 text-right text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Records
                      </th>
                      <th className="px-4 py-3 text-right text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Containers
                      </th>
                      <th className="px-4 py-3 text-right text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Amount
                      </th>
                      <th className="px-4 py-3 text-right text-[11px] font-semibold tracking-wider text-slate-500 uppercase">
                        Latest Record
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {departmentSummaries.map((dept) => (
                      <tr key={dept.departmentId} className="hover:bg-slate-50/80">
                        <td className="px-4 py-3.5 font-semibold text-navy-900">
                          <Link
                            to={dept.route || `/${dept.departmentId}`}
                            className="hover:underline"
                          >
                            {dept.name}
                          </Link>
                        </td>
                        <td className="px-4 py-3.5 text-slate-600">{dept.code}</td>
                        <td className="px-4 py-3.5">
                          <StatusBadge
                            status={dept.enabled === false ? 'Disabled' : 'Enabled'}
                          />
                        </td>
                        <td className="px-4 py-3.5 text-right font-medium text-navy-900">
                          {dept.recordCount.toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-right text-slate-700">
                          {Number(dept.containerCount || 0).toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-right text-slate-700">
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
                        <td className="px-4 py-3.5 text-right text-slate-500">
                          {dept.lastRecordAt
                            ? new Date(dept.lastRecordAt).toLocaleDateString()
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Recent Activity */}
          <section className="min-w-0 rounded-xl border border-slate-200 bg-white shadow-xs">
            <div className="flex items-center gap-2.5 border-b border-slate-200 p-4 sm:p-5">
              <Activity className="h-4.5 w-4.5 text-navy-800" />
              <div>
                <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
                  Recent Activity
                </h2>
                <p className="text-xs text-slate-500">
                  Latest audit trail events in the {overview?.appEnv || 'active'} environment.
                </p>
              </div>
            </div>

            {recentActivity.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title="No recent activity"
                  description="Audit events such as CSV uploads, record updates, and configuration changes will appear here."
                />
              </div>
            ) : (
              <ul className="divide-y divide-slate-100">
                {recentActivity.map((log) => (
                  <li
                    key={log._id}
                    className="flex flex-col justify-between gap-2 px-4 py-3.5 text-xs sm:flex-row sm:items-center sm:px-5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded bg-navy-50 px-2 py-0.5 text-[10px] font-semibold text-navy-800 uppercase">
                          {log.action}
                        </span>
                        {log.departmentId && (
                          <span className="rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                            {log.departmentId}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 font-medium text-slate-800">
                        {log.summary}
                      </p>
                    </div>
                    <div className="shrink-0 text-left text-[11px] text-slate-500 sm:text-right">
                      <p className="font-medium text-slate-700">
                        {log.performedByName}
                      </p>
                      <p>{new Date(log.createdAt).toLocaleString()}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
