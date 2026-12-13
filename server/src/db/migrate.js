import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { closePool, query } from "./pool.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function migrate() {
  const schemaPath = path.join(__dirname, "schema.sql");
  const sql = await fs.readFile(schemaPath, "utf8");
  await query(sql);
  console.log("Database migration completed successfully.");
}

migrate()
  .catch((err) => {
    console.error("Database migration failed:", err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closePool();
  });
