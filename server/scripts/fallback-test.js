import assert from "node:assert/strict";
import http from "node:http";
import { loadEnv } from "../src/config/env.js";
import { getOptionalFallbackProviders } from "../src/config/openaiCompatible.js";
import { buildLlmProviderChain, generateAnswer, streamAnswer } from "../src/services/llm.js";
import { condenseQuestion } from "../src/services/condense.js";

let passed = 0;
function pass(label) {
  passed += 1;
  console.log(`PASS: ${label}`);
}

// Case A: Startup with NO fallback keys configured
const savedEnv = {
  GROQ_API_KEY: process.env.GROQ_API_KEY,
  NVIDIA_API_KEY: process.env.NVIDIA_API_KEY,
  OPENROUTER_API_KEY: process.env.OPENROUTER_API_KEY,
  GROQ_BASE_URL: process.env.GROQ_BASE_URL,
  NVIDIA_BASE_URL: process.env.NVIDIA_BASE_URL,
  OPENROUTER_BASE_URL: process.env.OPENROUTER_BASE_URL,
};

delete process.env.GROQ_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.OPENROUTER_API_KEY;

const envWithoutFallbacks = loadEnv();
assert.equal(envWithoutFallbacks.groqApiKey, null);
assert.equal(envWithoutFallbacks.nvidiaApiKey, null);
assert.equal(envWithoutFallbacks.openrouterApiKey, null);
assert.equal(getOptionalFallbackProviders().length, 0);
assert.deepEqual(
  buildLlmProviderChain().map((p) => p.name),
  ["Gemini"]
);
pass("a) Application config & provider chain start cleanly without fallback API keys");

// Case B: Optional Groq + NVIDIA NIM + OpenRouter keys register in priority order
process.env.GROQ_API_KEY = "test-groq-dummy";
process.env.NVIDIA_API_KEY = "test-nvidia-dummy";
process.env.OPENROUTER_API_KEY = "test-or-dummy";
const providersList = getOptionalFallbackProviders();
assert.deepEqual(
  providersList.map((p) => p.id),
  ["groq", "nvidia", "openrouter"]
);
assert.deepEqual(
  buildLlmProviderChain().map((p) => p.name),
  ["Gemini", "Groq", "NVIDIA NIM", "OpenRouter"]
);
pass("b) Optional Groq, NVIDIA NIM, and OpenRouter keys register in [Gemini, Groq, NVIDIA NIM, OpenRouter] order");

// Case C: Local OpenAI-compatible mock HTTP + SSE server to verify real fetch & stream parsing
const mockServer = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => {
    body += c;
  });
  req.on("end", () => {
    const parsed = JSON.parse(body || "{}");
    if (req.url === "/groq-ok") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "Groq fallback answer (doc.pdf, p. 1)." } }],
        })
      );
      return;
    }
    if (req.url === "/groq-503") {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Groq overloaded" } }));
      return;
    }
    if (req.url === "/openrouter-stream" && parsed.stream) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write('data: {"choices":[{"delta":{"content":"Streamed "}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"via OpenRouter"}}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    if (req.url === "/nvidia-ok") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "NVIDIA NIM fallback answer (doc.pdf, p. 2)." } }],
        })
      );
      return;
    }
    if (req.url === "/condense-groq") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: "What is the Adam beta1 value?" } }],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
});

