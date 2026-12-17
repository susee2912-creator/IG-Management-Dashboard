import { AlertTriangle, Trash2, X } from 'lucide-react';

export default function DeleteUploadModal({
  uploadItem,
  departmentName,
  deleting = false,
  errorMsg = '',
  onCancel,
  onConfirm,
}) {
  if (!uploadItem) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/50 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-upload-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2 text-rose-700">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h3
              id="delete-upload-modal-title"
              className="text-sm font-bold text-navy-900 sm:text-base"
            >
              Confirm Upload Batch Deletion
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            aria-label="Close delete confirmation"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs text-slate-700">
          <p className="leading-relaxed">
            This will permanently delete <strong>only this selected upload batch</strong>{' '}
            and its associated MongoDB records. Other uploads and departments will remain
            untouched.
          </p>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-slate-500">File Name</span>
              <span className="text-right font-semibold break-all text-navy-900">
                {uploadItem.originalFilename}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-slate-500">Department</span>
              <span className="text-right font-semibold text-navy-900">
                {departmentName}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-slate-500">Inserted Records</span>
              <span className="font-semibold text-rose-700">
                {Number(uploadItem.insertedRows || 0).toLocaleString()} record(s)
              </span>
            </div>
            {uploadItem.createdAt && (
              <div className="flex items-start justify-between gap-3">
                <span className="font-semibold text-slate-500">Uploaded At</span>
                <span className="text-right text-slate-600">
                  {new Date(uploadItem.createdAt).toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 font-medium text-rose-800">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="min-h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting ? 'Deleting Batch...' : 'Delete Upload Batch'}
          </button>
        </div>
      </div>
    </div>
  );
}
