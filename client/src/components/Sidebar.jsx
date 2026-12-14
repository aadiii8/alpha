import { useEffect } from "react";
import { Sparkles, X } from "lucide-react";
import UploadPanel from "./UploadPanel.jsx";
import ChatList from "./ChatList.jsx";
import DocumentList from "./DocumentList.jsx";

function SidebarContent({
  documents,
  selectedIds,
  isLoadingDocs,
  docsError,
  isUploading,
  uploadError,
  deletingId,
  onClearUploadError,
  onClearDocsError,
  onUpload,
  onDelete,
  onToggleSelect,
  onSelectAll,
  onClearSelection,
  conversations,
  activeConversationId,
  isLoadingChats,
  chatsError,
  isAsking,
  onClearChatsError,
  onNewChat,
  onSelectChat,
  onRenameChat,
  onDeleteChat,
  onCloseMobile,
}) {
  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-400 ring-1 ring-indigo-500/30">
            <Sparkles className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-white">Alpha</h1>
            <p className="text-[11px] text-slate-400">RAG Knowledge Assistant</p>
          </div>
        </div>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 md:hidden"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      <UploadPanel
        isUploading={isUploading}
        uploadError={uploadError}
        onClearError={onClearUploadError}
        onUpload={onUpload}
      />

      <ChatList
        conversations={conversations}
        activeConversationId={activeConversationId}
        isLoading={isLoadingChats}
        chatsError={chatsError}
        isBusy={isAsking}
        onClearError={onClearChatsError}
        onNewChat={() => {
          onNewChat();
          onCloseMobile?.();
        }}
        onSelectChat={async (id) => {
          await onSelectChat(id);
          onCloseMobile?.();
        }}
        onRenameChat={onRenameChat}
        onDeleteChat={onDeleteChat}
      />

      <DocumentList
        documents={documents}
        selectedIds={selectedIds}
        isLoading={isLoadingDocs}
        docsError={docsError}
        deletingId={deletingId}
        onClearDocsError={onClearDocsError}
        onToggleSelect={onToggleSelect}
        onSelectAll={onSelectAll}
        onClearSelection={onClearSelection}
        onDelete={onDelete}
      />
    </div>
  );
}

export default function Sidebar({ isOpenMobile, onCloseMobile, ...props }) {
  useEffect(() => {
    if (!isOpenMobile) return;
    const handleKeyDown = (e) => {
      if (e.key === "Escape") onCloseMobile();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpenMobile, onCloseMobile]);

  return (
    <>
      <aside className="hidden h-full w-80 shrink-0 border-r border-slate-800/90 bg-slate-900/70 md:block lg:w-96">
        <SidebarContent {...props} />
      </aside>

      {isOpenMobile && (
        <div
          className="fixed inset-0 z-40 flex md:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Documents sidebar"
        >
          <div
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full w-80 max-w-[85vw] border-r border-slate-800 bg-slate-950 shadow-2xl">
            <SidebarContent {...props} onCloseMobile={onCloseMobile} />
          </aside>
        </div>
      )}
    </>
  );
}
