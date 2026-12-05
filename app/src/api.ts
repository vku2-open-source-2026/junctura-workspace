// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { auth } from "./auth";

/** Base URL of the Junctura API; empty means same origin (reverse proxy or dev proxy). */
let base = "";

/** Renews the session; set by the app once the runtime config is known. */
let refresher: (() => Promise<boolean>) | null = null;
let pending: Promise<boolean> | null = null;

export function configureApi(juncturaUrl: string, refresh?: () => Promise<boolean>): void {
  base = juncturaUrl.endsWith("/") ? juncturaUrl.slice(0, -1) : juncturaUrl;
  refresher = refresh ?? null;
}

/** One refresh at a time: concurrent calls wait for the same renewal. */
function refreshOnce(): Promise<boolean> {
  if (!refresher) return Promise.resolve(false);
  pending ??= refresher().finally(() => { pending = null; });
  return pending;
}

/** Renew a little before expiry, so pages that refresh on a timer never hit a 401. */
const RENEW_BEFORE_MS = 30_000;

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string | null = null, readonly details: Record<string, unknown> | null = null) {
    super(code ? `API ${status}: ${code}` : `API ${status}`);
  }
}

function withChosenUnit(path: string): string {
  const unit = auth.chosenUnit();
  if (!unit || !path.startsWith("/api/")) return path;
  const [pathname] = path.split("?", 1);
  if (pathname === "/api/me") return path;
  const usesPortalUnit = pathname.startsWith("/api/audit/") || pathname === "/api/directory" || pathname === "/api/unit-names";
  const selector = usesPortalUnit ? "portalUnit" : "unit";
  const params = new URLSearchParams(path.slice(pathname.length));
  if (params.has(selector)) return path;
  params.set(selector, unit.id);
  return `${pathname}?${params}`;
}

/** Adds the Bearer token of the current session to every call, renewing it when needed. */
async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const expiresAt = auth.get()?.expiresAt;
  if (expiresAt !== undefined && expiresAt - Date.now() < RENEW_BEFORE_MS) await refreshOnce();
  const send = () => {
    const token = auth.get()?.accessToken;
    return fetch(`${base}${withChosenUnit(path)}`, {
      ...init,
      headers: { ...init.headers, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
  };
  const response = await send();
  // A token refused despite the timer (clock skew, revoked session): renew once and retry.
  if (response.status === 401 && auth.get() && await refreshOnce()) return send();
  return response;
}

/** Reads a JSON error body when the server supplies one. */
async function errorBody(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const value: unknown = await response.json();
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch { /* error body is optional */ }
  return null;
}

/** Throws ApiError with the server's code; a 401 signs the session out first. */
async function checked(response: Response): Promise<Response> {
  if (!response.ok) {
    const details = await errorBody(response);
    const code = typeof details?.error === "string" ? details.error : null;
    if (response.status === 401) auth.clear("unauthorized");
    throw new ApiError(response.status, code, details);
  }
  return response;
}

/** GET a JSON resource of the Junctura API; throws ApiError when refused. */
export async function getJson<T>(path: string): Promise<T> {
  return (await checked(await request(path))).json() as Promise<T>;
}

/** GET a binary resource (e.g. an attachment) as a Blob; throws ApiError when refused. */
export async function getBlob(path: string): Promise<Blob> {
  const response = await request(path);
  await checked(response);
  return response.blob();
}

/**
 * POST a JSON body to the Junctura API; throws ApiError when refused. A 204 has no
 * body and resolves to null; `Idempotency-Key` is sent when the caller provides one
 * (repeats of the same key must not create the resource twice).
 */
export async function postJson<T>(path: string, body?: unknown, opts?: { idempotencyKey?: string }): Promise<T | null> {
  const response = await request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(opts?.idempotencyKey ? { "Idempotency-Key": opts.idempotencyKey } : {}),
    },
    body: JSON.stringify(body ?? {}),
  });
  await checked(response);
  return response.status === 204 ? null : (response.json() as Promise<T>);
}

/** PATCH a JSON body (a metadata edit); throws ApiError when refused. */
export async function patchJson<T>(path: string, body: unknown): Promise<T> {
  const response = await request(path, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await checked(response);
  return response.json() as Promise<T>;
}

/**
 * POST raw bytes with explicit headers (e.g. Content-Type and X-File-Name for an upload);
 * throws ApiError when refused and resolves to the parsed response body.
 */
export async function postBytes<T>(path: string, file: Blob, headers: Record<string, string> = {}): Promise<T> {
  const response = await request(path, { method: "POST", headers, body: file });
  await checked(response);
  return response.json() as Promise<T>;
}

/** POST a multipart form (the Tier 3 attachment shape); the browser sets the boundary. */
export async function postForm<T>(path: string, form: FormData, headers: Record<string, string> = {}): Promise<T> {
  const response = await request(path, { method: "POST", headers, body: form });
  await checked(response);
  return response.json() as Promise<T>;
}

/** Calls the data callback for every complete SSE frame; malformed JSON frames are ignored. */
function feedEvent(buffer: string, onEvent: (event: string, data: unknown) => void): string {
  let remaining = buffer;
  for (let end = remaining.indexOf("\n\n"); end >= 0; end = remaining.indexOf("\n\n")) {
    const frame = remaining.slice(0, end);
    remaining = remaining.slice(end + 2);
    let event = "message";
    const data: string[] = [];
    for (const line of frame.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      const colon = line.indexOf(":");
      if (colon < 0) continue;
      const field = line.slice(0, colon);
      const value = line.slice(colon + 1).replace(/^ /, "");
      if (field === "event") event = value;
      else if (field === "data") data.push(value);
    }
    if (data.length === 0) continue;
    try {
      onEvent(event, JSON.parse(data.join("\n")) as unknown);
    } catch { /* a malformed frame is not an event */ }
  }
  return remaining;
}

/**
 * Reads a server-sent event stream with the session token and returns when it
 * ends. The caller reconnects and refreshes its source lists after disconnect,
 * as the DX-OS live feed has no replay.
 */
export async function streamEvents(
  path: string,
  { signal, onOpen, onEvent }: { signal?: AbortSignal; onOpen?: () => void; onEvent: (event: string, data: unknown) => void },
): Promise<void> {
  const response = await request(path, { headers: { Accept: "text/event-stream" }, signal });
  await checked(response);
  if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw new ApiError(response.status, "invalid_response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    onOpen?.();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Hold a trailing CR until the next chunk, which may start with its LF.
      buffer = feedEvent((buffer + decoder.decode(value, { stream: true })).replace(/\r\n|\r(?!$)/g, "\n"), onEvent);
      if (buffer.length > 64 * 1024) throw new ApiError(response.status, "invalid_response");
    }
    feedEvent((buffer + decoder.decode()).replace(/\r\n?/g, "\n"), onEvent);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
