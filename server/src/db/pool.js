import pg from "pg";
import { env } from "../config/env.js";

const { Pool } = pg;

const COLD_START_RETRY_DELAY_MS = 1500;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const TRANSIENT_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ETIMEDOUT",
  "EPIPE",
  "ENOTFOUND",
  "EAI_AGAIN",
  "57P01", // admin_shutdown
  "57P03", // cannot_connect_now
  "08006", // connection_failure
  "08001", // sqlclient_unable_to_establish_sqlconnection
]);

/**
 * Resolves PostgreSQL SSL configuration:
 * honors explicit DATABASE_SSL override, disables SSL for localhost/loopback,
 * and enables SSL for remote databases (such as Neon).
 */
export function resolveSslConfig(connectionString, sslOverride = env.databaseSsl) {
  if (sslOverride === true) {
    return { rejectUnauthorized: false };
  }
  if (sslOverride === false) {
    return false;
  }

  let hostname = "";
  try {
    hostname = new URL(connectionString).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    hostname = "";
  }

  if (LOCAL_HOSTS.has(hostname)) {
    return false;
  }
  return { rejectUnauthorized: false };
}

export const pool = new Pool({
  connectionString: env.databaseUrl,
  ssl: resolveSslConfig(env.databaseUrl, env.databaseSsl),
  max: 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

// Log only concise error messages so connection strings or credentials are never exposed.
pool.on("error", (err) => {
  console.error("PostgreSQL pool error:", err.message);
});

function isTransientConnectionError(err) {
  if (!err) return false;
  if (TRANSIENT_ERROR_CODES.has(err.code)) return true;
  const msg = (err.message || "").toLowerCase();
  return (
    msg.includes("connection terminated") ||
    msg.includes("timeout") ||
    msg.includes("econnreset")
  );
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Executes a SQL query with one short retry to handle Neon free-tier cold-start wakeups.
 */
export async function query(text, params = []) {
  try {
    return await pool.query(text, params);
  } catch (err) {
    if (!isTransientConnectionError(err)) {
      throw err;
    }

    await sleep(COLD_START_RETRY_DELAY_MS);
    return pool.query(text, params);
  }
}

export async function closePool() {
  await pool.end();
}
