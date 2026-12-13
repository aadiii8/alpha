import fs from "node:fs/promises";
import { getDocument, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";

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
 * Extracts text per page from a PDF file.
 * Returns an array of { pageNumber, text } in 1-based page order.
 */
export async function parsePdf(filePath) {
  const fileBuffer = await fs.readFile(filePath);
  // Suppress pdfjs font warnings so CLI and server logs stay clean.
  const loadingTask = getDocument({
    data: new Uint8Array(fileBuffer),
    verbosity: VerbosityLevel.ERRORS,
  });

  const pdfDoc = await loadingTask.promise;
  try {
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
  } finally {
    await loadingTask.destroy();
  }
}
