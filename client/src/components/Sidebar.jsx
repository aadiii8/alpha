import { useEffect } from "react";
import { PanelLeftClose, X } from "lucide-react";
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
  onToggleDesktop,
  onCloseMobile,
}) {
  return (
    <div className="flex h-full flex-col gap-4 overflow-hidden p-4">
      <div className="flex items-center justify-between border-b border-white/[0.06] pb-3">
        <div>
          <h1 className="text-base font-semibold tracking-tight text-zinc-100">Alpha</h1>
          <p className="text-[11px] text-zinc-500">RAG Knowledge Assistant</p>
        </div>

        <div className="flex items-center gap-1">
          {onToggleDesktop && (
            <button
              type="button"
              onClick={onToggleDesktop}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="hidden rounded-lg p-1.5 text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 md:inline-flex"
            >
              <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close sidebar"
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-white/30 md:hidden"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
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

export default function Sidebar({
  isDesktopOpen = true,
  onToggleDesktop,
  isOpenMobile,
  onCloseMobile,
  ...props
}) {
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
      <aside
        aria-hidden={!isDesktopOpen}
        inert={!isDesktopOpen}
        className={`hidden h-full shrink-0 overflow-hidden bg-[#0A0A0C] transition-[width] duration-200 md:block ${
          isDesktopOpen ? "w-80 border-r border-white/[0.08] lg:w-96" : "w-0 border-r-0"
        }`}
      >
        <div className="h-full w-80 lg:w-96">
          <SidebarContent {...props} onToggleDesktop={onToggleDesktop} />
        </div>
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
            className="fixed inset-0 bg-black/80 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside className="relative z-50 h-full w-80 max-w-[85vw] border-r border-white/[0.1] bg-[#0A0A0C] shadow-2xl">
            <SidebarContent {...props} onCloseMobile={onCloseMobile} />
          </aside>
        </div>
      )}
    </>
  );
}
