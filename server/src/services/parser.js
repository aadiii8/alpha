import fs from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";

export const MAX_PDF_PAGES = 150;
const VIRTUAL_PAGE_SIZE = 3000;

const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function createHttpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/**
 * Reconstructs readable text from pdfjs text items.
 * Preserving end-of-line markers keeps paragraph boundaries intact for the chunker.
 */
function itemsToText(items) {
  let raw = "";
  for (const item of items) {
    raw += item.str;
    raw += item.hasEOL ? "\n" : " ";
  }

  return raw
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Splits plain text into virtual pages (~3000 chars) on paragraph boundaries
 * so TXT and DOCX files still produce meaningful page numbers for citations.
 */
function splitTextIntoVirtualPages(rawText) {
  const clean = rawText.replace(/\r\n/g, "\n").trim();
  if (!clean) return [];

  const paragraphs = clean
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const pages = [];
  let current = "";

  const pushCurrent = () => {
    if (current.trim()) {
      pages.push({ pageNumber: pages.length + 1, text: current.trim() });
      current = "";
    }
  };

  for (const para of paragraphs) {
    // Handle an unusually long single paragraph by slicing cleanly on whitespace.
    if (para.length > VIRTUAL_PAGE_SIZE) {
      pushCurrent();
      let start = 0;
      while (start < para.length) {
        let end = Math.min(start + VIRTUAL_PAGE_SIZE, para.length);
        if (end < para.length) {
          const lastSpace = para.lastIndexOf(" ", end);
          if (lastSpace > start + VIRTUAL_PAGE_SIZE * 0.5) end = lastSpace;
        }
        pages.push({ pageNumber: pages.length + 1, text: para.slice(start, end).trim() });
        start = end;
        while (start < para.length && /\s/.test(para[start])) start++;
      }
      continue;
    }

    const candidate = current ? `${current}\n\n${para}` : para;
    if (candidate.length > VIRTUAL_PAGE_SIZE) {
      pushCurrent();
      current = para;
    } else {
      current = candidate;
    }
  }

  pushCurrent();
  return pages;
}

/**
 * Extracts text per page from an in-memory PDF buffer.
 * Enforces maxPages when set so oversized PDFs fail before expensive embedding calls.
 */
export async function parsePdfBuffer(buffer, { maxPages = MAX_PDF_PAGES } = {}) {
  const loadingTask = getDocument({
    data: new Uint8Array(buffer),
    verbosity: VerbosityLevel.ERRORS,
  });

  const pdfDoc = await loadingTask.promise.catch((err) => {
    if (err?.name === "PasswordException") {
      throw createHttpError(422, "Password-protected PDFs are not supported.");
    }
    throw createHttpError(422, "Could not read this PDF file (it may be corrupted or invalid).");
  });
  try {
    if (maxPages && pdfDoc.numPages > maxPages) {
      throw createHttpError(
        422,
        `PDF has ${pdfDoc.numPages} pages, which exceeds the ${maxPages}-page limit.`
      );
    }

    const pages = [];
    for (let pageNumber = 1; pageNumber <= pdfDoc.numPages; pageNumber++) {
      const page = await pdfDoc.getPage(pageNumber);
      const textContent = await page.getTextContent();
      pages.push({
        pageNumber,
        text: itemsToText(textContent.items),
      });
      page.cleanup();
    }
    return pages;
  } catch (err) {
    if (err.status) throw err;
    throw createHttpError(422, "Failed to extract text from this PDF file.");
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Extracts text per page from a PDF file path (used by CLI scripts).
 */
export async function parsePdf(filePath) {
  const fileBuffer = await fs.readFile(filePath);
  return parsePdfBuffer(fileBuffer, { maxPages: null });
}

const ALLOWED_MIMES_BY_EXT = {
  ".pdf": new Set(["application/pdf", "application/x-pdf", "application/octet-stream", ""]),
  ".txt": new Set(["text/plain", "text/markdown", "application/octet-stream", ""]),
  ".docx": new Set([
    DOCX_MIME,
    "application/zip",
    "application/x-zip-compressed",
    "application/octet-stream",
    "",
  ]),
};

function resolveDocumentKind(filename, mimeType) {
  const ext = path.extname(filename || "").toLowerCase();
  const mime = (mimeType || "").split(";")[0].trim().toLowerCase();

  if (ext) {
    const allowedMimes = ALLOWED_MIMES_BY_EXT[ext];
    if (!allowedMimes || !allowedMimes.has(mime)) {
      return null;
    }
    return ext.slice(1);
  }

  if (mime === "application/pdf") return "pdf";
  if (mime === "text/plain") return "txt";
  if (mime === DOCX_MIME) return "docx";
  return null;
}

/**
 * Parses an uploaded PDF, TXT, or DOCX buffer into [{ pageNumber, text }].
 */
export async function parseDocument({ buffer, filename, mimeType }) {
  const kind = resolveDocumentKind(filename, mimeType);
  if (!kind) {
    throw createHttpError(
      415,
      "Unsupported file type. Only PDF, TXT, and DOCX files are allowed."
    );
  }

  if (kind === "pdf") {
    return parsePdfBuffer(buffer, { maxPages: MAX_PDF_PAGES });
  }

  if (kind === "txt") {
    return splitTextIntoVirtualPages(Buffer.from(buffer).toString("utf8"));
  }

  try {
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(buffer) });
    return splitTextIntoVirtualPages(value || "");
  } catch {
    throw createHttpError(422, "Could not read this DOCX file (it may be corrupted or invalid).");
  }
}
