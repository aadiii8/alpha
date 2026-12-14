import express from "express";
import { hasMatchingDocuments } from "../db/queries.js";
import { retrieveContext } from "../services/retriever.js";
import { generateAnswer, NOT_FOUND_MESSAGE } from "../services/llm.js";

const MAX_QUESTION_LENGTH = 1000;
const SNIPPET_LENGTH = 200;

const router = express.Router();

function makeSnippet(text) {
  const clean = (text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= SNIPPET_LENGTH) return clean;
  return `${clean.slice(0, SNIPPET_LENGTH).trimEnd()}...`;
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
      (id) => Number.isInteger(id) && id > 0
    );
    if (!allPositiveInts) {
      return { error: "documentIds must be an array of positive integers." };
    }
    if (body.documentIds.length > 0) {
      documentIds = body.documentIds;
    }
  }

  return { question, documentIds };
}

router.post("/chat", async (req, res, next) => {
  try {
    const parsed = validateChatRequest(req.body);
    if (parsed.error) {
      return res.status(400).json({ error: parsed.error });
    }

    const { question, documentIds } = parsed;
    const docsExist = await hasMatchingDocuments(documentIds);
    if (!docsExist) {
      return res.status(400).json({ error: "Upload a document first" });
    }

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
      });
    }

    const answer = await generateAnswer(question, chunks);
    if (answer.trim() === NOT_FOUND_MESSAGE) {
      return res.json({
        answer: NOT_FOUND_MESSAGE,
        grounded: false,
        sources: [],
      });
    }

    const sources = chunks.map((chunk) => ({
      documentId: chunk.documentId,
      filename: chunk.filename,
      pageNumber: chunk.pageNumber,
      chunkIndex: chunk.chunkIndex,
      similarity: Number(chunk.similarity.toFixed(4)),
      snippet: makeSnippet(chunk.content),
    }));

    return res.json({
      answer,
      grounded: true,
      sources,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;
