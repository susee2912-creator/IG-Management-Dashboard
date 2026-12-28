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
  pdf: 'border-[#8F2635]/25 bg-[#fcf4f5] text-[#8F2635]',
  docx: 'border-[#E9B949]/55 bg-[#FFF9ED] text-[#541D27]',
  txt: 'border-[#d9c6a5] bg-[#f8f3ea] text-[#75645F]',
  csv: 'border-[#2e6b4e]/25 bg-[#f2f8f4] text-[#2e6b4e]',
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
      <span className="inline-flex items-center gap-1 rounded-full border border-[#2e6b4e]/25 bg-[#f2f8f4] px-2.5 py-0.5 text-[11px] font-bold text-[#2e6b4e]">
        <CheckCircle2 className="h-3 w-3" />
        Ready
      </span>
    );
  }
  if (status === 'processing') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#E9B949]/65 bg-[#fef3d1] px-2.5 py-0.5 text-[11px] font-bold text-[#6d4e0e]">
        <Clock className="h-3 w-3" />
        Processing
      </span>
    );
  }
  return (
    <span
      title={errorMessage || 'Processing failed'}
      className="inline-flex items-center gap-1 rounded-full border border-[#8F2635]/25 bg-[#fcf4f5] px-2.5 py-0.5 text-[11px] font-bold text-[#8F2635]"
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
    <section className="ig-card overflow-hidden rounded-3xl p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E9B949]/30 pb-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9.5 w-9.5 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#8F2635] to-[#541D27] text-[#F7D982] shadow-xs">
            <BookOpen className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
              Document Knowledge Base (RAG)
            </h2>
            <p className="text-xs text-[#75645F]">
              Upload PDF, DOCX, TXT, or CSV documents. Indexed content persists across conversations and server restarts.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchDocuments}
          disabled={loading}
          className="inline-flex min-h-9.5 items-center gap-1.5 rounded-xl border border-[#E9B949]/45 bg-white px-3.5 py-1.5 text-xs font-bold text-[#541D27] hover:bg-[#FFF9ED] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 text-[#8F2635] ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Upload Form */}
      {canUpload ? (
        <form
          onSubmit={handleUpload}
          className="mt-4 flex flex-col gap-2.5 rounded-2xl border border-dashed border-[#E9B949]/65 bg-[#FFF9ED]/80 p-3.5 sm:flex-row sm:items-center"
        >
          <div className="flex-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.txt,.csv"
              onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
              disabled={uploading}
              className="block w-full text-xs text-[#541D27] file:mr-3 file:rounded-lg file:border file:border-[#E9B949]/55 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#541D27] hover:file:bg-[#fff4d4]"
            />
          </div>

          <select
            value={effectiveUploadScope}
            onChange={(e) => setUploadScope(e.target.value)}
            disabled={uploading}
            aria-label="Document Access Scope"
            className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 py-1.5 text-xs font-semibold text-[#541D27] focus:border-[#E9B949] focus:outline-none"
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
            className="ig-btn-primary inline-flex min-h-9.5 shrink-0 items-center justify-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {uploading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Indexing...
              </>
            ) : (
              <>
                <Upload className="h-3.5 w-3.5 text-[#F7D982]" />
                Upload Document
              </>
            )}
          </button>
        </form>
      ) : (
        <div className="mt-4 rounded-xl border border-[#E9B949]/40 bg-[#FFF9ED] px-3.5 py-2.5 text-xs font-medium text-[#75645F]">
          Read-only access: you can search, view, download, and query permitted documents.
        </div>
      )}

      {feedback.message && (
        <div
          className={`mt-3 flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold ${
            feedback.type === 'error'
              ? 'border-[#8F2635]/25 bg-[#fcf4f5] text-[#8F2635]'
              : 'border-[#2e6b4e]/25 bg-[#f2f8f4] text-[#2e6b4e]'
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
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[#8F2635]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents by name, uploader, or content..."
            className="min-h-9.5 w-full rounded-xl border border-[#E9B949]/45 bg-white pr-3 pl-8 text-xs text-[#541D27] placeholder:text-[#75645F]/75 focus:border-[#E9B949] focus:outline-none"
          />
        </div>
        <select
          value={fileTypeFilter}
          onChange={(e) => setFileTypeFilter(e.target.value)}
          aria-label="Filter by file type"
          className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 py-1.5 text-xs font-semibold text-[#541D27] focus:border-[#E9B949] focus:outline-none"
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
          className="min-h-9.5 rounded-xl border border-[#E9B949]/45 bg-white px-3 py-1.5 text-xs font-semibold text-[#541D27] focus:border-[#E9B949] focus:outline-none"
        >
          <option value="all">All Statuses</option>
          <option value="ready">Ready</option>
          <option value="processing">Processing</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {/* Document Library List */}
      <div className="mt-3 overflow-x-auto rounded-2xl border border-[#E9B949]/35">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#75645F]">
            <Loader2 className="h-4 w-4 animate-spin text-[#E9B949]" />
            Loading Document Library...
          </div>
        ) : documents.length === 0 ? (
          <div className="px-4 py-7 text-center text-xs text-[#75645F]">
            No knowledge documents found. Upload a PDF, DOCX, TXT, or CSV file above to make it permanently searchable by the AI Assistant.
          </div>
        ) : (
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E9B949]/35 bg-[#FFF9ED] text-[11px] font-extrabold uppercase tracking-wide text-[#541D27]">
                <th className="px-3.5 py-2.5">Document</th>
                <th className="px-3.5 py-2.5">Type</th>
                <th className="px-3.5 py-2.5">Scope</th>
                <th className="px-3.5 py-2.5">Uploaded</th>
                <th className="px-3.5 py-2.5">Uploader</th>
                <th className="px-3.5 py-2.5">Status</th>
                <th className="px-3.5 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f2e8d4] bg-white">
              {documents.map((doc) => {
                const isBusy = busyDocId === doc._id;
                const badgeStyle =
                  FILE_TYPE_BADGES[doc.fileType] ||
                  'border-[#d9c6a5] bg-[#FFF9ED] text-[#541D27]';
                return (
                  <tr key={doc._id} className="transition-colors hover:bg-[#FFF9ED]/75">
                    <td className="px-3.5 py-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 shrink-0 text-[#8F2635]" />
                        <div>
                          <p className="font-bold text-[#541D27]">
                            {doc.originalFilename}
                          </p>
                          <p className="text-[11px] text-[#75645F]">
                            {formatFileSize(doc.sizeBytes)}
                            {doc.status === 'ready'
                              ? ` · ${doc.chunkCount || 0} chunk(s)${doc.pageCount ? ` · ${doc.pageCount} page(s)` : ''}`
                              : ''}
                          </p>
                          {doc.status === 'failed' && doc.errorMessage && (
                            <p className="mt-0.5 text-[11px] text-[#8F2635]">
                              {doc.errorMessage}
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-3.5 py-2.5">
                      <span
                        className={`inline-flex rounded-md border px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeStyle}`}
                      >
                        {doc.fileType}
                      </span>
                    </td>
                    <td className="px-3.5 py-2.5 text-[#75645F]">
                      {scopeLabelMap.get(doc.departmentId) || doc.departmentId}
                    </td>
                    <td className="px-3.5 py-2.5 whitespace-nowrap text-[#75645F]">
                      {doc.createdAt
                        ? new Date(doc.createdAt).toLocaleDateString()
                        : '—'}
                    </td>
                    <td className="px-3.5 py-2.5 text-[#75645F]">
                      {doc.uploadedByName || '—'}
                    </td>
                    <td className="px-3.5 py-2.5">
                      <StatusPill
                        status={doc.status}
                        errorMessage={doc.errorMessage}
                      />
                    </td>
                    <td className="px-3.5 py-2.5 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleViewDocument(doc._id)}
                          title="View extracted text & chunks"
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2.5 py-1 text-[11px] font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                        >
                          <Eye className="h-3 w-3" />
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownload(doc)}
                          title="Download original file"
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E9B949]/45 bg-white px-2 py-1 text-[11px] font-bold text-[#541D27] hover:bg-[#FFF9ED]"
                        >
                          <Download className="h-3 w-3" />
                        </button>
                        {doc.status === 'failed' && doc.canRetry && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRetry(doc._id)}
                            title="Retry processing"
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E9B949]/65 bg-[#fef3d1] px-2 py-1 text-[11px] font-bold text-[#541D27] hover:bg-[#F7D982]/50 disabled:opacity-50"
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
                                className="rounded-lg bg-[#8F2635] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#541D27] disabled:opacity-50"
                              >
                                {isBusy ? 'Deleting...' : 'Confirm'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId('')}
                                className="rounded-lg border border-[#d9c6a5] bg-white px-2 py-1 text-[11px] text-[#75645F] hover:bg-[#FFF9ED]"
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(doc._id)}
                              title="Delete document and indexed chunks"
                              className="inline-flex items-center gap-1 rounded-lg border border-[#8F2635]/25 bg-white px-2 py-1 text-[11px] font-bold text-[#8F2635] hover:bg-[#fcf4f5]"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#3a1119]/55 p-4 backdrop-blur-[2px]">
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E9B949]/45 bg-white shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-[#E9B949]/30 bg-gradient-to-r from-white to-[#FFF9ED] px-5 py-4">
              <div>
                <h3 className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base">
                  {activeDocDetail.loading
                    ? 'Loading Document...'
                    : activeDocDetail.document?.originalFilename}
                </h3>
                {!activeDocDetail.loading && activeDocDetail.document && (
                  <p className="mt-0.5 text-xs text-[#75645F]">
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
                className="rounded-xl p-1.5 text-[#75645F] hover:bg-white hover:text-[#541D27]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              {loadingDetail || activeDocDetail.loading ? (
                <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#75645F]">
                  <Loader2 className="h-4 w-4 animate-spin text-[#E9B949]" />
                  Loading document content...
                </div>
              ) : activeDocDetail.document?.status === 'failed' ? (
                <div className="rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] p-4 text-xs text-[#8F2635]">
                  <p className="font-bold">Processing Failed</p>
                  <p className="mt-1">{activeDocDetail.document.errorMessage}</p>
                </div>
              ) : activeDocDetail.chunks?.length > 0 ? (
                <div className="space-y-3">
                  {activeDocDetail.chunks.map((ch) => (
                    <div
                      key={ch._id || ch.chunkIndex}
                      className="rounded-xl border border-[#E9B949]/35 bg-[#FFF9ED] p-3.5"
                    >
                      <div className="mb-1.5 flex items-center justify-between text-[11px] font-bold text-[#541D27]">
                        <span>
                          {ch.sectionLabel || `Chunk ${ch.chunkIndex + 1}`}
                        </span>
                        <span className="text-[#8F2635]">
                          Chunk #{ch.chunkIndex + 1}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-xs leading-relaxed text-[#541D27]/90">
                        {ch.text}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap text-xs leading-relaxed text-[#541D27]/90">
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
