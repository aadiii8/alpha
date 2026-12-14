import { useEffect, useRef, useState } from "react";
import { Menu, MessageSquare, Send, Square, Trash2 } from "lucide-react";
import MessageBubble from "./MessageBubble.jsx";

const MAX_QUESTION_LENGTH = 1000;

const EXAMPLE_QUESTIONS = [
  "What are the main topics covered in these documents?",
  "Summarize the key concepts and definitions with page citations.",
  "List any prerequisites or step-by-step recommendations mentioned.",
];

export default function ChatWindow({
  messages,
  isAsking,
  totalDocuments,
  selectedCount,
  onSendQuestion,
  onRetryMessage,
  onStopGenerating,
  onClearChat,
  onOpenMobileSidebar,
}) {
  const [input, setInput] = useState("");
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isAsking]);

  const hasSelectedDocs = selectedCount > 0;
  const canSend = hasSelectedDocs && !isAsking && input.trim().length > 0;

  const submitCurrent = async () => {
    if (!canSend) return;
    const text = input;
    setInput("");
    await onSendQuestion(text);
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitCurrent();
    }
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-slate-950">
      <header className="flex items-center justify-between gap-3 border-b border-slate-800/90 bg-slate-950/90 px-4 py-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open documents sidebar"
            className="rounded-lg border border-slate-800 bg-slate-900 p-2 text-slate-300 hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 md:hidden"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <p className="text-sm font-medium text-slate-100">Document Chat</p>
            <p className="text-xs text-slate-400">
              {totalDocuments === 0
                ? "No documents uploaded yet"
                : hasSelectedDocs
                  ? `Searching ${selectedCount} of ${totalDocuments} ${
                      totalDocuments === 1 ? "document" : "documents"
                    }`
                  : "Select at least one document in the sidebar"}
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={messages.length === 0 || isAsking}
          onClick={onClearChat}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-700 hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Clear chat
        </button>
      </header>

      <div
        aria-live="polite"
        aria-label="Chat messages"
        className="flex-1 overflow-y-auto px-4 py-6 sm:px-6"
      >
        <div className="mx-auto flex max-w-3xl flex-col gap-4">
          {messages.length === 0 ? (
            <div className="my-8 flex flex-col items-center rounded-2xl border border-slate-800/80 bg-slate-900/40 px-6 py-10 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400 ring-1 ring-indigo-500/30">
                <MessageSquare className="h-5 w-5" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-white">Ask Alpha about your documents</h2>
              <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
                Answers stream strictly from your selected files with source page citations. Follow-up questions automatically resolve context from your chat history.
              </p>

              <div className="mt-6 flex w-full max-w-lg flex-col gap-2">
                {EXAMPLE_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={!hasSelectedDocs || isAsking}
                    onClick={() => onSendQuestion(q)}
                    className="rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2.5 text-left text-xs text-slate-300 transition hover:border-indigo-500/50 hover:bg-slate-900 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <MessageBubble
                key={msg.id}
                message={msg}
                canRetry={hasSelectedDocs && !isAsking}
                onRetry={onRetryMessage}
              />
            ))
          )}

          <div ref={endRef} />
        </div>
      </div>

      <footer className="border-t border-slate-800/90 bg-slate-950/95 px-4 py-3 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitCurrent();
          }}
          className="mx-auto max-w-3xl"
        >
          <div className="flex items-end gap-2 rounded-2xl border border-slate-800 bg-slate-900/90 p-2 focus-within:border-indigo-500/70 focus-within:ring-1 focus-within:ring-indigo-500/40">
            <label htmlFor="chat-input" className="sr-only">
              Ask a question about your documents
            </label>
            <textarea
              id="chat-input"
              rows={1}
              maxLength={MAX_QUESTION_LENGTH}
              disabled={!hasSelectedDocs || isAsking}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                hasSelectedDocs
                  ? "Ask a question about your selected documents... (Enter to send, Shift+Enter for newline)"
                  : "Upload and select at least one document to start chatting..."
              }
              className="max-h-36 min-h-[40px] flex-1 resize-y bg-transparent px-2 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            />

            {isAsking ? (
              <button
                type="button"
                onClick={onStopGenerating}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/50 bg-amber-500/15 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Stop generating</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Send question"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 text-xs font-medium text-white transition hover:bg-indigo-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </div>

          <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-slate-500">
            <span>
              {hasSelectedDocs
                ? "Answers strictly from your selected documents"
                : "Chat disabled until at least 1 document is selected"}
            </span>
            {input.length >= 800 && (
              <span className={input.length >= 980 ? "text-amber-400" : "text-slate-400"}>
                {input.length} / {MAX_QUESTION_LENGTH}
              </span>
            )}
          </div>
        </form>
      </footer>
    </main>
  );
}
