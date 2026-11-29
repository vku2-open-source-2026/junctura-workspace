// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Task inbox of the Tier 3 Workspace API: the pending workflow tasks of the
// caller's verified groups and units, and completing or claiming one of them.
//
// The pinned workflow-task operations authenticate with the caller's own login
// bearer (Keycloak login with the task's verified unit and candidate group);
// DX-OS restricts the delegated token-exchange bearer to workflow starts, so
// the Workspace never exchanges the token for these calls. The npm SDK release
// in server/package.json has no user-bearer option yet, so this module talks to
// the same public Gateway surface with the user's bearer directly for them.
// The workspace-app records and objects that those tasks reference (the
// `ws_cases` mirror join and the case-bound file uploads) are /v2 resources
// owned by the Workspace application itself, so they go through `recordClient`,
// the app-identity client of the SDK, exactly like the rest of the portal
// storage. It never stores anything: no task, case or claim is cached here.
import { createHmac, timingSafeEqual } from "node:crypto";

const MAX_BODY_BYTES = 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// A signed routing reference lets DX-OS reauthorize and replay even after the
// task has left its inbox. The reference grants no access by itself.
export function createTaskReferences(secret) {
  const mac = (kind, payload, subject, taskId) => createHmac("sha256", secret)
    .update(JSON.stringify([kind, subject, taskId, payload])).digest();
  const sign = (kind, payload, subject, taskId) => `${payload}.${mac(kind, payload, subject, taskId).toString("base64url")}`;
  const verify = (kind, reference, subject, taskId) => {
    if (typeof reference !== "string" || !/^[A-Za-z0-9_-]{1,1024}\.[A-Za-z0-9_-]{43}$/.test(reference)) return null;
    const [payload, signature] = reference.split(".");
    return timingSafeEqual(Buffer.from(signature, "base64url"), mac(kind, payload, subject, taskId)) ? payload : null;
  };
  return {
    issue(task, subject) {
      const { taskId, executionId, caseId, definitionKey, stepKey, unit } = task;
      const payload = Buffer.from(JSON.stringify({ executionId, caseId, definitionKey, stepKey, unit })).toString("base64url");
      return sign("workspace-task-v1", payload, subject, taskId);
    },
    read(reference, subject, taskId) {
      const payload = verify("workspace-task-v1", reference, subject, taskId);
      return payload ? JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) : null;
    },
    fileId(key, subject, taskId) {
      const bytes = mac("workspace-task-file-id-v1", key, subject, taskId);
      bytes[6] = (bytes[6] & 0x0f) | 0x40;
      bytes[8] = (bytes[8] & 0x3f) | 0x80;
      return bytes.subarray(0, 16).toString("hex").replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
    },
    issueFile: (id, subject, taskId) => sign("workspace-task-file-v1", id, subject, taskId),
    readFile: (reference, subject, taskId) => verify("workspace-task-file-v1", reference, subject, taskId),
  };
}

export class TaskCoreError extends Error {
  constructor(status, code, { requestId = null, body = null } = {}) {
    super(`Junctura task request failed (${status}, ${code})`);
    this.name = "TaskCoreError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.body = body;
  }
}

/** A bounded JSON body of one upstream answer; malformed bodies are upstream failures. */
async function boundedJson(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new TaskCoreError(502, "invalid_response");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new TaskCoreError(502, "invalid_response");
  }
}

const taskQuery = ({ limit, cursor, overdue }) => {
  const query = new URLSearchParams({ limit: String(limit) });
  if (cursor !== undefined && cursor !== null) query.set("cursor", cursor);
  if (overdue !== undefined && overdue !== null) query.set("overdue", String(overdue));
  return query;
};

/**
 * The task surface of DX-OS. `baseUrl` is the Gateway origin; the caller's
 * token is passed per call and never retained. `recordClient` is the
 * app-identity client (the `@junctura/server-client` client) whose `request`
 * method reaches the same Gateway with the Workspace application credentials;
 * the `ws_cases` mirror join and the case-bound file uploads go through it,
 * because /v2 records and objects are app-owned resources. Errors carry the
 * upstream status and error code, plus the parsed conflict body (for
 * `task_claimed`/`task_already_completed`) where DX-OS sends one.
 */
