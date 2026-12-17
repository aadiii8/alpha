import ReactMarkdown from "react-markdown";
import { AlertTriangle, Loader2, RotateCcw, Search, SearchX } from "lucide-react";
import SourceChips from "./SourceChips.jsx";

export default function MessageBubble({ message, canRetry, onRetry }) {
  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-1">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm border border-white/[0.12] bg-[#18181B] px-4 py-2.5 text-sm leading-relaxed text-zinc-100 sm:max-w-[75%]">
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
        {message.searchedFor && (
          <p className="inline-flex max-w-[85%] items-center gap-1 px-1 text-[11px] text-zinc-500 sm:max-w-[75%]">
            <Search className="h-3 w-3 shrink-0 text-zinc-400" aria-hidden="true" />
            <span>Searched for: {message.searchedFor}</span>
          </p>
        )}
      </div>
    );
  }

  if (message.isError) {
    return (
      <div className="flex justify-start">
        <div
          role="alert"
          className="max-w-[90%] rounded-2xl rounded-bl-sm border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-sm text-rose-100 sm:max-w-[80%]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" aria-hidden="true" />
            <div className="space-y-2">
              <p className="leading-relaxed">{message.content}</p>
              {message.failedQuestion && (
                <button
                  type="button"
                  disabled={!canRetry}
                  onClick={() => onRetry(message.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-900/50 px-2.5 py-1 text-xs font-medium text-rose-100 transition hover:bg-rose-800/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  Retry
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (!message.grounded && !message.isStreaming) {
    return (
      <div className="flex justify-start">
        <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-white/[0.07] bg-[#0B0B0D] px-4 py-3 text-sm text-zinc-300 sm:max-w-[80%]">
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-white/[0.1] bg-[#141416] px-2.5 py-0.5 text-[11px] font-medium text-zinc-400">
            <SearchX className="h-3 w-3" aria-hidden="true" />
            Not found in your documents
          </div>
          <p className="leading-relaxed text-zinc-400">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-white/[0.08] bg-[#0E0E10] px-4 py-3 text-sm text-zinc-100 sm:max-w-[80%]">
        {message.isStreaming && !message.content ? (
          <div className="inline-flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-zinc-200" aria-hidden="true" />
            <span>Searching documents and streaming answer...</span>
          </div>
        ) : (
          <div className="alpha-markdown">
            <ReactMarkdown>{message.content}</ReactMarkdown>
          </div>
        )}

        {message.grounded && <SourceChips sources={message.sources} />}
      </div>
    </div>
  );
}
