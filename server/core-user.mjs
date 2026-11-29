// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The delegated-user transport to DX-OS. The published SDK release used by the
// backend (0.1.0) authenticates every call as the registered application; it
// has no `userToken` option. Aggregate and audit reads must run with the
// caller's own bearer so DX-OS keeps enforcing the caller's tenant, unit and
// audit authority, exactly as the existing identity and execution reads do
// (server/main.mjs). This module is the single narrow place that builds those
// calls: only versioned public Gateway paths, never an absolute URL or a path
// with a query fragment injected by a browser. No token is stored or logged.
const VERSIONED_PATH = /^\/v[12]\//;
const UNSAFE_PATH = /[\\#\r\n]/;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Creates `request(token, path, init)`, returning the raw `Response` of the
 * Gateway. `init` may set the method, and a JSON or binary body; it is never
 * used to override the caller's Authorization header. Streaming callers own
 * the connection deadline and cancellation through their signal.
 */
export function createUserCore({ baseUrl, fetcher = fetch, timeoutMs = 10_000 } = {}) {
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new TypeError("a Gateway base URL is required");
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && LOOPBACK.has(base.hostname))) {
    throw new TypeError("the Gateway must use HTTPS, or HTTP on a loopback host in development");
  }
  if (base.username || base.password || base.search || base.hash || base.pathname !== "/") {
    throw new TypeError("the Gateway base URL must be a bare origin");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new TypeError("the Gateway timeout must be an integer between 1 and 60000 milliseconds");
  }

  return async function request(token, path, { method = "GET", body, headers = {}, signal, stream = false } = {}) {
    if (typeof token !== "string" || token.length === 0) throw new TypeError("a user bearer is required");
    if (typeof path !== "string" || !VERSIONED_PATH.test(path) || UNSAFE_PATH.test(path)) {
      throw new TypeError("use a versioned public Gateway path");
    }
    const url = new URL(path, base);
    if (url.origin !== base.origin || !VERSIONED_PATH.test(url.pathname)) {
      throw new TypeError("the Gateway path escapes the public API");
    }
    return fetcher(url, {
      method,
      headers: {
        accept: "application/json",
        ...headers,
        authorization: `Bearer ${token}`,
      },
      ...(body === undefined ? {} : { body }),
      redirect: "error",
      signal: stream ? signal : signal
        ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
        : AbortSignal.timeout(timeoutMs),
    });
  };
}
