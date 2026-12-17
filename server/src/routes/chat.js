import express from "express";
import { env } from "../config/env.js";
import {
  createConversation,
  getConversationWithMessages,
  getDocumentFilenames,
  getRecentMessages,
  hasMatchingDocuments,
  insertMessage,
} from "../db/queries.js";
import { retrieveContext } from "../services/retriever.js";
import {
  generateAnswer,
  isNotFoundResponse,
  NOT_FOUND_MESSAGE,
  streamAnswer,
} from "../services/llm.js";
import { condenseQuestion } from "../services/condense.js";
import { consumeDailyChatQuota } from "../services/quota.js";
import { chatRateLimiter } from "../middleware/security.js";
import { isValidUuid } from "./conversations.js";

const MAX_QUESTION_LENGTH = 1000;
const SNIPPET_LENGTH = 200;
const PING_INTERVAL_MS = 15_000;

const router = express.Router();

function getChatModes() {
  return [
    {
      id: "fast",
      label: "Fast",
      model: env.llmModel,
      description: "Quick answers & higher free-tier quota",
    },
    {
      id: "quality",
      label: "Quality",
      model: env.qualityLlmModel,
      description: "Deeper synthesis across pages",
    },
  ];
}

function resolveModelForMode(mode) {
  return mode === "quality" ? env.qualityLlmModel : env.llmModel;
}

function makeSnippet(text) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= SNIPPET_LENGTH) return clean;
  return `${clean.slice(0, SNIPPET_LENGTH).trimEnd()}...`;
}

function makeConversationTitle(question) {
  const clean = question.replace(/\s+/g, " ").trim();
  if (clean.length <= 50) return clean;
  return `${clean.slice(0, 47).trimEnd()}...`;
}

function formatSources(chunks) {
  return chunks.map((chunk) => ({
    documentId: chunk.documentId,
    filename: chunk.filename,
    pageNumber: chunk.pageNumber,
    chunkIndex: chunk.chunkIndex,
    similarity: Number(chunk.similarity.toFixed(4)),
    snippet: makeSnippet(chunk.content),
  }));
}

function validateChatRequest(body) {
  if (typeof body?.question !== "string") {
    return { error: "Question is required." };
  }

  const question = body.question.trim();
  if (!question) {
    return { error: "Question cannot be empty." };
  }

  if (question.length > MAX_QUESTION_LENGTH) {
    return { error: `Question must be ${MAX_QUESTION_LENGTH} characters or fewer.` };
  }

  let documentIds = null;
  if (body.documentIds !== undefined && body.documentIds !== null) {
    if (!Array.isArray(body.documentIds)) {
      return { error: "documentIds must be an array of integers." };
    }
    const allPositiveInts = body.documentIds.every(
      (id) => Number.isSafeInteger(id) && id > 0
    );
    if (!allPositiveInts) {
      return { error: "documentIds must be an array of positive integers." };
    }
    if (body.documentIds.length > 0) {
      documentIds = [...new Set(body.documentIds)];
    }
  }

  let conversationId = null;
  if (body.conversationId !== undefined && body.conversationId !== null) {
    if (!isValidUuid(body.conversationId)) {
      return { error: "Invalid conversationId." };
    }
    conversationId = body.conversationId.trim();
  }

  const skipUserInsert = body?.skipUserInsert === true;

  let mode = "fast";
  if (body?.mode !== undefined && body?.mode !== null) {
    if (typeof body.mode !== "string" || !["fast", "quality"].includes(body.mode.trim())) {
      return { error: "Invalid chat mode. Use 'fast' or 'quality'." };
    }
    mode = body.mode.trim();
  }

  return { question, documentIds, conversationId, skipUserInsert, mode };
}

router.get("/chat/modes", (req, res) => {
  return res.json({
    defaultMode: "fast",
    modes: getChatModes(),
  });
});

