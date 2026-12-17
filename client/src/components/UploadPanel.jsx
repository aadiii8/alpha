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
            ? "border-white/40 bg-white/[0.05]"
            : "border-white/[0.12] bg-[#101012] hover:border-white/[0.22]"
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
            <Loader2 className="h-5 w-5 animate-spin text-zinc-200" aria-hidden="true" />
            <p className="text-xs leading-relaxed text-zinc-300">
              Uploading and embedding, this can take a while for big files...
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.08] bg-white/[0.04] text-zinc-300">
              <Upload className="h-4 w-4" aria-hidden="true" />
            </div>
            <p className="text-xs text-zinc-400">Drag and drop a file here, or</p>
            <button
              type="button"
              disabled={isUploading}
              onClick={() => inputRef.current?.click()}
              className="rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Browse files
            </button>
            <p className="font-mono text-[10px] tracking-tight text-zinc-500">
              PDF · TXT · DOCX · Max 10 MB · Max 150p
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
