import {
  Activity,
  AlertCircle,
  BarChart3,
  CheckCircle2,
  Clock,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../../api/client';
import { useDashboard } from '../../context/useDashboard';
import ChartCard from '../charts/ChartCard';
import DepartmentChart from '../charts/DepartmentChart';
import EmptyState from '../common/EmptyState';
import KpiCard from '../common/KpiCard';
import SectionHeader from '../common/SectionHeader';
import StatusBadge from '../common/StatusBadge';
import DataTable from '../table/DataTable';

const KPI_ICONS = [Activity, CheckCircle2, BarChart3, Clock];

export default function DepartmentTemplate({ departmentId }) {
  const { dateRange, setDateRange, departments, user } = useDashboard();
  const deptMeta = departments.find((d) => d.id === departmentId);

  const canWrite = useMemo(() => {
    if (!user) return false;
    if (user.role === 'super_admin') return true;
    if (user.role === 'department_staff') {
      const assigned = user.assignedDepartments || [];
      return assigned.includes('*') || assigned.includes(departmentId);
    }
    return false;
  }, [user, departmentId]);

  const [customStartDate, setCustomStartDate] = useState('');
  const [customEndDate, setCustomEndDate] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [locationFilter, setLocationFilter] = useState('all');

  const [dashboard, setDashboard] = useState(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Modals
  const [viewingRecord, setViewingRecord] = useState(null);
  const [formModalMode, setFormModalMode] = useState(null); // 'add' | 'edit' | null
  const [editingRecord, setEditingRecord] = useState(null);
  const [recordFields, setRecordFields] = useState([]);
  const [recordDateInput, setRecordDateInput] = useState('');
  const [formError, setFormError] = useState('');
  const [savingRecord, setSavingRecord] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  const fetchDashboard = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const params = new URLSearchParams();
      if (customStartDate || customEndDate) {
        params.set('dateRange', 'custom');
        if (customStartDate) params.set('startDate', customStartDate);
        if (customEndDate) params.set('endDate', customEndDate);
      } else {
        params.set('dateRange', dateRange);
      }
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      if (locationFilter !== 'all') params.set('location', locationFilter);
      params.set('limit', '200');

      const data = await apiRequest(
        `/api/departments/${departmentId}/dashboard?${params.toString()}`,
      );
      setDashboard(data);
    } catch (err) {
      setErrorMsg(err.message || 'Failed to load department records.');
    } finally {
      setLoading(false);
    }
  }, [departmentId, dateRange, customStartDate, customEndDate, categoryFilter, locationFilter]);

  useEffect(() => {
    fetchDashboard();
  }, [fetchDashboard]);

  const department = dashboard?.department || deptMeta;
  const analytics = dashboard?.analytics;
  const records = useMemo(() => dashboard?.records || [], [dashboard]);
  const mapping = department?.csvMapping || {};

  const tableColumns = useMemo(() => {
    const cols = analytics?.columns || [];
    return cols.map((colKey) => ({
      key: colKey,
      label: colKey,
      type: mapping.statusColumn === colKey ? 'badge' : 'text',
    }));
  }, [analytics, mapping.statusColumn]);

  const tableRows = useMemo(
    () =>
      records.map((rec) => ({
        id: rec._id,
        _record: rec,
        ...(rec.data || {}),
      })),
    [records],
  );

  const openAddModal = () => {
    const existingCols = analytics?.columns || [];
    const defaultKeys =
      existingCols.length > 0
        ? existingCols
        : ['Reference ID', 'Category', 'Location', 'Quantity', 'Amount', 'Status'];

    setFormModalMode('add');
    setEditingRecord(null);
    setRecordFields(defaultKeys.map((k) => ({ key: k, value: '' })));
    setRecordDateInput(new Date().toISOString().slice(0, 10));
    setFormError('');
  };

  const openEditModal = (row) => {
    const rec = row._record || row;
    const entries = Object.entries(rec.data || {}).map(([key, value]) => ({
      key,
      value: value === null || value === undefined ? '' : String(value),
    }));
    setFormModalMode('edit');
    setEditingRecord(rec);
    setRecordFields(entries.length > 0 ? entries : [{ key: 'Value', value: '' }]);
    setRecordDateInput(
      rec.recordDate ? new Date(rec.recordDate).toISOString().slice(0, 10) : '',
    );
    setFormError('');
  };

  const closeFormModal = () => {
    setFormModalMode(null);
    setEditingRecord(null);
    setFormError('');
  };

  const handleSaveRecord = async (e) => {
    e.preventDefault();
    setFormError('');
    const dataObj = {};
    for (const field of recordFields) {
      const k = field.key.trim();
      if (k) {
        dataObj[k] = field.value;
      }
    }

    if (Object.keys(dataObj).length === 0) {
      setFormError('At least one named field is required.');
      return;
    }

    setSavingRecord(true);
    try {
      if (formModalMode === 'add') {
        await apiRequest(`/api/departments/${departmentId}/records`, {
          method: 'POST',
          body: JSON.stringify({
            data: dataObj,
            recordDate: recordDateInput || null,
          }),
        });
      } else if (formModalMode === 'edit' && editingRecord) {
        await apiRequest(
          `/api/departments/${departmentId}/records/${editingRecord._id}`,
          {
            method: 'PUT',
            body: JSON.stringify({
              data: dataObj,
              recordDate: recordDateInput || null,
            }),
          },
        );
      }
      closeFormModal();
      await fetchDashboard();
    } catch (err) {
      setFormError(err.message || 'Failed to save record.');
    } finally {
      setSavingRecord(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const id = deleteTarget._record?._id || deleteTarget._id || deleteTarget.id;
      await apiRequest(`/api/departments/${departmentId}/records/${id}`, {
        method: 'DELETE',
      });
      setDeleteTarget(null);
      if (viewingRecord?._id === id) setViewingRecord(null);
      await fetchDashboard();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to delete record.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const categoryChartConfig = useMemo(() => {
    const items = analytics?.charts?.byCategory || [];
    if (items.length === 0) return null;
    const useAmount = analytics?.charts?.hasAmount;
    const useContainers = analytics?.charts?.hasContainers;

    const series = [];
    if (useContainers) series.push({ key: 'containers', name: 'Containers', color: '#0f2744' });
    if (useAmount) series.push({ key: 'amount', name: mapping.amountColumn || 'Amount', color: '#15803d' });
    if (series.length === 0) {
      series.push({ key: 'count', name: 'Record Count', color: '#0f2744' });
    }

    return {
      type: series.length > 1 ? 'groupedBar' : 'bar',
      xKey: 'label',
      series,
      data: items,
    };
  }, [analytics, mapping]);

  const timelineChartConfig = useMemo(() => {
    const items = analytics?.charts?.timeline || [];
    if (items.length === 0) return null;
    return {
      type: 'area',
      xKey: 'period',
      series: [{ key: 'records', name: 'Records', color: '#0f2744' }],
      data: items,
    };
  }, [analytics]);

  const statusChartConfig = useMemo(() => {
    const items = analytics?.charts?.byStatus || [];
    if (items.length === 0) return null;
    return {
      type: 'pie',
      nameKey: 'name',
      valueKey: 'value',
      data: items,
    };
  }, [analytics]);

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title={department?.name || departmentId}
        description={department?.description || ''}
        dateRange={dateRange}
        onDateRangeChange={(val) => {
          setCustomStartDate('');
          setCustomEndDate('');
          setDateRange(val);
        }}
        actions={
          canWrite && (
            <div className="flex flex-wrap items-center gap-2">
              <Link
                to="/data-upload"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 shadow-xs hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload CSV
              </Link>
              <button
                type="button"
                onClick={openAddModal}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white shadow-xs hover:bg-navy-800"
              >
                <Plus className="h-4 w-4" />
                Add Record
              </button>
            </div>
          )
        }
      />

      {department && department.enabled === false && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>
              This department is currently marked <strong>Disabled</strong> in Administration.
            </span>
          </div>
          {user?.role === 'super_admin' && (
            <Link
              to="/administration"
              className="rounded-lg border border-amber-400 bg-white px-3 py-1.5 font-semibold text-amber-900 hover:bg-amber-100"
            >
              Manage in Administration
            </Link>
          )}
        </div>
      )}

      {/* Custom Date & Attribute Filters */}
      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-500 uppercase">
            Start Date
          </label>
          <input
            type="date"
            value={customStartDate}
            onChange={(e) => setCustomStartDate(e.target.value)}
            className="min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:bg-white focus:outline-none"
          />
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-semibold text-slate-500 uppercase">
            End Date
          </label>
          <input
            type="date"
            value={customEndDate}
            onChange={(e) => setCustomEndDate(e.target.value)}
            className="min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:bg-white focus:outline-none"
          />
        </div>

        {(dashboard?.filters?.categoryOptions || []).length > 0 && (
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500 uppercase">
              {mapping.categoryColumn || 'Category'}
            </label>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:bg-white focus:outline-none"
            >
              <option value="all">All</option>
              {dashboard.filters.categoryOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        )}

        {(dashboard?.filters?.locationOptions || []).length > 0 && (
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-500 uppercase">
              {mapping.locationColumn || 'Location'}
            </label>
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="min-h-9 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:bg-white focus:outline-none"
            >
              <option value="all">All</option>
              {dashboard.filters.locationOptions.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        )}

        {(customStartDate || customEndDate || categoryFilter !== 'all' || locationFilter !== 'all') && (
          <button
            type="button"
            onClick={() => {
              setCustomStartDate('');
              setCustomEndDate('');
              setCategoryFilter('all');
              setLocationFilter('all');
            }}
            className="min-h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-navy-900 hover:bg-slate-50"
          >
            Reset Filters
          </button>
        )}
      </section>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          Loading records from MongoDB...
        </div>
      ) : records.length === 0 ? (
        <EmptyState
          title={`No records in ${department?.name || departmentId}`}
          description="No database records match your current selection. Upload a CSV file or add a record to populate KPIs, charts, and tables."
          onReset={
            dateRange !== 'all' || customStartDate || customEndDate || categoryFilter !== 'all' || locationFilter !== 'all'
              ? () => {
                  setDateRange('all');
                  setCustomStartDate('');
                  setCustomEndDate('');
                  setCategoryFilter('all');
                  setLocationFilter('all');
                }
              : undefined
          }
          resetLabel="Show All Dates & Filters"
        />
      ) : (
        <>
          {/* KPIs */}
          <section
            aria-label={`${department?.name} KPIs`}
            className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4"
          >
            {(analytics?.kpis || []).map((kpi, idx) => (
              <KpiCard
                key={kpi.key}
                label={kpi.label}
                value={kpi.value}
                subtitle={kpi.subtitle}
                icon={KPI_ICONS[idx % KPI_ICONS.length]}
                accent={idx % 2 === 0 ? 'navy' : 'green'}
              />
            ))}
          </section>

          {/* Charts */}
          <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
            {categoryChartConfig && (
              <ChartCard
                title={`Breakdown by ${mapping.categoryColumn || mapping.locationColumn || 'Category'}`}
                subtitle="Calculated directly from stored database records"
              >
                <DepartmentChart config={categoryChartConfig} />
              </ChartCard>
            )}

            {timelineChartConfig && (
              <ChartCard
                title="Records Over Time"
                subtitle="Grouped by mapped record date or upload date"
              >
                <DepartmentChart config={timelineChartConfig} />
              </ChartCard>
            )}

            {statusChartConfig && (
              <ChartCard
                title={`Distribution by ${mapping.statusColumn || 'Status'}`}
                subtitle="Calculated from current filtered records"
              >
                <DepartmentChart config={statusChartConfig} />
              </ChartCard>
            )}
          </div>

          {/* Records Table */}
          <DataTable
            title={`${department?.name || 'Department'} Records`}
            columns={tableColumns}
            rows={tableRows}
            searchPlaceholder="Search across all columns..."
            filterKey={mapping.statusColumn || undefined}
            filterLabel={`All ${mapping.statusColumn || 'Statuses'}`}
            canEdit={canWrite}
            onViewRow={(row) => setViewingRecord(row._record)}
            onEditRow={openEditModal}
            onDeleteRow={(row) => setDeleteTarget(row)}
          />
        </>
      )}

      {/* View Individual Record Modal */}
      {viewingRecord && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-navy-900">
                  Record Details
                </h3>
                <p className="text-xs text-slate-500">
                  Source: {viewingRecord.sourceType === 'csv' ? 'CSV Import' : 'Manual Entry'} • Created by {viewingRecord.createdByName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingRecord(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4 p-5 text-xs">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {Object.entries(viewingRecord.data || {}).map(([key, val]) => (
                  <div
                    key={key}
                    className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                  >
                    <p className="text-[11px] font-semibold text-slate-500 uppercase">
                      {key}
                    </p>
                    <p className="mt-1 break-words text-sm font-medium text-navy-900">
                      {val === '' || val === null || val === undefined ? '—' : String(val)}
                    </p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                <span>
                  Record Date:{' '}
                  {viewingRecord.recordDate
                    ? new Date(viewingRecord.recordDate).toLocaleDateString()
                    : 'Not mapped'}
                </span>
                <span>
                  Last Updated:{' '}
                  {new Date(viewingRecord.updatedAt || viewingRecord.createdAt).toLocaleString()}
                  {viewingRecord.updatedByName ? ` by ${viewingRecord.updatedByName}` : ''}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Record Modal */}
      {formModalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-navy-900">
                  {formModalMode === 'add' ? 'Add Record' : 'Edit Record'}
                </h3>
                <p className="text-xs text-slate-500">
                  All changes are saved to MongoDB and recorded in the audit log.
                </p>
              </div>
              <button
                type="button"
                onClick={closeFormModal}
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSaveRecord} className="space-y-4 p-5">
              {formError && (
                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
                  {formError}
                </p>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-navy-900">
                  Record Date (Optional)
                </label>
                <input
                  type="date"
                  value={recordDateInput}
                  onChange={(e) => setRecordDateInput(e.target.value)}
                  className="min-h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-navy-800 focus:outline-none"
                />
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-navy-900">
                    Record Fields
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setRecordFields((prev) => [...prev, { key: '', value: '' }])
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-navy-900 hover:bg-slate-50"
                  >
                    <Plus className="h-3 w-3" />
                    Add Field
                  </button>
                </div>

                {recordFields.map((field, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2">
                    <input
                      type="text"
                      value={field.key}
                      onChange={(e) =>
                        setRecordFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, key: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Column Name"
                      className="col-span-5 min-h-9 rounded-lg border border-slate-300 px-2.5 text-xs font-medium text-navy-900 focus:border-navy-800 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={field.value}
                      onChange={(e) =>
                        setRecordFields((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, value: e.target.value } : item,
                          ),
                        )
                      }
                      placeholder="Value"
                      className="col-span-6 min-h-9 rounded-lg border border-slate-300 px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setRecordFields((prev) => prev.filter((_, i) => i !== idx))
                      }
                      aria-label="Remove field"
                      className="col-span-1 flex h-9 items-center justify-center rounded-lg border border-slate-200 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2.5 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={closeFormModal}
                  className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRecord}
                  className="min-h-10 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-60"
                >
                  {savingRecord ? 'Saving...' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <StatusBadge status="Warning" />
              <div>
                <h3 className="text-base font-semibold text-navy-900">
                  Delete Record?
                </h3>
                <p className="mt-1 text-xs text-slate-600">
                  This permanently deletes the selected record from MongoDB and logs
                  the action in the audit history. Dashboard totals and charts will
                  recalculate immediately.
                </p>
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="min-h-9 rounded-lg bg-rose-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete Record'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