await new Promise((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
const port = mockServer.address().port;

try {
  const sampleChunks = [{ filename: "doc.pdf", pageNumber: 1, content: "Sample context" }];

  // 1) Primary Gemini fails -> Groq succeeds via real fetch against mock server
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${port}/groq-ok`;
  delete process.env.NVIDIA_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const [, groqFallback] = buildLlmProviderChain();
  const ans1 = await generateAnswer("What is in the doc?", sampleChunks, {
    providersOverride: [
      {
        name: "Gemini",
        generate: async () => {
          throw new Error("Gemini 429 simulated");
        },
      },
      groqFallback,
    ],
  });
  assert.equal(ans1, "Groq fallback answer (doc.pdf, p. 1).");
  pass("c) Primary failure falls back to Groq OpenAI-compatible fetch endpoint cleanly");

  // 1b) Gemini + Groq fail -> NVIDIA NIM succeeds
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${port}/groq-503`;
  process.env.NVIDIA_API_KEY = "test-nv-dummy";
  process.env.NVIDIA_BASE_URL = `http://127.0.0.1:${port}/nvidia-ok`;
  const [, groqFailNv, nvidiaFallback] = buildLlmProviderChain();
  const ansNv = await generateAnswer("What is in the doc?", sampleChunks, {
    providersOverride: [
      {
        name: "Gemini",
        generate: async () => {
          throw new Error("Gemini 429 simulated");
        },
      },
      groqFailNv,
      nvidiaFallback,
    ],
  });
  assert.equal(ansNv, "NVIDIA NIM fallback answer (doc.pdf, p. 2).");
  pass("c2) Gemini + Groq failures fail over cleanly to NVIDIA NIM endpoint");

  // 2) Primary + Groq fail -> OpenRouter streams SSE tokens cleanly
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${port}/groq-503`;
  delete process.env.NVIDIA_API_KEY;
  process.env.OPENROUTER_API_KEY = "test-or-dummy";
  process.env.OPENROUTER_BASE_URL = `http://127.0.0.1:${port}/openrouter-stream`;
  const [, groqFail, openrouterFallback] = buildLlmProviderChain();
  const seenTokens = [];
  const ans2 = await streamAnswer("Stream test", sampleChunks, {
    onToken: (t) => seenTokens.push(t),
    providersOverride: [
      {
        name: "Gemini",
        stream: async () => {
          throw new Error("Gemini 503 simulated");
        },
      },
      groqFail,
      openrouterFallback,
    ],
  });
  assert.equal(seenTokens.join(""), "Streamed via OpenRouter");
  assert.equal(ans2, "Streamed via OpenRouter");
  pass("d) Gemini + Groq failures fail over cleanly to OpenRouter SSE streaming");

  // 3) Mid-stream failure AFTER first token does NOT invoke fallback
  let fallbackCalledAfterPartial = false;
  await assert.rejects(
    () =>
      streamAnswer("Partial test", sampleChunks, {
        providersOverride: [
          {
            name: "Gemini",
            stream: async (_p, opts) => {
              opts.onToken("Hello ");
              throw new Error("Socket dropped mid-stream");
            },
          },
          {
            name: "Groq",
            stream: async () => {
              fallbackCalledAfterPartial = true;
              return "Should not run";
            },
          },
        ],
      }),
    /Socket dropped mid-stream/
  );
  assert.equal(fallbackCalledAfterPartial, false);
  pass("e) Mid-stream failure after first token does not corrupt stream with fallback");

  // 4) Client abort stops immediately without invoking fallback
  const ac = new AbortController();
  let abortFallbackCalled = false;
  await assert.rejects(
    () =>
      streamAnswer("Abort test", sampleChunks, {
        abortSignal: ac.signal,
        providersOverride: [
          {
            name: "Gemini",
            stream: async () => {
              ac.abort();
              const e = new Error("Aborted");
              e.name = "AbortError";
              throw e;
            },
          },
          {
            name: "Groq",
            stream: async () => {
              abortFallbackCalled = true;
              return "Should not run";
            },
          },
        ],
      }),
    { name: "AbortError" }
  );
  assert.equal(abortFallbackCalled, false);
  pass("f) Client abort stops immediately without calling fallback providers");

  // 5) condenseQuestion falls back across providers, and falls back to original question if all fail
  process.env.GROQ_BASE_URL = `http://127.0.0.1:${port}/condense-groq`;
  delete process.env.OPENROUTER_API_KEY;
  const [, condenseGroq] = buildLlmProviderChain();
  const rewritten = await condenseQuestion(
    [
      { role: "user", content: "Which optimizer is used?" },
      { role: "assistant", content: "Adam is used." },
    ],
    "What is its beta1 value?",
    {
      providersOverride: [
        {
          name: "Gemini",
          generate: async () => {
            throw new Error("Gemini busy");
          },
        },
        condenseGroq,
      ],
    }
  );
  assert.equal(rewritten, "What is the Adam beta1 value?");

  const rawFallback = await condenseQuestion(
    [{ role: "user", content: "Hi" }],
    "Explain more?",
    {
      providersOverride: [
        {
          name: "Gemini",
          generate: async () => {
            throw new Error("Down");
          },
        },
      ],
    }
  );
  assert.equal(rawFallback, "Explain more?");
  pass("g) condenseQuestion fails over to Groq and safely returns original question when all fail");

  console.log(`\nAll ${passed} fallback verification checks passed!`);
} finally {
  mockServer.close();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}
