// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// A small in-memory request limiter for the portal API. It keeps one fixed-window
// counter per key, so memory is bounded by `maxKeys` and a burst cannot grow it.
// It protects the backend from a runaway client or a token-guessing loop; the
// portal does not rely on it for authorization.
import { createHash } from "node:crypto";

/**
 * @param {{ limit: number, windowMs?: number, maxKeys?: number, now?: () => number }} options
 * @returns {{ hit(key: string): { limited: boolean, retryAfter: number }, isLimited(key: string): boolean }}
 */
export function createRateLimiter({ limit, windowMs = 60_000, maxKeys = 10_000, now = Date.now }) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError("limit must be a positive integer");
  const windows = new Map();

  function current(key, at) {
    const found = windows.get(key);
    if (found && at - found.start < windowMs) return found;
    const fresh = { start: at, count: 0 };
    windows.set(key, fresh);
    if (windows.size > maxKeys) {
      for (const [other, value] of windows) if (at - value.start >= windowMs) windows.delete(other);
      // Still full of live windows: drop the oldest ones rather than grow.
      while (windows.size > maxKeys) windows.delete(windows.keys().next().value);
    }
    return fresh;
  }

  const retryAfterOf = (entry, at) => Math.max(1, Math.ceil((entry.start + windowMs - at) / 1000));

  return {
    /** Counts one request for `key`; `limited` is true once the window already holds `limit` requests. */
    hit(key) {
      const at = now();
      const entry = current(key, at);
      entry.count += 1;
      return { limited: entry.count > limit, retryAfter: retryAfterOf(entry, at) };
    },
    /** True when `key` has used up its window, without counting a request. */
    isLimited(key) {
      const at = now();
      const found = windows.get(key);
      return Boolean(found) && at - found.start < windowMs && found.count >= limit;
    },
  };
}

/** The caller's address: the last `X-Forwarded-For` hop when the proxy is trusted, else the socket peer. */
export function clientAddress(req, { trustProxy = false } = {}) {
  if (trustProxy) {
    const forwarded = req.headers["x-forwarded-for"];
    const last = typeof forwarded === "string" ? forwarded.split(",").pop().trim() : "";
    if (last) return last;
  }
  return req.socket?.remoteAddress ?? "unknown";
}

/** A short digest of the bearer token, so a session is limited without keeping the token itself. */
export function sessionKey(req) {
  const match = /^Bearer\s+(\S+)$/iu.exec(req.headers.authorization ?? "");
  return match ? `s:${createHash("sha256").update(match[1]).digest("hex").slice(0, 24)}` : null;
}
