import express from "express";
import { query } from "./db/pool.js";
import documentsRouter from "./routes/documents.js";
import chatRouter from "./routes/chat.js";
import conversationsRouter from "./routes/conversations.js";

export function createApp() {
  const app = express();

  app.use(express.json());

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

  app.use("/api", documentsRouter);
  app.use("/api", chatRouter);
  app.use("/api", conversationsRouter);

  // Centralized error handler that never leaks secrets, connection strings, or stack traces.
  app.use((err, req, res, next) => {
    console.error("Unhandled server error:", err.message);
    const status = Number.isInteger(err.status) ? err.status : 500;
    const isClientOrSafeError = (status >= 400 && status < 500) || err.expose === true;
    const message = isClientOrSafeError ? err.message : "Internal server error";
    res.status(status).json({ error: message });
  });

  return app;
}
