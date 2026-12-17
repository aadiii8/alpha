import { useEffect, useState } from "react";
import { Check, MessageSquare, Pencil, Plus, Trash2, X } from "lucide-react";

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

export default function ChatList({
  conversations,
  activeConversationId,
  isLoading,
  chatsError,
  isBusy,
  onClearError,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
}) {
  const [editingId, setEditingId] = useState(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  useEffect(() => {
    setConfirmDeleteId(null);
    setEditingId(null);
  }, [activeConversationId]);

  const startEditing = (conv) => {
    setConfirmDeleteId(null);
    setEditingId(conv.id);
    setDraftTitle(conv.title);
  };

  const submitRename = async (id) => {
    const clean = draftTitle.trim();
    if (clean) {
      await onRenameChat(id, clean);
    }
    setEditingId(null);
  };

  return (
    <section aria-label="Chat history" className="flex max-h-56 min-h-0 flex-col">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-mono text-[11px] font-medium uppercase tracking-wider text-zinc-500">
          Chats ({conversations.length})
        </h2>
        <button
          type="button"
          disabled={isBusy}
          onClick={onNewChat}
          className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#121214] px-2 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-white/25 hover:bg-[#1A1A1D] hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 disabled:opacity-40"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          New chat
        </button>
      </div>

      {chatsError && (
        <div
          role="alert"
          className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/50 px-2.5 py-1.5 text-[11px] text-rose-200"
        >
          <span className="truncate">{chatsError}</span>
          <button type="button" onClick={onClearError} aria-label="Dismiss chat error">
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
        {isLoading ? (
          <div className="h-10 animate-pulse rounded-lg bg-[#121214]" />
        ) : conversations.length === 0 ? (
          <p className="rounded-lg border border-white/[0.06] bg-[#0E0E10] px-3 py-2.5 text-[11px] text-zinc-500">
            No saved chats yet. Ask a question to start one.
          </p>
        ) : (
          conversations.map((conv) => {
            const isActive = conv.id === activeConversationId;
            const isEditing = editingId === conv.id;
            const isConfirming = confirmDeleteId === conv.id;

            return (
              <div
                key={conv.id}
                className={`rounded-lg border px-2.5 py-2 transition ${
                  isActive
                    ? "border-white/25 bg-white/[0.07]"
                    : "border-white/[0.06] bg-[#101012] hover:border-white/[0.14]"
                }`}
              >
                {isEditing ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitRename(conv.id);
                    }}
                    className="flex items-center gap-1"
                  >
                    <input
                      type="text"
                      autoFocus
                      maxLength={120}
                      value={draftTitle}
                      onChange={(e) => setDraftTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingId(null);
                      }}
                      aria-label="Rename conversation"
                      className="min-w-0 flex-1 rounded border border-white/25 bg-[#050505] px-2 py-0.5 text-xs text-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Save chat title"
                      className="rounded p-1 text-emerald-400 hover:bg-white/[0.08]"
                    >
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      aria-label="Cancel rename"
                      className="rounded p-1 text-zinc-400 hover:bg-white/[0.08]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => onSelectChat(conv.id)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left focus:outline-none"
                    >
                      <MessageSquare
                        className={`h-3.5 w-3.5 shrink-0 ${
                          isActive ? "text-zinc-100" : "text-zinc-600"
                        }`}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <p title={conv.title} className="truncate text-xs font-medium text-zinc-200">
                          {conv.title}
                        </p>
                        <p className="text-[10px] text-zinc-500">
                          {formatRelativeTime(conv.updated_at)}
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => startEditing(conv)}
                      aria-label={`Rename ${conv.title}`}
                      className="rounded p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200"
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmDeleteId(conv.id)}
                      aria-label={`Delete ${conv.title}`}
                      className="rounded p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                )}

                {isConfirming && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded border border-rose-500/30 bg-rose-950/30 px-2 py-1 text-[11px]">
                    <span className="text-rose-200">Delete chat?</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteChat(conv.id);
                          setConfirmDeleteId(null);
                        }}
                        className="rounded bg-rose-600 px-1.5 py-0.5 font-medium text-white hover:bg-rose-500"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-300 hover:bg-zinc-700"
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
