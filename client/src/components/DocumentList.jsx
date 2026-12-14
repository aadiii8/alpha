import { useState } from "react";
import { AlertCircle, FileText, Trash2, X } from "lucide-react";

function formatRelativeTime(isoDate) {
  if (!isoDate) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoDate).getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

function formatExtensionBadge(filename) {
  const ext = (filename || "").split(".").pop()?.toUpperCase();
  return ext && ext.length <= 5 ? ext : "DOC";
}

export default function DocumentList({
  documents,
  selectedIds,
  isLoading,
  docsError,
  deletingId,
  onClearDocsError,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  onDelete,
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  return (
    <section aria-label="Uploaded documents" className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Documents ({documents.length})
        </h2>
        {documents.length > 0 && (
          <div className="flex items-center gap-2 text-[11px]">
            <button
              type="button"
              onClick={onSelectAll}
              className="text-indigo-400 hover:text-indigo-300 focus:outline-none focus-visible:underline"
            >
              All
            </button>
            <span className="text-slate-600">/</span>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-slate-400 hover:text-slate-200 focus:outline-none focus-visible:underline"
            >
              None
            </button>
          </div>
        )}
      </div>

      {docsError && (
        <div
          role="alert"
          className="mb-2 flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" aria-hidden="true" />
          <span className="flex-1">{docsError}</span>
          <button
            type="button"
            onClick={onClearDocsError}
            aria-label="Dismiss document error"
            className="rounded p-0.5 text-rose-300 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex-1 space-y-2 overflow-y-auto pr-1">
        {isLoading ? (
          <div className="space-y-2">
            {[1, 2].map((n) => (
              <div
                key={n}
                className="h-16 animate-pulse rounded-xl border border-slate-800 bg-slate-900/60"
              />
            ))}
          </div>
        ) : documents.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-900/30 px-4 py-8 text-center">
            <FileText className="mb-2 h-7 w-7 text-slate-600" aria-hidden="true" />
            <p className="text-xs font-medium text-slate-300">
              Upload a document to get started
            </p>
            <p className="mt-1 text-[11px] text-slate-500">
              Indexed files appear here for scoped Q&amp;A.
            </p>
          </div>
        ) : (
          documents.map((doc) => {
            const docId = Number(doc.id);
            const isChecked = selectedIds.includes(docId);
            const isConfirming = confirmDeleteId === docId;
            const isDeleting = deletingId === docId;

            return (
              <div
                key={docId}
                className={`rounded-xl border p-3 transition ${
                  isChecked
                    ? "border-slate-700 bg-slate-900/90"
                    : "border-slate-800/70 bg-slate-900/35 opacity-75"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => onToggleSelect(docId)}
                    aria-label={`Include ${doc.filename} in chat scope`}
                    className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-600 bg-slate-800 text-indigo-500 focus:ring-indigo-500 focus:ring-offset-0"
                  />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-300">
                        {formatExtensionBadge(doc.filename)}
                      </span>
                      <p
                        title={doc.filename}
                        className="truncate text-xs font-medium text-slate-100"
                      >
                        {doc.filename}
                      </p>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {doc.page_count} {doc.page_count === 1 ? "page" : "pages"} ·{" "}
                      {doc.chunk_count} {doc.chunk_count === 1 ? "chunk" : "chunks"} ·{" "}
                      {formatRelativeTime(doc.created_at)}
                    </p>
                  </div>

                  {!isConfirming && (
                    <button
                      type="button"
                      disabled={isDeleting}
                      onClick={() => setConfirmDeleteId(docId)}
                      aria-label={`Delete ${doc.filename}`}
                      className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {isConfirming && (
                  <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1.5 text-[11px]">
                    <span className="text-rose-200">Delete document?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={async () => {
                          await onDelete(docId);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded bg-rose-600 px-2 py-0.5 font-medium text-white hover:bg-rose-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:opacity-50"
                      >
                        {isDeleting ? "Deleting..." : "Confirm"}
                      </button>
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
