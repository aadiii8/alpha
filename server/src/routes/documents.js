import path from "node:path";
import express from "express";
import multer from "multer";
import { ingestDocument } from "../services/ingest.js";
import { deleteDocument, listDocuments } from "../db/queries.js";
import { uploadRateLimiter } from "../middleware/security.js";

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = new Set([".pdf", ".txt", ".docx"]);
let uploadInFlight = false;

const router = express.Router();

function acquireUploadSlot(req, res, next) {
  if (uploadInFlight) {
    return res.status(503).json({
      error: "Another document upload is currently processing. Please wait a moment and try again.",
    });
  }

  uploadInFlight = true;
  let released = false;
  res.locals.releaseUploadSlot = () => {
    if (!released) {
      released = true;
      uploadInFlight = false;
    }
  };
  res.on("finish", res.locals.releaseUploadSlot);
  res.on("close", () => {
    // Only release on premature client disconnect if we haven't entered the ingest handler's finally block.
    if (!res.locals.inUploadHandler) {
      res.locals.releaseUploadSlot();
    }
  });
  return next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      const err = new Error("Unsupported file type. Only PDF, TXT, and DOCX files are allowed.");
      err.status = 415;
      return cb(err);
    }
    cb(null, true);
  },
});

function handleSingleUpload(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return res.status(413).json({ error: "File exceeds the 10 MB size limit." });
      }
      if (err.code === "LIMIT_UNEXPECTED_FILE") {
        return res.status(400).json({ error: "Expected multipart file field named 'file'." });
      }
      return res.status(400).json({ error: "Invalid file upload request." });
    }

    const status = Number.isInteger(err.status) ? err.status : 400;
    return res.status(status).json({ error: err.message });
  });
}

router.post(
  "/documents",
  uploadRateLimiter,
  acquireUploadSlot,
  handleSingleUpload,
  async (req, res, next) => {
    res.locals.inUploadHandler = true;
    const abortController = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    try {
      if (!req.file) {
        return res.status(400).json({ error: "No file uploaded. Use multipart field 'file'." });
      }

      if (req.file.size === 0 || req.file.buffer.length === 0) {
        return res.status(400).json({ error: "Uploaded file is empty." });
      }

      const document = await ingestDocument(req.file, {
        abortSignal: abortController.signal,
      });
      return res.status(201).json({ document });
    } catch (err) {
      if (err.name === "AbortError" || abortController.signal.aborted || res.writableEnded) {
        return;
      }
      if (err.status === 409) {
        return res.status(409).json({
          error: err.message,
          existingId: err.existingDocumentId ?? null,
        });
      }
      if (err.status && err.status >= 400 && err.status < 500) {
        return res.status(err.status).json({ error: err.message });
      }
      return next(err);
    } finally {
      res.locals.releaseUploadSlot?.();
    }
  }
);

router.get("/documents", async (req, res, next) => {
  try {
    const documents = await listDocuments();
    return res.json({ documents });
  } catch (err) {
    return next(err);
  }
});

router.delete("/documents/:id", async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({ error: "Invalid document id." });
    }

    const deleted = await deleteDocument(id);
    if (!deleted) {
      return res.status(404).json({ error: "Document not found." });
    }

    return res.json({ deleted: true, id: deleted.id });
  } catch (err) {
    return next(err);
  }
});

export default router;