export function createTaskCore({ baseUrl, fetch: fetchFn = globalThis.fetch, timeoutMs = 15_000, recordClient = null }) {
  const base = new URL(baseUrl);
  if (base.username || base.password || base.search || base.hash || base.pathname !== "/" ||
    (base.protocol !== "https:" && !(base.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(base.hostname)))) {
    throw new TypeError("Use an HTTPS Gateway origin, or HTTP loopback for local development");
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new TypeError("timeoutMs must be between 1 and 60000");
  }

  async function request(path, { method = "GET", token, body, idempotencyKey, signal, stream = false } = {}) {
    if (typeof path !== "string" || !/^\/v[12]\//.test(path) || /[\\#\r\n]/.test(path)) {
      throw new TypeError("Use a versioned public Gateway path");
    }
    const url = new URL(path, base);
    if (url.origin !== base.origin || !/^\/v[12]\//.test(url.pathname)) throw new TypeError("Gateway path escapes the public API");
    const headers = new Headers({ authorization: `Bearer ${token}` });
    if (body !== undefined && !(body instanceof FormData)) headers.set("content-type", "application/json");
    if (stream) headers.set("accept", "text/event-stream");
    if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
    const requestSignal = stream
      ? signal
      : signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
    let response;
    try {
      response = await fetchFn(url, {
        method,
        headers,
        body: body instanceof FormData || body === undefined ? body : JSON.stringify(body),
        redirect: "error",
        signal: requestSignal,
      });
    } catch {
      throw new TaskCoreError(0, "junctura_unavailable");
    }
    if (!response.ok) {
      let detail = null;
      try {
        detail = await boundedJson(response);
      } catch { /* Never echo an untrusted error body. */ }
      const requestId = response.headers.get("x-request-id");
      throw new TaskCoreError(response.status, typeof detail?.error === "string" ? detail.error : "request_failed", {
        requestId: UUID.test(requestId ?? "") ? requestId : null,
        body: detail,
      });
    }
    return response;
  }

  /** One app-identity call through the SDK client, normalized to `TaskCoreError`. */
  async function recordRequest(path, { method = "GET", body, idempotencyKey } = {}) {
    if (!recordClient || typeof recordClient.request !== "function") {
      throw new TaskCoreError(503, "junctura_unavailable");
    }
    let response;
    try {
      response = await recordClient.request(path, {
        method,
        ...(body === undefined ? {} : { body }),
        ...(idempotencyKey ? { idempotencyKey } : {}),
      });
    } catch (error) {
      const status = Number.isInteger(error?.status) && error.status > 0 ? error.status : 0;
      const code = typeof error?.code === "string" && /^[a-z][a-z0-9_]{0,79}$/.test(error.code) ? error.code : "request_failed";
      throw new TaskCoreError(status, code, { requestId: error?.requestId ?? null });
    }
    if (!response?.ok) {
      let detail = null;
      try {
        detail = await boundedJson(response);
      } catch { /* Never echo an untrusted error body. */ }
      const requestId = response.headers.get("x-request-id");
      throw new TaskCoreError(response.status, typeof detail?.error === "string" ? detail.error : "request_failed", {
        requestId: UUID.test(requestId ?? "") ? requestId : null,
        body: detail,
      });
    }
    return response;
  }

  async function listTasks(token, { limit = 50, cursor, overdue } = {}) {
    return boundedJson(await request(`/v1/workflows/tasks?${taskQuery({ limit, cursor, overdue })}`, { token }));
  }

  /** The ws_cases mirror record of one execution, read with the app identity; null without a case. */
  async function getCaseId(executionId) {
    const query = new URLSearchParams({ limit: "1", "where[executionId]": `eq:${JSON.stringify(executionId)}` });
    let result;
    try {
      result = await boundedJson(await recordRequest(`/v2/data/ws_cases?${query}`));
    } catch (error) {
      if (error?.status === 404) return null;
      throw error;
    }
    if (!Array.isArray(result?.items) || result.items.length > 1) throw new TaskCoreError(502, "invalid_response");
    if (!result.items.length) return null;
    const [item] = result.items;
    if (item?.data?.executionId !== executionId || !UUID.test(item?.id ?? "")) throw new TaskCoreError(502, "invalid_response");
    return item.id;
  }

  async function checkCase({ caseId, executionId }) {
    const result = await boundedJson(await recordRequest(`/v2/data/ws_cases/${caseId}`));
    if (result?.id !== caseId || result?.data?.executionId !== executionId) throw new TaskCoreError(502, "invalid_response");
  }

  async function claimTask(token, taskId) {
    const result = await boundedJson(await request(`/v1/workflows/tasks/${encodeURIComponent(taskId)}/claim`, { method: "POST", token }));
    if (result?.taskId !== taskId) throw new TaskCoreError(502, "invalid_response");
    return result;
  }

  async function completeTask(token, executionId, body, idempotencyKey) {
    const response = await request(`/v1/workflows/executions/${encodeURIComponent(executionId)}/complete`, {
      method: "POST",
      token,
      body,
      idempotencyKey,
    });
    const result = await boundedJson(response);
    if (response.status !== 202 || result?.taskId !== body.taskId || result?.completionStatus !== "pending"
      || result?.execution?.id !== executionId) throw new TaskCoreError(502, "invalid_response");
  }

  async function uploadFile(id, caseId, { bytes, name }, idempotencyKey) {
    const body = new FormData();
    body.set("file", new Blob([bytes], { type: "application/octet-stream" }), name);
    body.set("recordRef", new Blob([JSON.stringify({ collection: "ws_cases", id: caseId })], { type: "application/json" }));
    const result = await boundedJson(await recordRequest(`/v2/objects/${id}`, { method: "PUT", body, idempotencyKey }));
    if (result?.id !== id || result?.recordRef?.id !== caseId || result?.recordRef?.collection !== "ws_cases") {
      throw new TaskCoreError(502, "invalid_response");
    }
  }

  function streamEvents(token, signal) {
    return request("/v1/events", { token, signal, stream: true });
  }

  return Object.freeze({ listTasks, getCaseId, checkCase, claimTask, completeTask, uploadFile, streamEvents });
}
