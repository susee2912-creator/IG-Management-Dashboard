import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest, downloadAuthorizedFile } from '../api/client';
import DeleteUploadModal from '../components/common/DeleteUploadModal';
import EmptyState from '../components/common/EmptyState';
import SectionHeader from '../components/common/SectionHeader';
import StatusBadge from '../components/common/StatusBadge';
import { useDashboard } from '../context/useDashboard';

const ALLOWED_UPLOAD_EXTENSIONS = ['.csv', '.xlsx', '.xls'];

function isSupportedSpreadsheetFile(file) {
  if (!file?.name) return false;
  const lower = file.name.trim().toLowerCase();
  return ALLOWED_UPLOAD_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

const MAPPING_FIELDS = [
  { key: 'dateColumn', label: 'Record Date (for date filters & timeline)' },
  { key: 'primaryKeyColumn', label: 'Primary ID / Reference' },
  { key: 'categoryColumn', label: 'Category / Commodity / Item' },
  { key: 'statusColumn', label: 'Status' },
  { key: 'locationColumn', label: 'Location / Facility / Origin' },
  { key: 'quantityColumn', label: 'Quantity / Volume (Numeric)' },
  { key: 'amountColumn', label: 'Amount / Value / Revenue (Numeric)' },
  { key: 'secondaryMetricColumn', label: 'Secondary Numeric Metric' },
];

export default function DataUploadPage() {
  const { departments, user, loadDepartments } = useDashboard();
  const isSuperAdmin = user?.role === 'super_admin';

  const writableDepartments = useMemo(() => {
    if (!user) return [];
    if (user.role === 'super_admin') return departments;
    if (user.role === 'department_staff') {
      const assigned = user.assignedDepartments || [];
      return departments.filter(
        (d) => assigned.includes('*') || assigned.includes(d.id),
      );
    }
    return [];
  }, [departments, user]);

  const [selectedDeptId, setSelectedDeptId] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [mapping, setMapping] = useState(null);
  const [duplicateMode, setDuplicateMode] = useState('skip');
  const [saveMapping, setSaveMapping] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [importResult, setImportResult] = useState(null);
  const [uploadHistory, setUploadHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deletingUpload, setDeletingUpload] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSuccessMsg, setDeleteSuccessMsg] = useState('');
  const [showReplaceConfirm, setShowReplaceConfirm] = useState(false);

  useEffect(() => {
    if (!selectedDeptId && writableDepartments.length > 0) {
      setSelectedDeptId(writableDepartments[0].id);
    }
  }, [writableDepartments, selectedDeptId]);

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await apiRequest('/api/uploads/history?limit=25');
      setUploadHistory(res.uploads || []);
    } catch {
      // handled cleanly in UI
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    fetchHistory();
  }, [fetchHistory]);

  const selectedDept = writableDepartments.find((d) => d.id === selectedDeptId);

  const runPreview = async (overrideMapping = null) => {
    if (!selectedDeptId) {
      setErrorMsg('Please select a department.');
      return;
    }
    if (!selectedFile) {
      setErrorMsg('Please choose a CSV or Excel (.csv, .xlsx, .xls) file first.');
      return;
    }
    if (!isSupportedSpreadsheetFile(selectedFile)) {
      setErrorMsg('Unsupported file format. Please select a .csv, .xlsx, or .xls file.');
      return;
    }

    setErrorMsg('');
    setImportResult(null);
    setLoadingPreview(true);

    try {
      const formData = new FormData();
      formData.append('departmentId', selectedDeptId);
      formData.append('file', selectedFile);
      if (overrideMapping) {
        formData.append('mapping', JSON.stringify(overrideMapping));
      }

      const data = await apiRequest('/api/uploads/preview', {
        method: 'POST',
        body: formData,
      });

      setPreviewData(data);
      setMapping(data.mapping);
    } catch (err) {
      setPreviewData(null);
      setErrorMsg(err.message || 'Failed to validate CSV file.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files?.[0] || null;
    setPreviewData(null);
    setMapping(null);
    setImportResult(null);
    if (file && !isSupportedSpreadsheetFile(file)) {
      setSelectedFile(null);
      setErrorMsg('Unsupported file format. Only .csv, .xlsx, and .xls files are allowed.');
      return;
    }
    setSelectedFile(file);
    setErrorMsg('');
  };

  const handleDepartmentChange = (deptId) => {
    setSelectedDeptId(deptId);
    setPreviewData(null);
    setMapping(null);
    setImportResult(null);
    setErrorMsg('');
  };

  const toggleDuplicateKeyColumn = (col) => {
    setMapping((prev) => {
      if (!prev) return prev;
      const current = prev.duplicateKeyColumns || [];
      const exists = current.includes(col);
      return {
        ...prev,
        duplicateKeyColumns: exists
          ? current.filter((c) => c !== col)
          : [...current, col],
      };
    });
  };

  const handleConfirmImport = async () => {
    if (!selectedFile || !selectedDeptId || !previewData) return;

    setErrorMsg('');
    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('departmentId', selectedDeptId);
      formData.append('file', selectedFile);
      formData.append('mapping', JSON.stringify(mapping || {}));
      formData.append('duplicateMode', duplicateMode);
      formData.append('saveMapping', String(saveMapping));

      const result = await apiRequest('/api/uploads/confirm', {
        method: 'POST',
        body: formData,
      });

      setImportResult(result);
      setPreviewData(null);
      setSelectedFile(null);
      setShowReplaceConfirm(false);
      await fetchHistory();
      await loadDepartments().catch(() => {});
    } catch (err) {
      setShowReplaceConfirm(false);
      setErrorMsg(err.message || 'CSV import failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleDownloadOriginal = async (uploadItem) => {
    try {
      await downloadAuthorizedFile(
        `/api/uploads/${uploadItem._id}/download`,
        uploadItem.originalFilename,
      );
    } catch (err) {
      setErrorMsg(err.message || 'Unable to download CSV file.');
    }
  };

  const handleConfirmDeleteUpload = async () => {
    if (!deleteTarget?._id) return;
    setDeleteError('');
    setDeletingUpload(true);
    try {
      const res = await apiRequest(`/api/uploads/${deleteTarget._id}`, {
        method: 'DELETE',
      });
      setDeleteSuccessMsg(
        res.message || `Deleted upload batch "${deleteTarget.originalFilename}".`,
      );
      setDeleteTarget(null);
      await fetchHistory();
      await loadDepartments().catch(() => {});
    } catch (err) {
      setDeleteError(err.message || 'Failed to delete upload batch.');
    } finally {
      setDeletingUpload(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <SectionHeader
        title="Data Upload"
        description="Upload CSV or Excel (.csv, .xlsx, .xls) files directly into MongoDB. Validate headers, configure column mapping, detect duplicates, and preserve original files."
      />

      {/* Step 1: Department & File Selection */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
              1. Select Department &amp; Spreadsheet File
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Supported formats: .csv, .xlsx, and .xls across Sales, Inventory,
              Imports, Logistics, Finance, and HR.
            </p>
          </div>
          {selectedDept && (
            <span className="rounded-md border border-navy-900/15 bg-navy-50 px-2.5 py-1 text-xs font-semibold text-navy-800">
              Expected Format: {selectedDept.csvFormatName}
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <label className="mb-1.5 block text-xs font-semibold text-navy-900">
              Target Department *
            </label>
            <select
              value={selectedDeptId}
              onChange={(e) => handleDepartmentChange(e.target.value)}
              className="min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-navy-900 focus:border-navy-800 focus:outline-none"
            >
              {writableDepartments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name} ({dept.csvFormatName})
                </option>
              ))}
            </select>
          </div>

          <div className="lg:col-span-5">
            <label className="mb-1.5 block text-xs font-semibold text-navy-900">
              Spreadsheet File (.csv, .xlsx, .xls up to 15 MB) *
            </label>
            <input
              type="file"
              accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="block min-h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 py-2 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-navy-900 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-navy-800"
            />
          </div>

          <div className="flex items-end lg:col-span-2">
            <button
              type="button"
              onClick={() => runPreview(null)}
              disabled={!selectedFile || !selectedDeptId || loadingPreview}
              className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Upload className="h-4 w-4" />
              {loadingPreview ? 'Validating...' : 'Validate & Preview'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
            <XCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {importResult && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-orchard-700/25 bg-orchard-50 px-4 py-3 text-xs text-orchard-700">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4.5 w-4.5 shrink-0" />
              <div>
                <p className="font-semibold">{importResult.message}</p>
                <p className="text-[11px] opacity-90">
                  Original file preserved ({importResult.upload?.originalFilename}).
                  Inserted: {importResult.upload?.insertedRows}, Skipped
                  duplicates: {importResult.upload?.skippedDuplicates}.
                </p>
              </div>
            </div>
            {selectedDept?.route && (
              <Link
                to={selectedDept.route}
                className="inline-flex items-center gap-1 rounded-lg border border-orchard-700/30 bg-white px-3 py-1.5 font-semibold text-orchard-700 hover:bg-orchard-100"
              >
                View {selectedDept.shortName} Dashboard
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        )}
      </section>

      {/* Step 2 & 3: Column Mapping, Duplicate Detection & Preview */}
      {previewData && mapping && (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="h-4.5 w-4.5 text-navy-800" />
                <div>
                  <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
                    2. Column Mapping & Duplicate Key Rules
                  </h2>
                  <p className="text-xs text-slate-500">
                    Map your uploaded file columns to optional dashboard roles. All
                    original columns are preserved regardless of mapping.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => runPreview(mapping)}
                disabled={loadingPreview}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Re-check Preview & Duplicates
              </button>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              {MAPPING_FIELDS.map((field) => (
                <div key={field.key}>
                  <label className="mb-1 block text-xs font-semibold text-navy-900">
                    {field.label}
                  </label>
                  <select
                    value={mapping[field.key] || ''}
                    onChange={(e) =>
                      setMapping((prev) => ({
                        ...prev,
                        [field.key]: e.target.value,
                      }))
                    }
                    className="min-h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-800 focus:border-navy-800 focus:outline-none"
                  >
                    <option value="">-- Not Mapped --</option>
                    {previewData.headers.map((header) => (
                      <option key={header} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>

            {mapping.secondaryMetricColumn && (
              <div className="mt-4 max-w-xs">
                <label className="mb-1 block text-xs font-semibold text-navy-900">
                  Secondary Metric Display Label
                </label>
                <input
                  type="text"
                  value={mapping.secondaryMetricLabel || ''}
                  onChange={(e) =>
                    setMapping((prev) => ({
                      ...prev,
                      secondaryMetricLabel: e.target.value,
                    }))
                  }
                  placeholder="e.g., Temperature (°C)"
                  className="min-h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-navy-800 focus:outline-none"
                />
              </div>
            )}

            <div className="mt-5 border-t border-slate-100 pt-4">
              <p className="text-xs font-semibold text-navy-900">
                Duplicate Detection Key Columns
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Select columns that uniquely identify a record (leave all
                unchecked to detect duplicates using the entire row).
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                {previewData.headers.map((col) => {
                  const active = (mapping.duplicateKeyColumns || []).includes(col);
                  return (
                    <button
                      key={col}
                      type="button"
                      onClick={() => toggleDuplicateKeyColumn(col)}
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'border-navy-800 bg-navy-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {col}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-slate-100 pt-4 text-xs">
              <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={saveMapping}
                  onChange={(e) => setSaveMapping(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-navy-900"
                />
                Save this column mapping as default for {previewData.department.name}
              </label>
            </div>
          </section>

          {/* Step 3: Validation Summary & Preview Table */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
                  3. Data Preview & Import Confirmation
                </h2>
                <p className="text-xs text-slate-500">
                  File: <strong>{previewData.file.originalFilename}</strong> (
                  {(previewData.file.sizeBytes / 1024).toFixed(1)} KB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-md bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">
                  Total: {previewData.summary.totalRows}
                </span>
                <span className="rounded-md bg-orchard-50 px-2.5 py-1 font-semibold text-orchard-700">
                  New: {previewData.summary.newRowsCount}
                </span>
                <span className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                  Duplicates in DB: {previewData.summary.inDbDuplicatesCount}
                </span>
                <span className="rounded-md bg-amber-50 px-2.5 py-1 font-semibold text-amber-800">
                  Duplicates in File: {previewData.summary.inFileDuplicatesCount}
                </span>
                {previewData.summary.warningCount > 0 && (
                  <span className="rounded-md bg-rose-50 px-2.5 py-1 font-semibold text-rose-700">
                    Warnings: {previewData.summary.warningCount}
                  </span>
                )}
              </div>
            </div>

            {previewData.replaceExistingOnConfirm && (
              <div className="mb-4 flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-semibold">
                    Full Dataset Replacement ({previewData.department.name})
                  </p>
                  <p className="mt-0.5">
                    Confirming this upload will completely replace all{' '}
                    <strong>
                      {Number(previewData.existingRecordCount || 0).toLocaleString()}
                    </strong>{' '}
                    existing {previewData.department.name} records with the{' '}
                    <strong>
                      {Number(previewData.summary?.newRowsCount || 0).toLocaleString()}
                    </strong>{' '}
                    record(s) from this file. Upload history and audit logs will be
                    preserved, and existing data will remain untouched if validation or
                    import fails.
                  </p>
                </div>
              </div>
            )}

            {previewData.summary.totalDuplicatesCount > 0 && (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  <span>
                    {previewData.summary.totalDuplicatesCount} duplicate row(s)
                    found
                    {previewData.replaceExistingOnConfirm
                      ? ' inside the uploaded file.'
                      : '. Existing database records are never silently overwritten.'}
                  </span>
                </div>
                <select
                  value={duplicateMode}
                  onChange={(e) => setDuplicateMode(e.target.value)}
                  className="min-h-8 rounded-md border border-amber-400 bg-white px-2.5 text-xs font-semibold text-amber-950"
                >
                  <option value="skip">
                    Skip duplicates & import only new rows
                  </option>
                  <option value="abort">Abort import if duplicates exist</option>
                </select>
              </div>
            )}

            <div className="w-full overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    <th className="px-3 py-2.5 font-semibold text-slate-500 uppercase">
                      Row
                    </th>
                    <th className="px-3 py-2.5 font-semibold text-slate-500 uppercase">
                      Validation
                    </th>
                    {previewData.headers.map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2.5 font-semibold text-slate-500 uppercase"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {previewData.previewRows.map((row) => {
                    const statusLabel = row.isDuplicateInDb
                      ? 'Duplicate in DB'
                      : row.isDuplicateInFile
                        ? 'Duplicate in File'
                        : row.warnings.length > 0
                          ? 'Warning'
                          : 'New';

                    return (
                      <tr
                        key={row.rowNumber}
                        className={
                          row.isDuplicateInDb || row.isDuplicateInFile
                            ? 'bg-amber-50/40'
                            : 'hover:bg-slate-50'
                        }
                      >
                        <td className="px-3 py-2 font-semibold text-slate-500">
                          {row.rowNumber}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <StatusBadge status={statusLabel} />
                          {row.warnings.length > 0 && (
                            <p className="mt-1 text-[10px] text-rose-700">
                              {row.warnings.join('; ')}
                            </p>
                          )}
                        </td>
                        {previewData.headers.map((h) => (
                          <td
                            key={h}
                            className="max-w-[200px] truncate px-3 py-2 text-slate-700"
                          >
                            {row.raw[h] || '—'}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {previewData.summary.totalRows > 100 && (
              <p className="mt-2 text-[11px] text-slate-500">
                Showing first 100 of {previewData.summary.totalRows} rows in
                preview. All rows will be processed on confirmation.
              </p>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={() => {
                  setPreviewData(null);
                  setMapping(null);
                }}
                className="min-h-10 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel Preview
              </button>
              <button
                type="button"
                onClick={() => {
                  if (previewData.replaceExistingOnConfirm) {
                    setShowReplaceConfirm(true);
                  } else {
                    handleConfirmImport();
                  }
                }}
                disabled={importing}
                className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-orchard-700 px-5 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-orchard-600 disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" />
                {importing
                  ? 'Importing to MongoDB...'
                  : previewData.replaceExistingOnConfirm
                    ? `Replace ${previewData.department.name} Data & Import`
                    : 'Confirm & Import'}
              </button>
            </div>
          </section>
        </>
      )}

      {/* Upload History & Original File Preservation */}
      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-slate-200 p-4 sm:p-5">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-4.5 w-4.5 text-navy-800" />
            <div>
              <h2 className="text-sm font-semibold text-navy-900 sm:text-base">
                File Upload History
              </h2>
              <p className="text-xs text-slate-500">
                Original uploaded CSV and Excel files are preserved and downloadable.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchHistory}
            disabled={loadingHistory}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>

        {deleteSuccessMsg && (
          <div className="mx-4 mt-4 flex items-center justify-between gap-2 rounded-lg border border-orchard-700/25 bg-orchard-50 px-3.5 py-2.5 text-xs font-medium text-orchard-700 sm:mx-5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{deleteSuccessMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setDeleteSuccessMsg('')}
              className="text-[11px] font-semibold underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {uploadHistory.length === 0 ? (
          <div className="p-5">
            <EmptyState
              title="No files uploaded yet"
              description="Uploaded CSV or Excel files and their import summaries will appear here."
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50">
                  <th className="px-4 py-3 font-semibold text-slate-500 uppercase">
                    File
                  </th>
                  <th className="px-4 py-3 font-semibold text-slate-500 uppercase">
                    Department
                  </th>
                  <th className="px-4 py-3 font-semibold text-slate-500 uppercase">
                    Inserted / Skipped
                  </th>
                  <th className="px-4 py-3 font-semibold text-slate-500 uppercase">
                    Uploaded By
                  </th>
                  <th className="px-4 py-3 font-semibold text-slate-500 uppercase">
                    Uploaded At
                  </th>
                  <th className="px-4 py-3 text-right font-semibold text-slate-500 uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {uploadHistory.map((item) => (
                  <tr key={item._id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-semibold text-navy-900">
                      {item.originalFilename}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {departments.find((d) => d.id === item.departmentId)?.name ||
                        item.departmentId}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      <span className="font-semibold text-orchard-700">
                        {item.insertedRows} inserted
                      </span>{' '}
                      / {item.skippedDuplicates} skipped
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {item.uploadedByName}
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadOriginal(item)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-navy-900 hover:bg-slate-50"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download
                        </button>
                        {isSuperAdmin && (
                          <button
                            type="button"
                            onClick={() => {
                              setDeleteError('');
                              setDeleteTarget(item);
                            }}
                            aria-label={`Delete upload ${item.originalFilename}`}
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <DeleteUploadModal
        uploadItem={deleteTarget}
        departmentName={
          departments.find((d) => d.id === deleteTarget?.departmentId)?.name ||
          deleteTarget?.departmentId ||
          ''
        }
        deleting={deletingUpload}
        errorMsg={deleteError}
        onCancel={() => {
          if (!deletingUpload) {
            setDeleteTarget(null);
            setDeleteError('');
          }
        }}
        onConfirm={handleConfirmDeleteUpload}
      />

      {showReplaceConfirm && previewData && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="replace-upload-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center gap-2 border-b border-slate-200 px-5 py-4 text-amber-800">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3
                id="replace-upload-modal-title"
                className="text-sm font-bold text-navy-900 sm:text-base"
              >
                Confirm {previewData.department.name} Dataset Replacement
              </h3>
            </div>
            <div className="space-y-3 p-5 text-xs text-slate-700">
              <p className="leading-relaxed">
                This will completely replace{' '}
                <strong>
                  {Number(previewData.existingRecordCount || 0).toLocaleString()}
                </strong>{' '}
                existing <strong>{previewData.department.name}</strong> records with{' '}
                <strong>
                  {Number(previewData.summary?.newRowsCount || 0).toLocaleString()}
                </strong>{' '}
                record(s) from <strong>{previewData.file.originalFilename}</strong>.
              </p>
              <p className="text-[11px] text-slate-500">
                Upload history and audit logs will remain preserved. If the upload
                fails, existing records will be retained unchanged.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowReplaceConfirm(false)}
                disabled={importing}
                className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importing}
                className="min-h-9 rounded-lg bg-orchard-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-orchard-600 disabled:opacity-60"
              >
                {importing ? 'Replacing Data...' : 'Yes, Replace Existing Data'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
