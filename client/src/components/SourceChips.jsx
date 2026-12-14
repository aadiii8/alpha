import { useState } from "react";
import { ChevronDown, ChevronUp, FileText } from "lucide-react";

export default function SourceChips({ sources }) {
  const [expandedKey, setExpandedKey] = useState(null);

  if (!sources?.length) return null;

  const activeSource = sources.find(
    (src) => `${src.documentId}-${src.chunkIndex}` === expandedKey
  );

  return (
    <div className="mt-3 border-t border-slate-800/80 pt-2.5">
      <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
        Sources
      </p>

      <div className="flex flex-wrap gap-1.5">
        {sources.map((src) => {
          const key = `${src.documentId}-${src.chunkIndex}`;
          const isExpanded = expandedKey === key;

          return (
            <button
              key={key}
              type="button"
              aria-expanded={isExpanded}
              onClick={() => setExpandedKey(isExpanded ? null : key)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                isExpanded
                  ? "border-indigo-500/60 bg-indigo-500/15 text-indigo-200"
                  : "border-slate-700/80 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:text-white"
              }`}
            >
              <FileText className="h-3 w-3 shrink-0 text-indigo-400" aria-hidden="true" />
              <span className="max-w-[160px] truncate">{src.filename}</span>
              <span className="text-slate-400">p. {src.pageNumber}</span>
              {isExpanded ? (
                <ChevronUp className="h-3 w-3 text-indigo-300" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 text-slate-400" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {activeSource && (
        <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/80 p-3 text-xs">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="font-medium text-slate-200">
              {activeSource.filename} · Page {activeSource.pageNumber} (Chunk #{activeSource.chunkIndex})
            </span>
            <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-medium text-indigo-300">
              Similarity {(Number(activeSource.similarity) * 100).toFixed(1)}%
            </span>
          </div>
          <p className="leading-relaxed text-slate-300">{activeSource.snippet}</p>
        </div>
      )}
    </div>
  );
}
