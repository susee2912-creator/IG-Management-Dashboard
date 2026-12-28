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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#3a1119]/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-upload-modal-title"
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#E9B949]/45 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#E9B949]/30 bg-gradient-to-r from-[#fcf4f5] to-[#FFF9ED] px-5 py-4">
          <div className="flex items-center gap-2 text-[#8F2635]">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <h3
              id="delete-upload-modal-title"
              className="ig-heading text-sm font-extrabold text-[#541D27] sm:text-base"
            >
              Confirm Upload Batch Deletion
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            aria-label="Close delete confirmation"
            className="rounded-lg p-1 text-[#75645F] hover:bg-white hover:text-[#541D27] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs text-[#541D27]">
          <p className="leading-relaxed">
            This will permanently delete <strong>only this selected upload batch</strong>{' '}
            and its associated MongoDB records. Other uploads and departments will remain
            untouched.
          </p>

          <div className="space-y-2 rounded-xl border border-[#E9B949]/35 bg-[#FFF9ED] p-3.5">
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-[#75645F]">File Name</span>
              <span className="text-right font-bold break-all text-[#541D27]">
                {uploadItem.originalFilename}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-[#75645F]">Department</span>
              <span className="text-right font-bold text-[#541D27]">
                {departmentName}
              </span>
            </div>
            <div className="flex items-start justify-between gap-3">
              <span className="font-semibold text-[#75645F]">Inserted Records</span>
              <span className="font-bold text-[#8F2635]">
                {Number(uploadItem.insertedRows || 0).toLocaleString()} record(s)
              </span>
            </div>
            {uploadItem.createdAt && (
              <div className="flex items-start justify-between gap-3">
                <span className="font-semibold text-[#75645F]">Uploaded At</span>
                <span className="text-right text-[#75645F]">
                  {new Date(uploadItem.createdAt).toLocaleString()}
                </span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="rounded-xl border border-[#8F2635]/25 bg-[#fcf4f5] px-3 py-2 font-medium text-[#8F2635]">
              {errorMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[#E9B949]/25 bg-[#FFF9ED]/60 px-5 py-3.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={deleting}
            className="min-h-9 rounded-xl border border-[#d9c6a5] bg-white px-4 text-xs font-semibold text-[#541D27] hover:bg-[#FFF9ED] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={deleting}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#8F2635] px-4 text-xs font-bold text-white hover:bg-[#541D27] disabled:opacity-60"
          >
            <Trash2 className="h-3.5 w-3.5" />
            {deleting ? 'Deleting Batch...' : 'Delete Upload Batch'}
          </button>
        </div>
      </div>
    </div>
  );
}
