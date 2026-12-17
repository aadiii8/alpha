import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteConversation,
  fetchChatModes,
  fetchConversation,
  fetchConversations,
  renameConversation,
  streamQuestion,
} from "../api.js";

const STORAGE_KEY = "alpha.activeConversationId";
const MODE_STORAGE_KEY = "alpha.chatMode";

const DEFAULT_MODES = [
  { id: "fast", label: "Fast", model: "gemini-3.5-flash-lite", description: "Quick answers & higher free-tier quota" },
  { id: "quality", label: "Quality", model: "gemini-3.8-flash", description: "Deeper synthesis across pages" },
];

function readSavedMode() {
  try {
    const saved = localStorage.getItem(MODE_STORAGE_KEY);
    return saved === "quality" ? "quality" : "fast";
  } catch {
    return "fast";
  }
}

function saveMode(mode) {
  try {
    localStorage.setItem(MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

let nextMessageId = 1;
function makeId() {
  return `msg-${nextMessageId++}`;
}

function saveActiveId(id) {
  try {
    if (id) {
      localStorage.setItem(STORAGE_KEY, id);
    } else {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

function readSavedId() {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * Manages streaming chat messages, persistent conversation history, and follow-up state.
 */
export function useChat(authVersion = 0) {
  const [conversations, setConversations] = useState([]);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [isLoadingChats, setIsLoadingChats] = useState(true);
  const [chatsError, setChatsError] = useState(null);
  const [messages, setMessages] = useState([]);
  const [isAsking, setIsAsking] = useState(false);
  const [chatModes, setChatModes] = useState(DEFAULT_MODES);
  const [chatMode, setChatModeState] = useState(readSavedMode);

  const setChatMode = useCallback((nextMode) => {
    const normalized = nextMode === "quality" ? "quality" : "fast";
    setChatModeState(normalized);
    saveMode(normalized);
  }, []);

  const abortRef = useRef(null);

  const refreshConversations = useCallback(async () => {
    try {
      const list = await fetchConversations();
      setConversations(list);
      return list;
    } catch (err) {
      if (err.status !== 401) {
        setChatsError(err.message);
      }
      return [];
    }
  }, []);

  const selectConversation = useCallback(async (id) => {
    if (!id) return;
    setChatsError(null);
    try {
      const data = await fetchConversation(id);
      setActiveConversationId(data.conversation.id);
      saveActiveId(data.conversation.id);
      setMessages(
        (data.messages || []).map((m) => ({
          id: `db-${m.id}`,
          role: m.role,
          content: m.content,
          grounded: m.grounded ?? true,
          sources: m.sources || [],
          isError: false,
          isStreaming: false,
          failedQuestion: null,
        }))
      );
    } catch (err) {
      if (err.status !== 401) {
        setChatsError(err.message);
      }
      saveActiveId(null);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const [list, modesData] = await Promise.all([
          fetchConversations(),
          fetchChatModes().catch(() => null),
        ]);
        if (!mounted) return;
        setConversations(list);
        if (Array.isArray(modesData?.modes) && modesData.modes.length > 0) {
          setChatModes(modesData.modes);
        }

        const savedId = readSavedId();
        if (savedId && list.some((c) => c.id === savedId)) {
          await selectConversation(savedId);
        } else if (savedId) {
          saveActiveId(null);
        }
      } catch (err) {
        if (mounted && err.status !== 401) setChatsError(err.message);
      } finally {
        if (mounted) setIsLoadingChats(false);
      }
    })();

    return () => {
      mounted = false;
      abortRef.current?.abort();
    };
  }, [authVersion, selectConversation]);

  const startNewChat = useCallback(() => {
    if (isAsking) return;
    setActiveConversationId(null);
    saveActiveId(null);
    setMessages([]);
  }, [isAsking]);

  const handleRenameConversation = useCallback(async (id, newTitle) => {
    const clean = newTitle.trim();
    if (!clean) return;
    setChatsError(null);
    try {
      const updated = await renameConversation(id, clean);
      setConversations((prev) =>
        prev.map((c) => (c.id === id ? updated : c))
      );
    } catch (err) {
      setChatsError(err.message);
    }
  }, []);

  const handleDeleteConversation = useCallback(
    async (id) => {
      setChatsError(null);
      try {
        await deleteConversation(id);
        setConversations((prev) => prev.filter((c) => c.id !== id));
        if (activeConversationId === id) {
          setActiveConversationId(null);
          saveActiveId(null);
          setMessages([]);
        }
      } catch (err) {
        setChatsError(err.message);
      }
    },
    [activeConversationId]
  );

  const runStream = useCallback(
    async ({
      question,
      documentIds,
      userMessageId,
      assistantMessageId,
      conversationIdOverride = undefined,
      skipUserInsert = false,
      modeOverride = undefined,
    }) => {
      const controller = new AbortController();
      abortRef.current = controller;
      setIsAsking(true);
      const activeMode = modeOverride || chatMode;

      let resolvedConversationId =
        conversationIdOverride !== undefined ? conversationIdOverride : activeConversationId;
      let receivedDone = false;

      try {
        await streamQuestion({
          question,
          documentIds,
          conversationId: resolvedConversationId,
          skipUserInsert,
          mode: activeMode,
          signal: controller.signal,
          onSources: (payload) => {
            if (payload.conversationId) {
              resolvedConversationId = payload.conversationId;
              setActiveConversationId(payload.conversationId);
              saveActiveId(payload.conversationId);
            }

            if (
              userMessageId &&
              payload.standaloneQuestion &&
              payload.standaloneQuestion.trim().toLowerCase() !== question.trim().toLowerCase()
            ) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === userMessageId
                    ? { ...m, searchedFor: payload.standaloneQuestion }
                    : m
                )
              );
            }

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      grounded: Boolean(payload.grounded),
                      sources: payload.sources || [],
                    }
                  : m
              )
            );
          },
          onToken: (text) => {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? { ...m, content: `${m.content}${text}` }
                  : m
              )
            );
          },
          onDone: (payload) => {
            receivedDone = true;
            resolvedConversationId = payload.conversationId;
            if (payload.conversationId) {
              setActiveConversationId(payload.conversationId);
              saveActiveId(payload.conversationId);
            }

            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMessageId
                  ? {
                      ...m,
                      content: payload.answer,
                      grounded: Boolean(payload.grounded),
                      sources: payload.sources || [],
                      isStreaming: false,
                      isError: false,
                    }
                  : m
              )
            );
          },
        });

        if (!receivedDone && !controller.signal.aborted) {
          throw new Error("Stream ended unexpectedly before completion.");
        }

        await refreshConversations();
      } catch (err) {
        if (err.name === "AbortError") {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMessageId
                ? {
                    ...m,
                    content: m.content || "_Generation stopped._",
                    isStreaming: false,
                  }
                : m
            )
          );
          if (!receivedDone && !controller.signal.aborted) {
          throw new Error("Stream ended unexpectedly before completion.");
        }

        await refreshConversations();
          return;
        }

        if (err.data?.conversationId) {
          resolvedConversationId = err.data.conversationId;
          setActiveConversationId(resolvedConversationId);
          saveActiveId(resolvedConversationId);
        }

        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMessageId
              ? {
                  ...m,
                  content: err.message || "Something went wrong while answering your question.",
                  grounded: false,
                  sources: [],
                  isStreaming: false,
                  isError: true,
                  failedQuestion: question,
                  failedConversationId: resolvedConversationId,
                }
              : m
          )
        );

        if (resolvedConversationId) {
          if (!receivedDone && !controller.signal.aborted) {
          throw new Error("Stream ended unexpectedly before completion.");
        }

        await refreshConversations();
        }
      } finally {
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
        setIsAsking(false);
      }
    },
    [activeConversationId, chatMode, refreshConversations]
  );

  const sendQuestion = useCallback(
    async (rawQuestion, documentIds) => {
      const question = rawQuestion.trim();
      if (!question || isAsking || !documentIds?.length) return false;

      const userMessageId = makeId();
      const assistantMessageId = makeId();

      setMessages((prev) => [
        ...prev,
        { id: userMessageId, role: "user", content: question, searchedFor: null },
        {
          id: assistantMessageId,
          role: "assistant",
          content: "",
          grounded: true,
          sources: [],
          isStreaming: true,
          isError: false,
          failedQuestion: null,
        },
      ]);

      await runStream({
        question,
        documentIds,
        userMessageId,
        assistantMessageId,
      });
      return true;
    },
    [isAsking, runStream]
  );

  const retryMessage = useCallback(
    async (messageId, documentIds) => {
      if (isAsking || !documentIds?.length) return;
      const target = messages.find((m) => m.id === messageId);
      if (!target?.failedQuestion) return;

      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                content: "",
                grounded: true,
                sources: [],
                isStreaming: true,
                isError: false,
              }
            : m
        )
      );

      await runStream({
        question: target.failedQuestion,
        documentIds,
        userMessageId: null,
        assistantMessageId: messageId,
        conversationIdOverride: target.failedConversationId ?? activeConversationId,
        skipUserInsert: true,
      });
    },
    [isAsking, messages, runStream]
  );

  const stopGenerating = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  return {
    conversations,
    activeConversationId,
    isLoadingChats,
    chatsError,
    clearChatsError: () => setChatsError(null),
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
  };
}
