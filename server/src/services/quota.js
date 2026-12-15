import { env } from "../config/env.js";

function currentUtcDate() {
  return new Date().toISOString().slice(0, 10);
}

const usage = {
  date: currentUtcDate(),
  chatRequests: 0,
  embedRequests: 0,
};

function resetIfNewDay() {
  const today = currentUtcDate();
  if (usage.date !== today) {
    usage.date = today;
    usage.chatRequests = 0;
    usage.embedRequests = 0;
  }
}

function createQuotaError(message) {
  const err = new Error(message);
  err.status = 429;
  err.expose = true;
  return err;
}

/**
 * Enforces the configurable daily chat request cap to protect Gemini free-tier quota.
 */
export function consumeDailyChatQuota() {
  resetIfNewDay();
  if (usage.chatRequests >= env.dailyChatLimit) {
    throw createQuotaError(
      `Daily chat limit reached (${env.dailyChatLimit} requests/day). Please try again tomorrow.`
    );
  }
  usage.chatRequests += 1;
}

/**
 * Checks upfront whether an embedding operation fits within the remaining daily budget.
 */
export function ensureEmbedBudgetAvailable(neededCount) {
  resetIfNewDay();
  if (usage.embedRequests + neededCount > env.dailyEmbedBudget) {
    throw createQuotaError(
      `Daily embedding budget reached (${env.dailyEmbedBudget} requests/day). Please try again tomorrow.`
    );
  }
}

/**
 * Consumes embedding request units against the daily cap before calling Gemini.
 */
export function consumeEmbedBudget(count) {
  ensureEmbedBudgetAvailable(count);
  usage.embedRequests += count;
}

export function getDailyQuotaStatus() {
  resetIfNewDay();
  return { ...usage };
}
