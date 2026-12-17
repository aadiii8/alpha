import { runWithLlmFallback } from "./llm.js";

const CONDENSE_TIMEOUT_MS = 15_000;

function formatHistory(history) {
  return history
    .slice(-4)
    .map((msg) => `${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`)
    .join("\n");
}

/**
 * Rewrites a follow-up question into a standalone question using the last ~4 messages
 * plus the currently selected document filenames so checkbox changes are respected.
 */
export async function condenseQuestion(
  history,
  question,
  { abortSignal = null, providersOverride, selectedFilenames = [] } = {}
) {
  if (!Array.isArray(history) || history.length === 0) {
    return question;
  }

  const activeFilesLine =
    Array.isArray(selectedFilenames) && selectedFilenames.length > 0
      ? `\n<selected_documents>\n${selectedFilenames.join(", ")}\n</selected_documents>\n`
      : "";

  const prompt = `Rewrite the user's latest follow-up question into a clear, self-contained standalone question using the conversation history so it can be used to search a document database.

RULES:
1. Resolve pronouns and ordinal references (such as "it", "they", "that", "the second one", "the third one") using the conversation history.
2. If <selected_documents> is provided and the latest question asks generically about "these documents", "these PDFs", "selected files", or "this document", refer to the files in <selected_documents> rather than an unrelated older document from history.
3. Do NOT answer the question.
4. If the latest question is already standalone or unrelated to the history, return it unchanged.
5. Output ONLY the rewritten standalone question text, with no quotes or preamble.
${activeFilesLine}
<conversation_history>
${formatHistory(history)}
</conversation_history>

LATEST QUESTION:
${question}

STANDALONE QUESTION:`;

  try {
    const rewritten = await runWithLlmFallback(prompt, {
      temperature: 0.1,
      timeoutMs: CONDENSE_TIMEOUT_MS,
      abortSignal,
      providersOverride,
    });
    return rewritten?.trim() || question;
  } catch (err) {
    if (abortSignal?.aborted || err?.name === "AbortError") throw err;
    console.warn("condenseQuestion fallback:", err.message?.split("\n")[0] || "error");
    return question;
  }
}
