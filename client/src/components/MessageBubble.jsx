import ReactMarkdown from "react-markdown";
import { AlertTriangle, RotateCcw, SearchX } from "lucide-react";
import SourceChips from "./SourceChips.jsx";

export default function MessageBubble({ message, canRetry, onRetry }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-indigo-600 px-4 py-2.5 text-sm leading-relaxed text-white shadow-sm sm:max-w-[75%]">
          <p className="whitespace-pre-wrap">{message.content}</p>
        </div>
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

  // Distinct muted style for deterministic / grounded refusals
  if (!message.grounded) {
    return (
      <div className="flex justify-start">
        <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-slate-800/80 bg-slate-900/40 px-4 py-3 text-sm text-slate-300 sm:max-w-[80%]">
          <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-800/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-400">
            <SearchX className="h-3 w-3" aria-hidden="true" />
            Not found in your documents
          </div>
          <p className="leading-relaxed text-slate-300">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start">
      <div className="max-w-[90%] rounded-2xl rounded-bl-sm border border-slate-800 bg-slate-900/90 px-4 py-3 text-sm text-slate-100 shadow-sm sm:max-w-[80%]">
        <div className="alpha-markdown">
          <ReactMarkdown>{message.content}</ReactMarkdown>
        </div>
        <SourceChips sources={message.sources} />
      </div>
    </div>
  );
}
