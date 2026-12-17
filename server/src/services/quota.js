import { env } from "../config/env.js";
import { query } from "../db/pool.js";

function currentUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

const memoryUsage = {
  date: currentUtcDate(),
  chatRequests: 0,
  embedRequests: 0,
};

let schemaReadyPromise = null;

function isInMemoryMode() {
  return process.env.QUOTA_IN_MEMORY_ONLY?.trim().toLowerCase() === "true";
}

function resetMemoryIfNewDay() {
  const today = currentUtcDate();
  if (memoryUsage.date !== today) {
    memoryUsage.date = today;
    memoryUsage.chatRequests = 0;
    memoryUsage.embedRequests = 0;
  }
}

async function ensureQuotaTable() {
  if (!schemaReadyPromise) {
    schemaReadyPromise = query(`
      CREATE TABLE IF NOT EXISTS daily_quota (
        usage_date TEXT PRIMARY KEY,
        chat_requests INTEGER NOT NULL DEFAULT 0,
        embed_requests INTEGER NOT NULL DEFAULT 0
      );
    `).catch((err) => {
      // Allow retry if initial cold-start check failed.
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
}

function createQuotaError(message) {
  const err = new Error(message);
  err.status = 429;
  err.expose = true;
  return err;
}

/**
 * Enforces the configurable daily chat request cap to protect Gemini free-tier quota.
 * Persists counters in PostgreSQL so server restarts/sleeps do not reset daily limits.
 */
export async function consumeDailyChatQuota() {
  if (isInMemoryMode()) {
    resetMemoryIfNewDay();
    if (memoryUsage.chatRequests >= env.dailyChatLimit) {
      throw createQuotaError(
        `Daily chat limit reached (${env.dailyChatLimit} requests/day). Please try again tomorrow.`
      );
    }
    memoryUsage.chatRequests += 1;
    return;
  }

  await ensureQuotaTable();
  const today = currentUtcDate();
  const { rows } = await query(
    `INSERT INTO daily_quota (usage_date, chat_requests, embed_requests)
     VALUES ($1, 1, 0)
     ON CONFLICT (usage_date) DO UPDATE
       SET chat_requests = daily_quota.chat_requests + 1
       WHERE daily_quota.chat_requests < $2
     RETURNING chat_requests`,
    [today, env.dailyChatLimit]
  );

  if (rows.length === 0) {
    throw createQuotaError(
      `Daily chat limit reached (${env.dailyChatLimit} requests/day). Please try again tomorrow.`
    );
  }
}

/**
 * Checks upfront whether an embedding operation fits within the remaining daily budget.
 */
export async function ensureEmbedBudgetAvailable(neededCount) {
  if (neededCount <= 0) return;

  if (isInMemoryMode()) {
    resetMemoryIfNewDay();
    if (memoryUsage.embedRequests + neededCount > env.dailyEmbedBudget) {
      throw createQuotaError(
        `Daily embedding budget reached (${env.dailyEmbedBudget} requests/day). Please try again tomorrow.`
      );
    }
    return;
  }

  await ensureQuotaTable();
  const today = currentUtcDate();
  const { rows } = await query(
    `SELECT embed_requests FROM daily_quota WHERE usage_date = $1`,
    [today]
  );
  const used = rows[0]?.embed_requests ?? 0;
  if (used + neededCount > env.dailyEmbedBudget) {
    throw createQuotaError(
      `Daily embedding budget reached (${env.dailyEmbedBudget} requests/day). Please try again tomorrow.`
    );
  }
}

/**
 * Atomically consumes embedding request units against the daily cap before calling Gemini.
 */
export async function consumeEmbedBudget(count) {
  if (count <= 0) return;

  if (count > env.dailyEmbedBudget) {
    throw createQuotaError(
      `Daily embedding budget reached (${env.dailyEmbedBudget} requests/day). Please try again tomorrow.`
    );
  }

  if (isInMemoryMode()) {
    await ensureEmbedBudgetAvailable(count);
    memoryUsage.embedRequests += count;
    return;
  }

  await ensureQuotaTable();
  const today = currentUtcDate();
  const { rows } = await query(
    `INSERT INTO daily_quota (usage_date, chat_requests, embed_requests)
     VALUES ($1, 0, $2)
     ON CONFLICT (usage_date) DO UPDATE
       SET embed_requests = daily_quota.embed_requests + $2
       WHERE daily_quota.embed_requests + $2 <= $3
     RETURNING embed_requests`,
    [today, count, env.dailyEmbedBudget]
  );

  if (rows.length === 0) {
    throw createQuotaError(
      `Daily embedding budget reached (${env.dailyEmbedBudget} requests/day). Please try again tomorrow.`
    );
  }
}

export async function getDailyQuotaStatus() {
  const today = currentUtcDate();
  if (isInMemoryMode()) {
    resetMemoryIfNewDay();
    return { ...memoryUsage };
  }

  await ensureQuotaTable();
  const { rows } = await query(
    `SELECT chat_requests, embed_requests FROM daily_quota WHERE usage_date = $1`,
    [today]
  );
  return {
    date: today,
    chatRequests: rows[0]?.chat_requests ?? 0,
    embedRequests: rows[0]?.embed_requests ?? 0,
  };
}
