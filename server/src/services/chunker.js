const DEFAULT_CHUNK_SIZE = 800;
const DEFAULT_OVERLAP = 120;

function getConfiguredChunkSize() {
  const raw = Number(process.env.CHUNK_SIZE);
  return Number.isInteger(raw) && raw >= 100 ? raw : DEFAULT_CHUNK_SIZE;
}

function getConfiguredOverlap() {
  const raw = Number(process.env.CHUNK_OVERLAP);
  return Number.isInteger(raw) && raw >= 0 ? raw : DEFAULT_OVERLAP;
}

/**
 * Finds the best natural break point before maxEnd so we avoid cutting sentences in half.
 */
function findSplitPoint(text, start, maxEnd) {
  if (maxEnd >= text.length) return text.length;

  // Avoid creating tiny trailing fragments by only looking in the second half of the window.
  const minSearch = start + Math.floor((maxEnd - start) * 0.5);
  const window = text.slice(minSearch, maxEnd);

  const paragraphBreak = window.lastIndexOf("\n\n");
  if (paragraphBreak !== -1) return minSearch + paragraphBreak + 2;

  const sentenceMatches = [...window.matchAll(/[.!?](?:\s|$)/g)];
  if (sentenceMatches.length > 0) {
    const lastMatch = sentenceMatches[sentenceMatches.length - 1];
    return minSearch + lastMatch.index + 1;
  }

  const lastNewline = window.lastIndexOf("\n");
  if (lastNewline !== -1) return minSearch + lastNewline + 1;

  const lastSpace = window.lastIndexOf(" ");
  if (lastSpace !== -1) return minSearch + lastSpace + 1;

  return maxEnd;
}

/**
 * Advances start with overlap while snapping to a word boundary so overlap does not start mid-word.
 */
function computeNextStart(text, prevStart, splitEnd, overlap) {
  if (splitEnd >= text.length) return text.length;

  let nextStart = Math.max(prevStart + 1, splitEnd - overlap);
  while (nextStart < splitEnd && !/\s/.test(text[nextStart - 1])) {
    nextStart++;
  }
  return nextStart < splitEnd ? nextStart : Math.max(prevStart + 1, splitEnd - overlap);
}

/**
 * Splits a single page's text into overlapping chunks without crossing into other pages.
 */
function splitPageText(text, chunkSize, overlap) {
  const cleanText = text.trim();
  if (!cleanText) return [];

  const slices = [];
  let start = 0;

  while (start < cleanText.length) {
    const maxEnd = start + chunkSize;
    const splitEnd = findSplitPoint(cleanText, start, maxEnd);
    const chunkText = cleanText.slice(start, splitEnd).trim();

    if (chunkText) {
      slices.push(chunkText);
    }
    start = computeNextStart(cleanText, start, splitEnd, overlap);
  }

  return slices;
}

/**
 * Splits extracted pages ([{ pageNumber, text }]) into chunks with page citations intact.
 * Returns [{ text, pageNumber, chunkIndex }].
 */
export function chunkPages(pages, options = {}) {
  const rawChunkSize = options.chunkSize ?? getConfiguredChunkSize();
  const chunkSize = Number.isInteger(rawChunkSize) && rawChunkSize >= 100 ? rawChunkSize : DEFAULT_CHUNK_SIZE;
  const rawOverlap = options.overlap ?? getConfiguredOverlap();
  const overlap = Math.min(
    Number.isInteger(rawOverlap) && rawOverlap >= 0 ? rawOverlap : DEFAULT_OVERLAP,
    Math.floor(chunkSize * 0.5)
  );

  const chunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const pageSlices = splitPageText(page.text || "", chunkSize, overlap);
    for (const text of pageSlices) {
      chunks.push({
        text,
        pageNumber: page.pageNumber,
        chunkIndex,
      });
      chunkIndex++;
    }
  }

  return chunks;
}
