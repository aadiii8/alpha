import { useCallback, useState } from "react";
import { askQuestion } from "../api.js";

let nextMessageId = 1;
function makeId() {
  return `msg-${nextMessageId++}`;
}

/**
 * Manages in-memory conversation state, loading indicator, and retryable error bubbles.
 */
export function useChat() {
  const [messages, setMessages] = useState([]);
  const [isAsking, setIsAsking] = useState(false);

  const runQuery = useCallback(async (question, documentIds, targetMessageId = null) => {
    setIsAsking(true);
    try {
      const result = await askQuestion({ question, documentIds });
      const assistantMsg = {
        id: targetMessageId || makeId(),
        role: "assistant",
        content: result.answer,
        grounded: Boolean(result.grounded),
        sources: result.sources || [],
        isError: false,
        failedQuestion: null,
      };

      setMessages((prev) =>
        targetMessageId
          ? prev.map((m) => (m.id === targetMessageId ? assistantMsg : m))
          : [...prev, assistantMsg]
      );
    } catch (err) {
      const errorMsg = {
        id: targetMessageId || makeId(),
        role: "assistant",
        content: err.message || "Something went wrong while answering your question.",
        grounded: false,
        sources: [],
        isError: true,
        failedQuestion: question,
      };

      setMessages((prev) =>
        targetMessageId
          ? prev.map((m) => (m.id === targetMessageId ? errorMsg : m))
          : [...prev, errorMsg]
      );
    } finally {
      setIsAsking(false);
    }
  }, []);

  const sendQuestion = useCallback(
    async (rawQuestion, documentIds) => {
      const question = rawQuestion.trim();
      if (!question || isAsking || !documentIds?.length) return false;

      const userMsg = {
        id: makeId(),
        role: "user",
        content: question,
      };
      setMessages((prev) => [...prev, userMsg]);
      await runQuery(question, documentIds);
      return true;
    },
    [isAsking, runQuery]
  );

  const retryMessage = useCallback(
    async (messageId, documentIds) => {
      if (isAsking || !documentIds?.length) return;
      const target = messages.find((m) => m.id === messageId);
      if (!target?.failedQuestion) return;
      await runQuery(target.failedQuestion, documentIds, messageId);
    },
    [isAsking, messages, runQuery]
  );

  const clearChat = useCallback(() => {
    if (isAsking) return;
    setMessages([]);
  }, [isAsking]);

  return {
    messages,
    isAsking,
    sendQuestion,
    retryMessage,
    clearChat,
  };
}
