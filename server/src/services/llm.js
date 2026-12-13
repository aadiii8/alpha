import { ThinkingLevel } from "@google/genai";
import { getGeminiClient, withGeminiRetry } from "../config/gemini.js";

export const NOT_FOUND_MESSAGE = "I could not find this in the document.";

function getLlmModel() {
  const model = process.env.LLM_MODEL?.trim();
  if (!model) {
    throw new Error("Missing LLM_MODEL in server/.env.");
  }
  return model;
}

/**
 * Formats retrieved chunks and strict grounding rules into a single prompt.
 */
function buildGroundedPrompt(question, chunks) {
  const contextBlocks = chunks
    .map((chunk, idx) => `[Excerpt ${idx + 1} | Page ${chunk.pageNumber}]\n${chunk.text}`)
    .join("\n\n---\n\n");

  return `You are Alpha, a strict document question-answering assistant.

RULES:
1. Answer ONLY using the document excerpts provided below. Do not use outside knowledge or make assumptions.
2. Cite the page number(s) for every fact you include (for example: (Page 2) or (Pages 2, 4)).
3. If the answer cannot be found in the provided excerpts, reply with this exact text and nothing else:
${NOT_FOUND_MESSAGE}

DOCUMENT EXCERPTS:
${contextBlocks}

QUESTION:
${question}

ANSWER:`;
}

const geminiLlm = {
  async generate(prompt) {
    const client = getGeminiClient();
    const model = getLlmModel();

    // Use LOW thinking level (MINIMAL returns HTTP 400 on Gemini 4) and low temperature for grounded answers.
    const response = await withGeminiRetry(
      () =>
        client.models.generateContent({
          model,
          contents: prompt,
          config: {
            temperature: 0.2,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
          },
        }),
      { envVarName: "LLM_MODEL", modelName: model }
    );

    return response?.text?.trim() || NOT_FOUND_MESSAGE;
  },
};

/**
 * Generates an answer grounded strictly in retrievedChunks.
 */
export async function generateAnswer(question, retrievedChunks) {
  if (!retrievedChunks?.length) {
    return NOT_FOUND_MESSAGE;
  }

  const prompt = buildGroundedPrompt(question, retrievedChunks);
  return geminiLlm.generate(prompt);
}
