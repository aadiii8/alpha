import { useState } from "react";
import Sidebar from "./components/Sidebar.jsx";
import ChatWindow from "./components/ChatWindow.jsx";
import { useDocuments } from "./hooks/useDocuments.js";
import { useChat } from "./hooks/useChat.js";

export default function App() {
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);

  const {
    documents,
    selectedIds,
    isLoadingDocs,
    docsError,
    isUploading,
    uploadError,
    deletingId,
    clearUploadError,
    clearDocsError,
    handleUpload,
    handleDelete,
    toggleSelect,
    selectAll,
    clearSelection,
  } = useDocuments();

  const { messages, isAsking, sendQuestion, retryMessage, clearChat } = useChat();

  return (
    <div className="flex h-screen w-full overflow-hidden bg-slate-950 text-slate-100">
      <Sidebar
        isOpenMobile={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
        documents={documents}
        selectedIds={selectedIds}
        isLoadingDocs={isLoadingDocs}
        docsError={docsError}
        isUploading={isUploading}
        uploadError={uploadError}
        deletingId={deletingId}
        onClearUploadError={clearUploadError}
        onClearDocsError={clearDocsError}
        onUpload={handleUpload}
        onDelete={handleDelete}
        onToggleSelect={toggleSelect}
        onSelectAll={selectAll}
        onClearSelection={clearSelection}
      />

      <ChatWindow
        messages={messages}
        isAsking={isAsking}
        totalDocuments={documents.length}
        selectedCount={selectedIds.length}
        onSendQuestion={(question) => sendQuestion(question, selectedIds)}
        onRetryMessage={(messageId) => retryMessage(messageId, selectedIds)}
        onClearChat={clearChat}
        onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
      />
    </div>
  );
}
