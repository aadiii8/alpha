import { useState } from "react";
import { ChevronDown, ChevronUp, FileText } from "lucide-react";

export default function SourceChips({ sources }) {
  const [expandedKey, setExpandedKey] = useState(null);

  if (!sources?.length) return null;

  const activeSource = sources.find(
    (src) => `${src.documentId}-${src.chunkIndex}` === expandedKey
  );

  return (
    <div className="mt-3 border-t border-white/[0.08] pt-2.5">
      <p className="mb-1.5 font-mono text-[10px] font-medium uppercase tracking-wider text-zinc-500">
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
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 ${
                isExpanded
                  ? "border-white/30 bg-white/[0.1] text-white"
                  : "border-white/[0.09] bg-[#161618] text-zinc-300 hover:border-white/20 hover:text-white"
              }`}
            >
              <FileText
                className={`h-3 w-3 shrink-0 ${isExpanded ? "text-zinc-100" : "text-zinc-400"}`}
                aria-hidden="true"
              />
              <span className="max-w-[160px] truncate">{src.filename}</span>
              <span className="font-mono text-[11px] text-zinc-500">p. {src.pageNumber}</span>
              {isExpanded ? (
                <ChevronUp className="h-3 w-3 text-zinc-200" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 text-zinc-500" aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {activeSource && (
        <div className="mt-2 rounded-lg border border-white/[0.08] bg-[#070708] p-3 text-xs">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
            <span className="font-medium text-zinc-200">
              {activeSource.filename} · Page {activeSource.pageNumber} (Chunk #{activeSource.chunkIndex})
            </span>
            <span className="rounded border border-white/[0.08] bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] font-medium text-zinc-200">
              {(Number(activeSource.similarity) * 100).toFixed(1)}% match
            </span>
          </div>
          <p className="leading-relaxed text-zinc-300">{activeSource.snippet}</p>
        </div>
      )}
    </div>
  );
}
