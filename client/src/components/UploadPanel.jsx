import { useRef, useState } from "react";
import { AlertCircle, Loader2, Upload, X } from "lucide-react";

export default function UploadPanel({ isUploading, uploadError, onClearError, onUpload }) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const submitFile = async (file) => {
    if (!file || isUploading) return;
    await onUpload(file);
    if (inputRef.current) {
      inputRef.current.value = "";
    }
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    if (!isUploading) setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (isUploading) return;
    const file = e.dataTransfer?.files?.[0];
    if (file) submitFile(file);
  };

  return (
    <section aria-label="Document upload" className="space-y-3">
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`rounded-xl border border-dashed p-4 text-center transition-colors ${
          isDragging
            ? "border-indigo-400 bg-indigo-500/10"
            : "border-slate-700/90 bg-slate-900/50 hover:border-slate-600"
        } ${isUploading ? "opacity-75" : ""}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.txt,.docx"
          disabled={isUploading}
          aria-label="Choose a document to upload"
          onChange={(e) => submitFile(e.target.files?.[0])}
          className="sr-only"
        />

        {isUploading ? (
          <div className="flex flex-col items-center gap-2 py-2">
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" aria-hidden="true" />
            <p className="text-xs leading-relaxed text-slate-300">
              Uploading and embedding, this can take a while for big files...
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
              <Upload className="h-4 w-4" aria-hidden="true" />
            </div>
            <p className="text-xs text-slate-300">Drag and drop a file here, or</p>
            <button
              type="button"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Browse files
            </button>
            <p className="text-[11px] text-slate-400">
              PDF, TXT, DOCX · Max 10 MB · Max 150 PDF pages
            </p>
          </div>
        )}
      </div>

      {uploadError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
          <span className="flex-1 leading-relaxed">{uploadError}</span>
          <button
            type="button"
            onClick={onClearError}
            aria-label="Dismiss upload error"
            className="rounded p-0.5 text-rose-300 hover:bg-rose-900/60 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
    </section>
  );
}
