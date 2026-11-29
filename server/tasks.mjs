// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Task commands use the login bearer. DX-OS checks the current task unit and
// candidate group on every command, including replay.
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

const taskQuery = ({ unit, limit, cursor, overdue }) => {
  const query = new URLSearchParams({ unit, limit: String(limit) });
  if (cursor !== undefined && cursor !== null) query.set("cursor", cursor);
  if (overdue !== undefined && overdue !== null) query.set("overdue", String(overdue));
  return query;
};

/** The task contract on top of the shared user-bearer transport. */
export function createTaskCore(userCore) {
  async function request(token, path, { method = "GET", body, idempotencyKey, signal, stream = false } = {}) {
    const headers = {};
    if (body instanceof Uint8Array) headers["content-type"] = "application/octet-stream";
    else if (body !== undefined) headers["content-type"] = "application/json";
    if (stream) headers.accept = "text/event-stream";
    if (idempotencyKey) headers["idempotency-key"] = idempotencyKey;
    let response;
    try {
      response = await userCore(token, path, {
        method, headers, signal, stream,
        body: body === undefined || body instanceof Uint8Array ? body : JSON.stringify(body),
      });
    } catch {
      throw new TaskCoreError(0, "junctura_unavailable");
    }
    if (!response.ok) {
      const detail = await boundedJson(response).catch(() => null);
      const requestId = response.headers.get("x-request-id") ?? detail?.requestId;
      throw new TaskCoreError(response.status, typeof detail?.error === "string" ? detail.error : "request_failed", {
        requestId: UUID.test(requestId ?? "") ? requestId : null,
        body: detail,
      });
    }
    return response;
  }

  async function listTasks(token, options) {
    return boundedJson(await request(token, `/v1/workflows/tasks?${taskQuery(options)}`));
  }

  async function claimTask(token, taskId) {
    const result = await boundedJson(await request(token, `/v1/workflows/tasks/${encodeURIComponent(taskId)}/claim`, { method: "POST" }));
    if (result?.taskId !== taskId) throw new TaskCoreError(502, "invalid_response");
    return result;
  }

  async function completeTask(token, executionId, body, idempotencyKey) {
    const response = await request(token, `/v1/workflows/executions/${encodeURIComponent(executionId)}/complete`, {
      method: "POST",
      body,
      idempotencyKey,
    });
    const result = await boundedJson(response);
    if (response.status !== 202 || result?.taskId !== body.taskId || result?.completionStatus !== "pending"
      || result?.execution?.id !== executionId) throw new TaskCoreError(502, "invalid_response");
  }

  async function uploadFile(token, id, bytes, idempotencyKey) {
    const result = await boundedJson(await request(token, `/v2/objects/${id}`, { method: "PUT", body: bytes, idempotencyKey }));
    if (result?.id !== id) throw new TaskCoreError(502, "invalid_response");
  }

  function streamEvents(token, signal) {
    return request(token, "/v1/events", { signal, stream: true });
  }

  return Object.freeze({ listTasks, claimTask, completeTask, uploadFile, streamEvents });
}
