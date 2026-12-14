import express from "express";
import {
  createConversation,
  deleteConversation,
  getConversationWithMessages,
  listConversations,
  renameConversation,
} from "../db/queries.js";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TITLE_LENGTH = 120;

const router = express.Router();

export function isValidUuid(value) {
  return typeof value === "string" && UUID_REGEX.test(value.trim());
}

router.get("/conversations", async (req, res, next) => {
  try {
    const conversations = await listConversations();
    return res.json({ conversations });
  } catch (err) {
    return next(err);
  }
});

router.post("/conversations", async (req, res, next) => {
  try {
    const rawTitle = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    const title = rawTitle ? rawTitle.slice(0, MAX_TITLE_LENGTH) : "New chat";
    const conversation = await createConversation(title);
    return res.status(201).json({ conversation });
  } catch (err) {
    return next(err);
  }
});

router.get("/conversations/:id", async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation id." });
    }

    const result = await getConversationWithMessages(req.params.id);
    if (!result) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    return res.json(result);
  } catch (err) {
    return next(err);
  }
});

router.patch("/conversations/:id", async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation id." });
    }

    if (typeof req.body?.title !== "string" || !req.body.title.trim()) {
      return res.status(400).json({ error: "Title is required." });
    }

    const title = req.body.title.trim().slice(0, MAX_TITLE_LENGTH);
    const updated = await renameConversation(req.params.id, title);
    if (!updated) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    return res.json({ conversation: updated });
  } catch (err) {
    return next(err);
  }
});

router.delete("/conversations/:id", async (req, res, next) => {
  try {
    if (!isValidUuid(req.params.id)) {
      return res.status(400).json({ error: "Invalid conversation id." });
    }

    const deleted = await deleteConversation(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    return res.json({ deleted: true, id: deleted.id });
  } catch (err) {
    return next(err);
  }
});

export default router;
