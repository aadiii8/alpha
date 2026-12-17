import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Menu, PanelLeftOpen, Send, Square, Trash2 } from "lucide-react";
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
  chatModes = [],
  chatMode = "fast",
  onChangeChatMode,
  totalDocuments,
  selectedCount,
  isDesktopSidebarOpen = true,
  onSendQuestion,
  onRetryMessage,
  onStopGenerating,
  onClearChat,
  onToggleDesktopSidebar,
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
    const sent = await onSendQuestion(text);
    if (sent === false) {
      setInput((prev) => (prev ? prev : text));
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitCurrent();
    }
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-[#050505]">
      <header className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-[#050505]/95 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          {!isDesktopSidebarOpen && onToggleDesktopSidebar && (
            <button
              type="button"
              onClick={onToggleDesktopSidebar}
              aria-label="Expand sidebar"
              title="Expand sidebar"
              className="hidden rounded-lg border border-white/[0.1] bg-[#111113] p-2 text-zinc-300 transition hover:border-white/25 hover:bg-[#1A1A1D] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 md:inline-flex"
            >
              <PanelLeftOpen className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={onOpenMobileSidebar}
            aria-label="Open documents sidebar"
            className="rounded-lg border border-white/[0.1] bg-[#111113] p-2 text-zinc-300 hover:bg-[#1A1A1D] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 md:hidden"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
          <div>
            <p className="text-sm font-medium tracking-tight text-zinc-100">Document Chat</p>
            <p className="text-xs text-zinc-500">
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
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#111113] px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-white/25 hover:bg-[#1A1A1D] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:cursor-not-allowed disabled:opacity-40"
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
            <div className="my-10 flex flex-col items-start rounded-2xl border border-white/[0.08] bg-[#0B0B0D] px-6 py-8 sm:px-8 sm:py-10">
              <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
                Grounded Workspace
              </p>
              <h2 className="mt-2 text-lg font-semibold tracking-tight text-zinc-100">
                Ask Alpha about your documents
              </h2>
              <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-zinc-400">
                Answers stream strictly from your selected files with inline page citations. Follow-up questions resolve context automatically from your conversation history.
              </p>

              <div className="mt-6 flex w-full flex-col gap-2">
                {EXAMPLE_QUESTIONS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={!hasSelectedDocs || isAsking}
                    onClick={() => onSendQuestion(q)}
                    className="group flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-[#121215] px-4 py-2.5 text-left text-xs text-zinc-300 transition hover:border-white/25 hover:bg-[#18181B] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <span>{q}</span>
                    <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-zinc-600 transition group-hover:text-zinc-200" aria-hidden="true" />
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

      <footer className="border-t border-white/[0.08] bg-[#050505] px-4 py-3 sm:px-6">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitCurrent();
          }}
          className="mx-auto max-w-3xl"
        >
          <div className="flex items-end gap-2 rounded-2xl border border-white/[0.12] bg-[#111113] p-2 transition focus-within:border-white/30">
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
              className="max-h-36 min-h-[40px] flex-1 resize-y bg-transparent px-2 py-2 text-sm text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            />

            {isAsking ? (
              <button
                type="button"
                onClick={onStopGenerating}
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 text-xs font-medium text-amber-200 transition hover:bg-amber-500/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                <span>Stop generating</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!canSend}
                aria-label="Send question"
                className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-zinc-100 px-3.5 text-xs font-medium text-zinc-950 transition hover:bg-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-600"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Send</span>
              </button>
            )}
          </div>

          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-zinc-500">
            <div className="flex flex-wrap items-center gap-2">
              {chatModes.length > 0 && onChangeChatMode && (
                <div
                  role="group"
                  aria-label="Chat answer mode"
                  className="inline-flex items-center rounded-lg border border-white/[0.09] bg-[#0D0D10] p-0.5"
                >
                  {chatModes.map((m) => {
                    const active = m.id === chatMode;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        disabled={isAsking}
                        title={m.description ? `${m.label} (${m.model}) — ${m.description}` : m.model}
                        aria-pressed={active}
                        onClick={() => onChangeChatMode(m.id)}
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? "bg-zinc-100 text-zinc-950"
                            : "text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              )}

              <span className="text-zinc-500">
                {hasSelectedDocs
                  ? (() => {
                      const activeOption = chatModes.find((m) => m.id === chatMode);
                      return activeOption
                        ? `Model: ${activeOption.model}`
                        : "Answers strictly from your selected documents";
                    })()
                  : "Chat disabled until at least 1 document is selected"}
              </span>
            </div>

            {input.length >= 800 && (
              <span className={input.length >= 980 ? "text-amber-400" : "text-zinc-400"}>
                {input.length} / {MAX_QUESTION_LENGTH}
              </span>
            )}
          </div>
        </form>
      </footer>
    </main>
  );
}
