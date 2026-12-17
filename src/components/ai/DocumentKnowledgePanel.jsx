import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest, downloadAuthorizedFile } from '../../api/client';
import { useDashboard } from '../../context/useDashboard';

const FILE_TYPE_BADGES = {
  pdf: 'border-rose-200 bg-rose-50 text-rose-700',
  docx: 'border-blue-200 bg-blue-50 text-blue-700',
  txt: 'border-slate-200 bg-slate-100 text-slate-700',
  csv: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function StatusPill({ status, errorMessage }) {
  if (status === 'ready') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
        <CheckCircle2 className="h-3 w-3" />
        Ready
      </span>
    );
  }
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
        <Clock className="h-3 w-3" />
        Processing
      </span>
    );
  }
  return (
    <span
      title={errorMessage || 'Processing failed'}
      className="inline-flex items-center gap-1 rounded-full border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700"
    >
      <XCircle className="h-3 w-3" />
      Failed
    </span>
  );
}

export default function DocumentKnowledgePanel() {
  const { user, departments } = useDashboard();
  const fileInputRef = useRef(null);

  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [fileTypeFilter, setFileTypeFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');

  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadScope, setUploadScope] = useState('');
  const [uploading, setUploading] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });

  const [activeDocDetail, setActiveDocDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [busyDocId, setBusyDocId] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState('');

  const scopeOptions = useMemo(() => {
    if (!user) return [];
    const deptOptions = (departments || []).map((d) => ({
      id: d.id,
      label: d.name,
    }));
    if (user.role === 'super_admin' || user.assignedDepartments?.includes('*')) {
      return [{ id: 'general', label: 'Company-Wide (All Permitted Roles)' }, ...deptOptions];
    }
    if (user.role === 'department_staff') {
      const assigned = new Set(user.assignedDepartments || []);
      return deptOptions.filter((d) => assigned.has(d.id));
    }
    return [];
  }, [user, departments]);

  const canUpload = scopeOptions.length > 0;
  const effectiveUploadScope =
    scopeOptions.some((o) => o.id === uploadScope)
      ? uploadScope
      : scopeOptions[0]?.id || '';

  const scopeLabelMap = useMemo(() => {
    const map = new Map([['general', 'Company-Wide']]);
    for (const d of departments || []) {
      map.set(d.id, d.shortName || d.name);
    }
    return map;
  }, [departments]);

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (fileTypeFilter !== 'all') params.set('fileType', fileTypeFilter);
      if (statusFilter !== 'all') params.set('status', statusFilter);
      const query = params.toString() ? `?${params.toString()}` : '';
      const res = await apiRequest(`/api/ai/documents${query}`);
      setDocuments(Array.isArray(res.documents) ? res.documents : []);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.message || 'Unable to load Document Knowledge Base.',
      });
    } finally {
      setLoading(false);
    }
  }, [search, fileTypeFilter, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchDocuments();
    }, 180);
    return () => clearTimeout(timer);
  }, [fetchDocuments]);

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!selectedFile || uploading || !canUpload) return;

    setUploading(true);
    setFeedback({ type: '', message: '' });
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      formData.append('departmentId', effectiveUploadScope || 'general');

      const res = await apiRequest('/api/ai/documents', {
        method: 'POST',
        body: formData,
      });

      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setFeedback({
        type: res.document?.status === 'failed' ? 'error' : 'success',
        message: res.message || 'Document processed.',
      });
      await fetchDocuments();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.message || 'Document upload failed.',
      });
    } finally {
      setUploading(false);
    }
  };

  const handleViewDocument = async (docId) => {
    setLoadingDetail(true);
    setActiveDocDetail({ loading: true });
    try {
      const res = await apiRequest(`/api/ai/documents/${docId}`);
      setActiveDocDetail(res);
    } catch (err) {
      setActiveDocDetail(null);
      setFeedback({
        type: 'error',
        message: err.message || 'Failed to load document preview.',
      });
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleDownload = async (doc) => {
    try {
      await downloadAuthorizedFile(
        `/api/ai/documents/${doc._id}/download`,
        doc.originalFilename,
      );
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.message || 'Failed to download document.',
      });
    }
  };

  const handleRetry = async (docId) => {
    setBusyDocId(docId);
    setFeedback({ type: '', message: '' });
    try {
      const res = await apiRequest(`/api/ai/documents/${docId}/retry`, {
        method: 'POST',
      });
      setFeedback({
        type: res.document?.status === 'failed' ? 'error' : 'success',
        message: res.message || 'Document reprocessed.',
      });
      await fetchDocuments();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.message || 'Retry failed.',
      });
    } finally {
      setBusyDocId('');
    }
  };

  const handleDelete = async (docId) => {
    setBusyDocId(docId);
    setFeedback({ type: '', message: '' });
    try {
      const res = await apiRequest(`/api/ai/documents/${docId}`, {
        method: 'DELETE',
      });
      setConfirmDeleteId('');
      if (activeDocDetail?.document?._id === docId) {
        setActiveDocDetail(null);
      }
      setFeedback({
        type: 'success',
        message: res.message || 'Document deleted.',
      });
      await fetchDocuments();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err.message || 'Delete failed.',
      });
    } finally {
      setBusyDocId('');
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-navy-800/15 bg-navy-50 text-navy-900">
            <BookOpen className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-bold text-navy-900 sm:text-base">
              Document Knowledge Base (RAG)
            </h2>
            <p className="text-xs text-slate-600">
              Upload PDF, DOCX, TXT, or CSV documents. Indexed content persists across conversations and server restarts.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchDocuments}
          disabled={loading}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-900 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Upload Form */}
      {canUpload ? (
        <form
          onSubmit={handleUpload}
          className="mt-4 flex flex-col gap-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-center"
        >
          <div className="flex-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.csv"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              disabled={uploading}
              className="block w-full text-xs text-slate-700 file:mr-3 file:rounded-lg file:border file:border-slate-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-navy-900 hover:file:bg-slate-50"
            />
          </div>

          <select
            value={effectiveUploadScope}
            onChange={(e) => setUploadScope(e.target.value)}
            disabled={uploading}
            aria-label="Document Access Scope"
            className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-navy-800 focus:outline-none"
          >
            {scopeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="submit"
            disabled={!selectedFile || uploading}
            className="inline-flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Indexing...
              </>
            ) : (
              <>
                <Upload className="h-3.5 w-3.5" />
                Upload Document
              </>
            )}
          </button>
        </form>
      ) : (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Read-only access: you can search, view, download, and query permitted documents.
        </div>
      )}

      {feedback.message && (
        <div
          className={`mt-3 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium ${
            feedback.type === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0" />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback({ type: '', message: '' })}
            className="text-current opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents by name, uploader, or content..."
            className="min-h-9 w-full rounded-lg border border-slate-300 bg-white pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-navy-800 focus:outline-none"
          />
        </div>
        <select
          value={fileTypeFilter}
          onChange={(e) => setFileTypeFilter(e.target.value)}
          aria-label="Filter by file type"
          className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-navy-800 focus:outline-none"
        >
          <option value="all">All Types</option>
          <option value="pdf">PDF</option>
          <option value="docx">DOCX</option>
          <option value="txt">TXT</option>
          <option value="csv">CSV</option>
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="min-h-9 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-navy-800 focus:outline-none"
        >
          <option value="all">All Statuses</option>
          <option value="ready">Ready</option>
          <option value="processing">Processing</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {/* Document Library List */}
      <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading Document Library...
          </div>
        ) : documents.length === 0 ? (
          <div className="px-4 py-7 text-center text-xs text-slate-500">
            No knowledge documents found. Upload a PDF, DOCX, TXT, or CSV file above to make it permanently searchable by the AI Assistant.
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <th className="px-3 py-2.5">Document</th>
                <th className="px-3 py-2.5">Type</th>
                <th className="px-3 py-2.5">Scope</th>
                <th className="px-3 py-2.5">Uploaded</th>
                <th className="px-3 py-2.5">Uploader</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {documents.map((doc) => {
                const isBusy = busyDocId === doc._id;
                const badgeStyle =
                  FILE_TYPE_BADGES[doc.fileType] ||
                  'border-slate-200 bg-slate-50 text-slate-700';
                return (
                  <tr key={doc._id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-slate-400" />
                        <div>
                          <p className="font-semibold text-navy-900">
                            {doc.originalFilename}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {formatFileSize(doc.sizeBytes)}
                            {doc.status === 'ready'
                              ? ` · ${doc.chunkCount || 0} chunk(s)${doc.pageCount ? ` · ${doc.pageCount} page(s)` : ''}`
                              : ''}
                          </p>
                          {doc.status === 'failed' && doc.errorMessage && (
                            <p className="mt-0.5 text-[11px] text-rose-600">
                              {doc.errorMessage}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <span
                        className={`inline-flex rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeStyle}`}
                      >
                        {doc.fileType}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {scopeLabelMap.get(doc.departmentId) || doc.departmentId}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">
                      {doc.createdAt
                        ? new Date(doc.createdAt).toLocaleDateString()
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-slate-700">
                      {doc.uploadedByName || '—'}
                    </td>
                    <td className="px-3 py-2.5">
                      <StatusPill
                        status={doc.status}
                        errorMessage={doc.errorMessage}
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewDocument(doc._id)}
                          title="View extracted text & chunks"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-navy-900 hover:bg-slate-50"
                        >
                          <Eye className="h-3 w-3" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          title="Download original file"
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-navy-900 hover:bg-slate-50"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        {doc.status === 'failed' && doc.canRetry && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRetry(doc._id)}
                            title="Retry processing"
                            className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3 w-3 ${isBusy ? 'animate-spin' : ''}`}
                            />
                            Retry
                          </button>
                        )}
                        {doc.canDelete &&
                          (confirmDeleteId === doc._id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleDelete(doc._id)}
                                className="rounded bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                              >
                                {isBusy ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId('')}
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(doc._id)}
                              title="Delete document and indexed chunks"
                              className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          ))}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Document Viewer Modal */}
      {activeDocDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-2xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-navy-900 sm:text-base">
                  {activeDocDetail.loading
                    ? 'Loading Document...'
                    : activeDocDetail.document?.originalFilename}
                </h3>
                {!activeDocDetail.loading && activeDocDetail.document && (
                  <p className="mt-0.5 text-xs text-slate-500">
                    {activeDocDetail.document.fileType?.toUpperCase()} ·{' '}
                    {scopeLabelMap.get(activeDocDetail.document.departmentId) ||
                      activeDocDetail.document.departmentId}{' '}
                    · {activeDocDetail.document.chunkCount || 0} indexed chunk(s)
                    {activeDocDetail.document.embeddingsGenerated
                      ? ` · Vector embeddings (${activeDocDetail.document.embeddingModel})`
                      : ' · Lexical search indexed'}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveDocDetail(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loadingDetail || activeDocDetail.loading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-500">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Loading document content...
                </div>
              ) : activeDocDetail.document?.status === 'failed' ? (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
                  <p className="font-semibold">Processing Failed</p>
                  <p className="mt-1">{activeDocDetail.document.errorMessage}</p>
                </div>
              ) : activeDocDetail.chunks?.length > 0 ? (
                <div className="space-y-3">
                  {activeDocDetail.chunks.map((ch) => (
                    <div
                      key={ch._id || ch.chunkIndex}
                      className="rounded-lg border border-slate-200 bg-slate-50/70 p-3"
                    >
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-navy-900">
                        <span>
                          {ch.sectionLabel || `Chunk ${ch.chunkIndex + 1}`}
                        </span>
                        <span className="text-slate-500">
                          Chunk #{ch.chunkIndex + 1}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                        {ch.text}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">
                  {activeDocDetail.document?.extractedText || 'No extracted text.'}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
