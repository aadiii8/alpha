import { env } from "./config/env.js";
import { createApp } from "./app.js";
import { closePool } from "./db/pool.js";

const app = createApp();

const server = app.listen(env.port, () => {
  console.log(`Alpha server listening on http://localhost:${env.port}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(async () => {
    try {
      await closePool();
    } finally {
      process.exit(0);
    }
  });
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
