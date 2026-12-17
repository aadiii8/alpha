import { useEffect, useState } from "react";
import Sidebar from "./components/Sidebar.jsx";
import ChatWindow from "./components/ChatWindow.jsx";
import AccessKeyScreen from "./components/AccessKeyScreen.jsx";
import { subscribeAuthRequired } from "./api.js";
import { useDocuments } from "./hooks/useDocuments.js";
import { useChat } from "./hooks/useChat.js";

const SIDEBAR_STORAGE_KEY = "alpha_desktop_sidebar_open";

function readInitialSidebarOpen() {
  try {
    const saved = window.localStorage.getItem(SIDEBAR_STORAGE_KEY);
    return saved === null ? true : saved !== "false";
  } catch {
    return true;
  }
}

export default function App() {
  const [isDesktopSidebarOpen, setIsDesktopSidebarOpen] = useState(readInitialSidebarOpen);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [needsAccessKey, setNeedsAccessKey] = useState(false);
  const [authErrorMessage, setAuthErrorMessage] = useState("");
  const [authVersion, setAuthVersion] = useState(0);
  const [showWakeupBanner, setShowWakeupBanner] = useState(false);

  useEffect(() => {
    return subscribeAuthRequired((message) => {
      setAuthErrorMessage(message || "Access key required.");
      setNeedsAccessKey(true);
    });
  }, []);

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
  } = useDocuments(authVersion);

  const {
    conversations,
    activeConversationId,
    isLoadingChats,
    chatsError,
    clearChatsError,
    messages,
    isAsking,
    chatModes,
    chatMode,
    setChatMode,
    sendQuestion,
    retryMessage,
    stopGenerating,
    startNewChat,
    selectConversation,
    handleRenameConversation,
    handleDeleteConversation,
  } = useChat(authVersion);

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(isDesktopSidebarOpen));
    } catch {
      // Ignore storage errors in restricted environments.
    }
  }, [isDesktopSidebarOpen]);

  // Show a gentle free-tier wake-up hint whenever the initial load takes more than 2.5 seconds.
  useEffect(() => {
    if (!isLoadingDocs || needsAccessKey) {
      setShowWakeupBanner(false);
      return;
    }
    const timer = setTimeout(() => setShowWakeupBanner(true), 2500);
    return () => clearTimeout(timer);
  }, [isLoadingDocs, needsAccessKey]);

  const handleAccessUnlocked = () => {
    setNeedsAccessKey(false);
    setAuthErrorMessage("");
    setAuthVersion((v) => v + 1);
  };

  if (needsAccessKey) {
    return (
      <AccessKeyScreen
        initialMessage={authErrorMessage}
        onUnlocked={handleAccessUnlocked}
      />
    );
  }

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-[#050505] text-zinc-100">
      {showWakeupBanner && (
        <div
          role="status"
          className="border-b border-amber-500/25 bg-amber-500/10 px-4 py-1.5 text-center text-xs text-amber-200"
        >
          Server is waking up, this can take up to a minute on the free plan.
        </div>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <Sidebar
          isDesktopOpen={isDesktopSidebarOpen}
          onToggleDesktop={() => setIsDesktopSidebarOpen((v) => !v)}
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
          conversations={conversations}
          activeConversationId={activeConversationId}
          isLoadingChats={isLoadingChats}
          chatsError={chatsError}
          isAsking={isAsking}
          onClearChatsError={clearChatsError}
          onNewChat={startNewChat}
          onSelectChat={selectConversation}
          onRenameChat={handleRenameConversation}
          onDeleteChat={handleDeleteConversation}
        />

        <ChatWindow
          messages={messages}
          isAsking={isAsking}
          chatModes={chatModes}
          chatMode={chatMode}
          onChangeChatMode={setChatMode}
          totalDocuments={documents.length}
          selectedCount={selectedIds.length}
          isDesktopSidebarOpen={isDesktopSidebarOpen}
          onSendQuestion={(question) => sendQuestion(question, selectedIds)}
          onRetryMessage={(messageId) => retryMessage(messageId, selectedIds)}
          onStopGenerating={stopGenerating}
          onClearChat={startNewChat}
          onToggleDesktopSidebar={() => setIsDesktopSidebarOpen((v) => !v)}
          onOpenMobileSidebar={() => setIsMobileSidebarOpen(true)}
        />
      </div>
    </div>
  );
}
