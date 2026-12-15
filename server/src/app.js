import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { env } from "./config/env.js";
import { query } from "./db/pool.js";
import {
  generalApiLimiter,
  requireAccessKey,
  securityHeaders,
} from "./middleware/security.js";
import documentsRouter from "./routes/documents.js";
import chatRouter from "./routes/chat.js";
import conversationsRouter from "./routes/conversations.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CLIENT_DIST_DIR = path.resolve(__dirname, "..", "..", "client", "dist");

export function createApp() {
  const app = express();

  // Respect X-Forwarded-* headers behind Render's reverse proxy so IP rate limiting works accurately.
  app.set("trust proxy", 1);
  app.use(securityHeaders);
  app.use(express.json({ limit: "32kb" }));

  // Keep health probes open (without ACCESS_KEY) for Render and uptime monitors.
  app.get("/health", (req, res) => {
    res.json({ status: "ok" });
  });

  app.get("/health/db", async (req, res) => {
    try {
      await query("SELECT 1");
      const extResult = await query(
        "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') AS has_vector"
      );
      const pgvector = Boolean(extResult.rows[0]?.has_vector);

      res.json({
        status: pgvector ? "ok" : "degraded",
        db: "connected",
        pgvector,
      });
    } catch (err) {
      console.error("Database health check failed:", err.message);
      res.status(503).json({
        status: "error",
        db: "disconnected",
        pgvector: false,
      });
    }
  });

  app.use("/api", requireAccessKey, generalApiLimiter);
  app.use("/api", documentsRouter);
  app.use("/api", chatRouter);
  app.use("/api", conversationsRouter);
  app.use("/api", (req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  // Single-service production mode: serve built Vite assets and SPA fallback for client routes.
  if (env.isProduction) {
    app.use(express.static(CLIENT_DIST_DIR));
    app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
      res.sendFile(path.join(CLIENT_DIST_DIR, "index.html"));
    });
  }

  // Centralized error handler that never leaks secrets, connection strings, or stack traces.
  app.use((err, req, res, next) => {
    console.error("Unhandled server error:", err.message);
    if (err.type === "entity.too.large") {
      return res.status(413).json({ error: "Request body exceeds the maximum size limit." });
    }
    const status = Number.isInteger(err.status) ? err.status : 500;
    const isClientOrSafeError = (status >= 400 && status < 500) || err.expose === true;
    const message = isClientOrSafeError ? err.message : "Internal server error";
    res.status(status).json({ error: message });
  });

  return app;
}
