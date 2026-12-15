import crypto from "node:crypto";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

function sha256(value) {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

/**
 * Security headers with a Content Security Policy compatible with the built React/Vite bundle.
 */
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:"],
      fontSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"],
      // Keep local HTTP testing (localhost) working when running NODE_ENV=production.
      upgradeInsecureRequests: null,
    },
  },
});

/**
 * Constant-time ACCESS_KEY guard for all /api routes when ACCESS_KEY is configured.
 * Leaves ACCESS_KEY unset in local dev to disable the check.
 */
export function requireAccessKey(req, res, next) {
  if (!env.accessKey) {
    return next();
  }

  const provided = req.get("x-access-key");
  if (typeof provided !== "string" || provided.length === 0) {
    return res.status(401).json({ error: "Access key required." });
  }

  // Hash both keys to fixed 32-byte digests so timingSafeEqual never leaks key length.
  const isValid = crypto.timingSafeEqual(sha256(provided), sha256(env.accessKey));
  if (!isValid) {
    return res.status(401).json({ error: "Invalid access key." });
  }

  return next();
}

function createIpLimiter({ windowMs, max, message }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: (req, res) => {
      res.status(429).json({ error: message });
    },
  });
}

export const generalApiLimiter = createIpLimiter({
  windowMs: 15 * 60 * 1000,
  max: env.rateLimitGeneralMax,
  message: "Too many API requests from this IP. Please slow down and try again shortly.",
});

export const chatRateLimiter = createIpLimiter({
  windowMs: 60 * 1000,
  max: env.rateLimitChatMax,
  message: "Too many chat requests per minute. Please wait a moment and try again.",
});

export const uploadRateLimiter = createIpLimiter({
  windowMs: 60 * 60 * 1000,
  max: env.rateLimitUploadMax,
  message: "Hourly upload limit reached. Please try again later.",
});
