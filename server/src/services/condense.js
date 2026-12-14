import { getGeminiClient } from "../config/gemini.js";
import { getLowestThinkingLevel } from "./llm.js";

const CONDENSE_TIMEOUT_MS = 15_000;

function formatHistory(history) {
  return history
    .slice(-4)
    .map((msg) => `${msg.role === "user" ? "User" : "Assistant"}: ${msg.content}`)
    .join("\n");
}

/**
 * Rewrites a follow-up question into a standalone question using the last ~4 messages.
 * Falls back cleanly to the original question on timeout, failure, or empty history.
 */
export async function condenseQuestion(history, question, { abortSignal = null } = {}) {
  if (!Array.isArray(history) || history.length === 0) {
    return question;
  }

  const model = process.env.LLM_MODEL?.trim();
  if (!model) return question;

  const prompt = `Rewrite the user's latest follow-up question into a clear, self-contained standalone question using the conversation history so it can be used to search a document database.

RULES:
1. Resolve pronouns and ordinal references (such as "it", "they", "that", "the second one", "the third one") using the conversation history.
2. Do NOT answer the question.
3. If the latest question is already standalone or unrelated to the history, return it unchanged.
4. Output ONLY the rewritten standalone question text, with no quotes or preamble.

<conversation_history>
${formatHistory(history)}
</conversation_history>

LATEST QUESTION:
${question}

STANDALONE QUESTION:`;

  try {
    const client = getGeminiClient();
    const response = await client.models.generateContent({
      model,
      contents: prompt,
      config: {
        temperature: 0.1,
        httpOptions: { timeout: CONDENSE_TIMEOUT_MS },
        thinkingConfig: {
          thinkingLevel: getLowestThinkingLevel(model),
        },
        ...(abortSignal ? { abortSignal } : {}),
      },
    });

    const rewritten = response?.text?.trim();
    return rewritten || question;
  } catch (err) {
    if (abortSignal?.aborted) throw err;
    console.warn("condenseQuestion fallback:", err.message?.split("\n")[0] || "error");
    return question;
  }
}
