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

  const activeStep = previewData ? 3 : selectedFile ? 2 : 1;

  return (
    <div className="ig-fade-up flex flex-col gap-6">
      <SectionHeader
        eyebrow="Spreadsheet Ingestion Pipeline"
        title="Data Upload"
        description="Upload CSV or Excel (.csv, .xlsx, .xls) files directly into MongoDB. Validate headers, configure column mapping, detect duplicates, and preserve original files."
      />

      {/* Visual Step Progress Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          { step: 1, title: 'Select Department & File', desc: 'Choose target unit and spreadsheet' },
          { step: 2, title: 'Map Columns & Rules', desc: 'Align metrics & duplicate keys' },
          { step: 3, title: 'Preview & Import', desc: 'Verify rows & commit to MongoDB' },
        ].map((item) => {
          const completed = activeStep > item.step || Boolean(importResult);
          const current = activeStep === item.step && !importResult;
          return (
            <div
              key={item.step}
              className={`flex items-center gap-3 rounded-2xl border px-4 py-3 transition-all ${
                current
                  ? 'border-[#E9B949] bg-gradient-to-r from-[#fff9eb] to-white shadow-sm'
                  : completed
                    ? 'border-[#E9B949]/45 bg-[#FFF9ED]'
                    : 'border-[#E9B949]/30 bg-white'
              }`}
            >
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl text-xs font-black ${
                  current
                    ? 'bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-xs'
                    : completed
                      ? 'bg-[#541D27] text-[#F7D982]'
                      : 'bg-[#FFF9ED] text-[#75645F]'
                }`}
              >
                {completed ? '✓' : item.step}
              </span>
              <div className="min-w-0">
                <p className="ig-heading truncate text-xs font-extrabold text-[#541D27]">
                  {item.title}
                </p>
                <p className="truncate text-[11px] text-[#75645F]">{item.desc}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Step 1: Department & File Selection */}
      <section className="ig-card overflow-hidden rounded-3xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E9B949]/30 bg-gradient-to-r from-white via-white to-[#FFF9ED] p-5">
          <div>
            <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
              1. Select Department &amp; Spreadsheet File
            </h2>
            <p className="mt-0.5 text-xs text-[#75645F]">
              Supported formats: .csv, .xlsx, and .xls across Sales, Inventory,
              Imports, Logistics, Finance, and HR.
            </p>
          </div>
          {selectedDept && (
            <span className="rounded-full border border-[#E9B949]/60 bg-[#FFF9ED] px-3 py-1 text-xs font-bold text-[#541D27]">
              Expected Format: {selectedDept.csvFormatName}
            </span>
          )}
        </div>

        <div className="p-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                Target Department *
              </label>
              <select
                value={selectedDeptId}
                onChange={(e) => handleDepartmentChange(e.target.value)}
                className="min-h-11 w-full rounded-xl border border-[#E9B949]/45 bg-white px-3 text-sm font-semibold text-[#541D27] focus:border-[#E9B949] focus:outline-none"
              >
                {writableDepartments.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name} ({dept.csvFormatName})
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-5">
              <label className="mb-1.5 block text-xs font-bold text-[#541D27]">
                Spreadsheet File (.csv, .xlsx, .xls up to 15 MB) *
              </label>
              <div className="rounded-xl border border-dashed border-[#E9B949]/70 bg-[#FFF9ED]/70 p-1 transition-colors hover:border-[#E9B949]">
                <input
                  type="file"
                  accept=".csv,.xlsx,.xls,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={handleFileChange}
                  className="block min-h-9 w-full rounded-lg px-2 py-1 text-xs text-[#541D27] file:mr-3 file:rounded-lg file:border-0 file:bg-[#541D27] file:px-3.5 file:py-1.5 file:text-xs file:font-bold file:text-[#F7D982] hover:file:bg-[#8F2635]"
                />
              </div>
            </div>

            <div className="flex items-end lg:col-span-2">
              <button
                type="button"
                onClick={() => runPreview(null)}
                disabled={!selectedFile || !selectedDeptId || loadingPreview}
                className="ig-btn-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-extrabold disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Upload className="h-4 w-4 text-[#F7D982]" />
                {loadingPreview ? 'Validating...' : 'Validate & Preview'}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] px-3.5 py-2.5 text-xs font-semibold text-[#8F2635]">
              <XCircle className="h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {importResult && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#2e6b4e]/25 bg-[#f2f8f4] px-4 py-3.5 text-xs text-[#2e6b4e]">
              <div className="flex items-center gap-2.5">
                <CheckCircle2 className="h-5 w-5 shrink-0 text-[#2e6b4e]" />
                <div>
                  <p className="font-bold">{importResult.message}</p>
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
                  className="inline-flex items-center gap-1 rounded-xl border border-[#2e6b4e]/30 bg-white px-3.5 py-2 font-bold text-[#2e6b4e] shadow-2xs hover:bg-[#e2f2e9]"
                >
                  View {selectedDept.shortName} Dashboard
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Step 2 & 3: Column Mapping, Duplicate Detection & Preview */}
      {previewData && mapping && (
        <>
          <section className="ig-card overflow-hidden rounded-3xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-xs">
                  <SlidersHorizontal className="h-4.5 w-4.5" />
                </div>
                <div>
                  <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                    2. Column Mapping & Duplicate Key Rules
                  </h2>
                  <p className="text-xs text-[#75645F]">
                    Map your uploaded file columns to optional dashboard roles. All
                    original columns are preserved regardless of mapping.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => runPreview(mapping)}
                disabled={loadingPreview}
                className="inline-flex min-h-9.5 items-center gap-1.5 rounded-xl border border-[#E9B949]/60 bg-white px-3.5 py-1.5 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
              >
                <RefreshCw className="h-3.5 w-3.5 text-[#8F2635]" />
                Re-check Preview & Duplicates
              </button>
            </div>

            <div className="p-5">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {MAPPING_FIELDS.map((field) => (
                  <div key={field.key}>
                    <label className="mb-1 block text-xs font-bold text-[#541D27]">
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
                      className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-white px-2.5 text-xs font-medium text-[#541D27] focus:border-[#E9B949] focus:outline-none"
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
                  <label className="mb-1 block text-xs font-bold text-[#541D27]">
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
                    className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-white px-3 text-xs text-[#541D27] focus:border-[#E9B949] focus:outline-none"
                  />
                </div>
              )}

              <div className="mt-5 border-t border-[#E9B949]/25 pt-4">
                <p className="text-xs font-bold text-[#541D27]">
                  Duplicate Detection Key Columns
                </p>
                <p className="mt-0.5 text-[11px] text-[#75645F]">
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
                        className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                          active
                            ? 'border-[#541D27] bg-[#541D27] text-[#F7D982] shadow-xs'
                            : 'border-[#E9B949]/45 bg-[#FFF9ED] text-[#541D27] hover:bg-[#F7D982]/40'
                        }`}
                      >
                        {col}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-[#E9B949]/25 pt-4 text-xs">
                <label className="inline-flex items-center gap-2 font-semibold text-[#541D27]">
                  <input
                    type="checkbox"
                    checked={saveMapping}
                    onChange={(e) => setSaveMapping(e.target.checked)}
                    className="h-4 w-4 rounded border-[#E9B949] text-[#541D27]"
                  />
                  Save this column mapping as default for {previewData.department.name}
                </label>
              </div>
            </div>
          </section>

          {/* Step 3: Validation Summary & Preview Table */}
          <section className="ig-card overflow-hidden rounded-3xl p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                  3. Data Preview & Import Confirmation
                </h2>
                <p className="text-xs text-[#75645F]">
                  File: <strong className="text-[#541D27]">{previewData.file.originalFilename}</strong> (
                  {(previewData.file.sizeBytes / 1024).toFixed(1)} KB)
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-full border border-[#d9c6a5] bg-[#FFF9ED] px-3 py-1 font-bold text-[#541D27]">
                  Total: {previewData.summary.totalRows}
                </span>
                <span className="rounded-full border border-[#2e6b4e]/25 bg-[#f2f8f4] px-3 py-1 font-bold text-[#2e6b4e]">
                  New: {previewData.summary.newRowsCount}
                </span>
                <span className="rounded-full border border-[#E9B949]/65 bg-[#fef3d1] px-3 py-1 font-bold text-[#6d4e0e]">
                  Duplicates in DB: {previewData.summary.inDbDuplicatesCount}
                </span>
                <span className="rounded-full border border-[#E9B949]/65 bg-[#fef3d1] px-3 py-1 font-bold text-[#6d4e0e]">
                  Duplicates in File: {previewData.summary.inFileDuplicatesCount}
                </span>
                {previewData.summary.warningCount > 0 && (
                  <span className="rounded-full border border-[#8F2635]/25 bg-[#fcf4f5] px-3 py-1 font-bold text-[#8F2635]">
                    Warnings: {previewData.summary.warningCount}
                  </span>
                )}
              </div>
            </div>

            {previewData.replaceExistingOnConfirm && (
              <div className="mb-4 flex items-start gap-2 rounded-2xl border border-[#E9B949]/65 bg-[#fef3d1] px-4 py-3 text-xs text-[#541D27]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8F2635]" />
                <div>
                  <p className="font-bold">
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
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E9B949]/65 bg-[#fef3d1] px-4 py-3 text-xs text-[#541D27]">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-[#8F2635]" />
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
                  className="min-h-8.5 rounded-xl border border-[#E9B949] bg-white px-2.5 text-xs font-bold text-[#541D27]"
                >
                  <option value="skip">
                    Skip duplicates & import only new rows
                  </option>
                  <option value="abort">Abort import if duplicates exist</option>
                </select>
              </div>
            )}

            <div className="w-full overflow-x-auto rounded-2xl border border-[#E9B949]/35">
              <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                    <th className="px-3 py-2.5 font-extrabold text-[#541D27] uppercase">
                      Row
                    </th>
                    <th className="px-3 py-2.5 font-extrabold text-[#541D27] uppercase">
                      Validation
                    </th>
                    {previewData.headers.map((h) => (
                      <th
                        key={h}
                        className="px-3 py-2.5 font-extrabold text-[#541D27] uppercase"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f2e8d4] bg-white">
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
                            ? 'bg-[#fef3d1]/40'
                            : 'hover:bg-[#FFF9ED]/70'
                        }
                      >
                        <td className="px-3 py-2 font-bold text-[#75645F]">
                          {row.rowNumber}
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <StatusBadge status={statusLabel} />
                          {row.warnings.length > 0 && (
                            <p className="mt-1 text-[10px] text-[#8F2635]">
                              {row.warnings.join('; ')}
                            </p>
                          )}
                        </td>
                        {previewData.headers.map((h) => (
                          <td
                            key={h}
                            className="max-w-[200px] truncate px-3 py-2 text-[#541D27]/90"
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
              <p className="mt-2 text-[11px] text-[#75645F]">
                Showing first 100 of {previewData.summary.totalRows} rows in
                preview. All rows will be processed on confirmation.
              </p>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-end gap-3 border-t border-[#E9B949]/25 pt-4">
              <button
                type="button"
                onClick={() => {
                  setPreviewData(null);
                  setMapping(null);
                }}
                className="min-h-10 rounded-xl border border-[#d9c6a5] bg-white px-4 py-2 text-xs font-semibold text-[#541D27] hover:bg-[#FFF9ED]"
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
                className="ig-btn-primary inline-flex min-h-10 items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4 text-[#F7D982]" />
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
      <section className="ig-card overflow-hidden rounded-3xl">
        <div className="flex items-center justify-between border-b border-[#E9B949]/30 bg-gradient-to-r from-white via-white to-[#FFF9ED] p-4 sm:p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-[#F7D982] to-[#E9B949] text-[#541D27] shadow-xs">
              <FileSpreadsheet className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                File Upload History
              </h2>
              <p className="text-xs text-[#75645F]">
                Original uploaded CSV and Excel files are preserved and downloadable.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={fetchHistory}
            disabled={loadingHistory}
            className="inline-flex min-h-9.5 items-center gap-1.5 rounded-xl border border-[#E9B949]/45 bg-white px-3.5 py-1.5 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-[#8F2635] ${loadingHistory ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {deleteSuccessMsg && (
          <div className="mx-4 mt-4 flex items-center justify-between gap-2 rounded-xl border border-[#2e6b4e]/25 bg-[#f2f8f4] px-3.5 py-2.5 text-xs font-semibold text-[#2e6b4e] sm:mx-5">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{deleteSuccessMsg}</span>
            </div>
            <button
              type="button"
              onClick={() => setDeleteSuccessMsg('')}
              className="text-[11px] font-bold underline"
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
                <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED]">
                  <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                    File
                  </th>
                  <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                    Department
                  </th>
                  <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                    Inserted / Skipped
                  </th>
                  <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                    Uploaded By
                  </th>
                  <th className="px-4 py-3 font-extrabold text-[#541D27] uppercase">
                    Uploaded At
                  </th>
                  <th className="px-4 py-3 text-right font-extrabold text-[#541D27] uppercase">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f2e8d4] bg-white">
                {uploadHistory.map((item) => (
                  <tr key={item._id} className="transition-colors hover:bg-[#FFF9ED]/75">
                    <td className="px-4 py-3 font-bold text-[#541D27]">
                      {item.originalFilename}
                    </td>
                    <td className="px-4 py-3 text-[#75645F]">
                      {departments.find((d) => d.id === item.departmentId)?.name ||
                        item.departmentId}
                    </td>
                    <td className="px-4 py-3 text-[#75645F]">
                      <span className="font-bold text-[#2e6b4e]">
                        {item.insertedRows} inserted
                      </span>{' '}
                      / {item.skippedDuplicates} skipped
                    </td>
                    <td className="px-4 py-3 text-[#75645F]">
                      {item.uploadedByName}
                    </td>
                    <td className="px-4 py-3 text-[#75645F]">
                      {new Date(item.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => handleDownloadOriginal(item)}
                          className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                        >
                          <Download className="h-3.5 w-3.5 text-[#8F2635]" />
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
                            className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#8F2635]/25 bg-[#fcf4f5] px-2.5 py-1 text-xs font-bold text-[#8F2635] hover:bg-[#f4e2e5]"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#3a1119]/55 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="replace-upload-modal-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E9B949]/45 bg-white shadow-2xl">
            <div className="flex items-center gap-2 border-b border-[#E9B949]/35 bg-[#fef3d1] px-5 py-4 text-[#541D27]">
              <AlertTriangle className="h-5 w-5 shrink-0 text-[#8F2635]" />
              <h3
                id="replace-upload-modal-title"
                className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base"
              >
                Confirm {previewData.department.name} Dataset Replacement
              </h3>
            </div>
            <div className="space-y-3 p-5 text-xs text-[#541D27]">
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
              <p className="text-[11px] text-[#75645F]">
                Upload history and audit logs will remain preserved. If the upload
                fails, existing records will be retained unchanged.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2.5 border-t border-[#E9B949]/25 bg-[#FFF9ED]/60 px-5 py-3.5">
              <button
                type="button"
                onClick={() => setShowReplaceConfirm(false)}
                disabled={importing}
                className="min-h-9 rounded-xl border border-[#d9c6a5] bg-white px-4 py-1.5 text-xs font-semibold text-[#541D27] hover:bg-[#FFF9ED] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmImport}
                disabled={importing}
                className="ig-btn-primary min-h-9 rounded-xl px-4 py-1.5 text-xs font-bold disabled:opacity-60"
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