router.post("/chat", chatRateLimiter, async (req, res, next) => {
  try {
    const parsed = validateChatRequest(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const { question, documentIds, mode } = parsed;
    const activeModel = resolveModelForMode(mode);
    const docsExist = await hasMatchingDocuments(documentIds);
    if (!docsExist) {
      return res.status(400).json({ error: "Upload a document first" });
    }

    await consumeDailyChatQuota();

    const { chunks, topScore } = await retrieveContext(question, {
      k: 5,
      documentIds,
    });

    // Expose top similarity score in a response header so tests can calibrate thresholds without changing JSON shape.
    res.setHeader("X-Top-Score", topScore.toFixed(4));

    // Skip calling the LLM when no chunk meets the similarity threshold to save quota and keep refusals deterministic.
    if (chunks.length === 0) {
      return res.json({
        answer: NOT_FOUND_MESSAGE,
        grounded: false,
        sources: [],
        mode,
        model: activeModel,
      });
    }

    const answer = await generateAnswer(question, chunks, { modelOverride: activeModel });
    if (isNotFoundResponse(answer)) {
      return res.json({
        answer: NOT_FOUND_MESSAGE,
        grounded: false,
        sources: [],
        mode,
        model: activeModel,
      });
    }

    return res.json({
      answer,
      grounded: true,
      sources: formatSources(chunks),
      mode,
      model: activeModel,
    });
  } catch (err) {
    return next(err);
  }
});

router.post("/chat/stream", chatRateLimiter, async (req, res, next) => {
  try {
    const parsed = validateChatRequest(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const { question, documentIds, conversationId, skipUserInsert, mode } = parsed;
    const activeModel = resolveModelForMode(mode);
    const docsExist = await hasMatchingDocuments(documentIds);
    if (!docsExist) {
      return res.status(400).json({ error: "Upload a document first" });
    }

    let activeConversationId = conversationId;
    let history = [];
    let existingUserMsg = null;

    if (activeConversationId) {
      const existing = await getConversationWithMessages(activeConversationId);
      if (!existing) {
        return res.status(404).json({ error: "Conversation not found." });
      }
      const recent = await getRecentMessages(activeConversationId, 5);
      const lastMsg = recent[recent.length - 1];
      if (skipUserInsert && lastMsg?.role === "user" && lastMsg.content === question) {
        existingUserMsg = lastMsg;
        history = recent.slice(0, -1).slice(-4);
      } else {
        history = recent.slice(-4);
      }
    }

    // Check daily chat quota only after validating the conversation exists (no quota burn on 404).
    await consumeDailyChatQuota();

    if (!activeConversationId) {
      const created = await createConversation(makeConversationTitle(question));
      activeConversationId = created.id;
    }

    const userMsg =
      existingUserMsg ||
      (await insertMessage({
        conversationId: activeConversationId,
        role: "user",
        content: question,
      }));

    // Switch to Server-Sent Events after all pre-flight validations succeed.
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();

    const abortController = new AbortController();
    // Monitor res.on("close") rather than req.on("close") so POST body completion does not falsely abort.
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const sendEvent = (event, payload) => {
      if (abortController.signal.aborted || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const pingTimer = setInterval(() => {
      if (!abortController.signal.aborted && !res.writableEnded) {
        res.write(": ping\n\n");
      }
    }, PING_INTERVAL_MS);

    let streamedPartialText = "";
    let streamedSources = [];

    try {
      const selectedFilenames =
        history.length > 0 ? await getDocumentFilenames(documentIds) : [];
      const standaloneQuestion =
        history.length > 0
          ? await condenseQuestion(history, question, {
              abortSignal: abortController.signal,
              selectedFilenames,
            })
          : question;

      if (abortController.signal.aborted) {
        await insertMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: "_Generation stopped._",
          grounded: false,
          sources: [],
        }).catch(() => {});
        return;
      }

      const { chunks } = await retrieveContext(standaloneQuestion, {
        k: 5,
        documentIds,
      });

      if (abortController.signal.aborted) {
        await insertMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: "_Generation stopped._",
          grounded: false,
          sources: [],
        }).catch(() => {});
        return;
      }

      if (chunks.length === 0) {
        sendEvent("sources", {
          grounded: false,
          sources: [],
          standaloneQuestion,
          conversationId: activeConversationId,
          userMessageId: userMsg.id,
          mode,
          model: activeModel,
        });
        sendEvent("token", { text: NOT_FOUND_MESSAGE });

        const assistantMsg = await insertMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: NOT_FOUND_MESSAGE,
          grounded: false,
          sources: [],
        });

        sendEvent("done", {
          answer: NOT_FOUND_MESSAGE,
          grounded: false,
          sources: [],
          conversationId: activeConversationId,
          userMessageId: userMsg.id,
          assistantMessageId: assistantMsg.id,
          mode,
          model: activeModel,
        });
        return;
      }

      const sources = formatSources(chunks);
      streamedSources = sources;
      sendEvent("sources", {
        grounded: true,
        sources,
        standaloneQuestion,
        conversationId: activeConversationId,
        userMessageId: userMsg.id,
        mode,
        model: activeModel,
      });

      const fullAnswer = await streamAnswer(standaloneQuestion, chunks, {
        history,
        modelOverride: activeModel,
        abortSignal: abortController.signal,
        onToken: (text) => {
          streamedPartialText += text;
          sendEvent("token", { text });
        },
      });

      if (abortController.signal.aborted) {
        const trimmedPartial = streamedPartialText.trim();
        await insertMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: trimmedPartial
            ? `${trimmedPartial}\n\n_(Generation stopped.)_`
            : "_Generation stopped._",
          grounded: Boolean(trimmedPartial),
          sources: trimmedPartial ? streamedSources : [],
        }).catch(() => {});
        return;
      }

      const isRefusal = isNotFoundResponse(fullAnswer);
      const finalGrounded = !isRefusal;
      const finalSources = isRefusal ? [] : sources;
      const finalContent = isRefusal ? NOT_FOUND_MESSAGE : fullAnswer;

      const assistantMsg = await insertMessage({
        conversationId: activeConversationId,
        role: "assistant",
        content: finalContent,
        grounded: finalGrounded,
        sources: finalSources,
      });

      sendEvent("done", {
        answer: finalContent,
        grounded: finalGrounded,
        sources: finalSources,
        conversationId: activeConversationId,
        userMessageId: userMsg.id,
        assistantMessageId: assistantMsg.id,
        mode,
        model: activeModel,
      });
    } catch (err) {
      if (abortController.signal.aborted || err?.name === "AbortError") {
        const trimmedPartial = streamedPartialText.trim();
        await insertMessage({
          conversationId: activeConversationId,
          role: "assistant",
          content: trimmedPartial
            ? `${trimmedPartial}\n\n_(Generation stopped.)_`
            : "_Generation stopped._",
          grounded: Boolean(trimmedPartial),
          sources: trimmedPartial ? streamedSources : [],
        }).catch(() => {});
      } else {
        console.error("Stream chat error:", err.message);
        const safeMessage =
          err.expose || (err.status >= 400 && err.status < 500)
            ? err.message
            : "Something went wrong while generating the answer.";
        sendEvent("error", {
          error: safeMessage,
          conversationId: activeConversationId,
          userMessageId: userMsg.id,
        });
      }
    } finally {
      clearInterval(pingTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  } catch (err) {
    return next(err);
  }
});

export default router;
