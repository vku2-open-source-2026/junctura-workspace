// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Request handler of the portal backend, the JSON API of `/api` behind Junctura
// sign-in. Every dependency is injected, so the router is testable without any
// network: `verifyToken` (JWKS), `junctura` (the SDK client of the backend
// application), `fetchExecution` (profile existence on Layer 1 with the caller's
// token), `staffFor` (the caller's verified Directory identity, resolved with
// the caller's own token; an optional `?unit=` selects among verified units),
// `packProjection` (the public presentation of the installed pack),
// `taskCore` (the user-bearer workflow-task surface of DX-OS, whose workspace
// record and object calls go through the app identity) and `now`.
// Errors are `{ error: code }`.
// Nothing is ever logged here: no tokens, no note or file content.
import { once } from "node:events";
import { StringDecoder } from "node:string_decoder";
import { AuthError } from "./jwt.mjs";
import { COLLECTIONS, createFile, createNote, createNotice, filesForExecution, latestNotices, notesForExecution, readFile } from "./store.mjs";
import { TaskCoreError } from "./tasks.mjs";

export class ApiError extends Error {
  constructor(status, code, details = undefined) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const EXECUTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TASK_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const DEFINITION_KEY = /^[a-z][a-z0-9_]{2,63}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;
const IDEMPOTENCY_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_JSON = 64 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
const FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const NOTICE_TITLE = { min: 1, max: 120 };
const NOTICE_BODY = { min: 1, max: 2000 };
const NOTE_TEXT = { min: 1, max: 1000 };
const TASK_RECORD_COLLECTIONS = new Set(["ws_cases", "ws_case_notes", "ws_case_files", "ws_notices"]);
const TASK_IDENTITY_FIELDS = ["id", "author", "openedBy", "createdAt", "updatedAt", "createdBy", "updatedBy", "owner", "ownerAppId", "tenantId"];
const TASK_CONFLICTS = new Set(["task_claimed", "task_already_completed", "task_conflict"]);
const TASK_EVENTS = new Set(["workflow.task.created", "workflow.task.due_soon", "workflow.task.overdue"]);

const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validDateTime = value => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));

const taskLimit = value => {
  if (value === null) return 50;
  if (!/^\d{1,3}$/.test(value)) throw new ApiError(400, "invalid_input");
  const limit = Number(value);
  if (limit < 1 || limit > 100) throw new ApiError(400, "invalid_input");
  return limit;
};

const taskCursor = value => {
  if (value === null) return undefined;
  if (!CURSOR.test(value)) throw new ApiError(400, "invalid_input");
  return value;
};

const taskOverdue = value => {
  if (value === null) return undefined;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new ApiError(400, "invalid_input");
};

/** One upstream task, joined with its case and shaped as the Workspace contract. */
function taskOf(task) {
  if (!isRecord(task) || typeof task.taskId !== "string" || !TASK_ID.test(task.taskId)
    || typeof task.executionId !== "string" || !TASK_ID.test(task.executionId)
    || typeof task.definitionKey !== "string" || !DEFINITION_KEY.test(task.definitionKey)
    || typeof task.stepKey !== "string" || !TASK_ID.test(task.stepKey)
    || !within(task.name, { min: 1, max: 120 })
    || typeof task.unit !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(task.unit)
    || !Array.isArray(task.candidateGroups) || task.candidateGroups.length === 0
    || !task.candidateGroups.every(group => typeof group === "string" && /^[a-z][a-z0-9-]{1,63}$/.test(group))
    || !(task.dueAt === null || validDateTime(task.dueAt))
    || typeof task.overdue !== "boolean"
    || (task.claimedBy === null ? task.claimedUntil !== null
      : !within(task.claimedBy, { min: 1, max: 120 }) || !validDateTime(task.claimedUntil))) {
    throw new ApiError(503, "junctura_unavailable");
  }
  return {
    taskId: task.taskId,
    executionId: task.executionId,
    definitionKey: task.definitionKey,
    stepKey: task.stepKey,
    name: task.name,
    unit: task.unit,
    candidateGroups: [...task.candidateGroups],
    dueAt: task.dueAt,
    overdue: task.overdue,
    claimedBy: task.claimedBy ?? null,
    claimedUntil: task.claimedUntil ?? null,
  };
}

/** A conflict or refusal from the workflow-task surface, mapped to the Workspace envelope. */
function taskErrorOf(error) {
  if (!(error instanceof TaskCoreError)) return null;
  const details = {};
  if (error.requestId) details.requestId = error.requestId;
  if (error.status === 400) return new ApiError(400, "invalid_input", details);
  if (error.status === 401) return new ApiError(401, "unauthorized");
  if (error.status === 403) {
    return new ApiError(403, error.code === "task_group_required" ? "task_group_required" : "forbidden", details);
  }
  if (error.status === 404) return new ApiError(404, "not_found");
  if (error.status === 409) {
    if (!TASK_CONFLICTS.has(error.code)) return new ApiError(503, "junctura_unavailable");
    if (error.code === "task_claimed") {
      if (!within(error.body?.claimedBy, { min: 1, max: 120 }) || !validDateTime(error.body?.claimedUntil)) {
        return new ApiError(503, "junctura_unavailable");
      }
      details.claimedBy = error.body.claimedBy;
      details.claimedUntil = error.body.claimedUntil;
    }
    return new ApiError(409, error.code, details);
  }
  if (error.status === 413) return new ApiError(413, "too_large");
  if (error.status === 422 && error.code === "idempotency_key_reused") {
    return new ApiError(422, "idempotency_key_reused", details);
  }
  return new ApiError(503, "junctura_unavailable");
}

const lengthOf = value => [...String(value)].length;
const authorOf = staff => ({ displayName: staff.displayName, facility: staff.facility });

const within = (value, { min, max }) => typeof value === "string" && lengthOf(value) >= min && lengthOf(value) <= max;

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...headers,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
};

/** A JSON body of a write: `application/json` only, at most 64 KiB, one object. */
async function readJson(req) {
  if (!/^application\/json\b/i.test(String(req.headers["content-type"] ?? ""))) throw new ApiError(415, "unsupported_type");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_JSON) throw new ApiError(413, "too_large");
    chunks.push(chunk);
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new ApiError(400, "invalid_input");
  return parsed;
}

/** Raw attachment bytes: an allowed media type, a decodable `X-File-Name` of at most 120 characters, at most 5 MiB. */
async function readFileBody(req) {
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (!FILE_TYPES.has(type)) throw new ApiError(415, "unsupported_type");
  let name;
  try {
    name = decodeURIComponent(String(req.headers["x-file-name"] ?? ""));
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  if (!name || lengthOf(name) > 120 || /[\r\n\0]/.test(name)) throw new ApiError(400, "invalid_input");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_FILE) throw new ApiError(413, "too_large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks);
  if (bytes.length === 0) throw new ApiError(400, "invalid_input");
  return { name, type, bytes };
}

/** The route returns a response, or throws. `token` is the caller's access token. */
export function createApp({ verifyToken, junctura, fetchExecution, staffFor, redeemToken, packProjection, taskCore, taskReferences, now = () => new Date() }) {
  async function authenticate(req, url) {
    const match = /^Bearer (\S+)$/.exec(String(req.headers.authorization ?? ""));
    if (!match) throw new ApiError(401, "unauthorized");
    const claims = await verifyToken(match[1]);
    const outcome = await staffFor(match[1], claims, url.searchParams.get("unit"));
    if (!outcome.ok) throw new ApiError(outcome.status, outcome.code);
    return { staff: outcome.staff, token: match[1], subject: claims?.sub };
  }

  /** The record must exist on Layer 1, checked with the caller's own token. */
  async function needExecution(executionId, token) {
    const outcome = await fetchExecution(executionId, token);
    if (outcome?.status === 404) throw new ApiError(404, "not_found");
    if (!outcome?.ok) throw new ApiError(503, "junctura_unavailable");
  }

  function core() {
    if (!taskCore) throw new ApiError(503, "junctura_unavailable");
    return taskCore;
  }

  async function taskPage(token, subject, options) {
    if (!taskReferences || !subject) throw new ApiError(503, "junctura_unavailable");
    let upstream;
    try {
      upstream = await core().listTasks(token, options);
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    if (!Array.isArray(upstream?.items) || upstream.items.length > options.limit
      || (upstream.nextCursor !== null && (typeof upstream.nextCursor !== "string" || !CURSOR.test(upstream.nextCursor)
        || upstream.nextCursor === options.cursor))) {
      throw new ApiError(503, "junctura_unavailable");
    }

    const tasks = upstream.items.map(taskOf);
    const ids = [...new Set(tasks.map(task => task.executionId))];
    const caseIds = new Map();
    try {
      for (let i = 0; i < ids.length; i += 10) {
        const batch = await Promise.all(ids.slice(i, i + 10).map(async id => [id, await core().getCaseId(id)]));
        for (const [id, caseId] of batch) caseIds.set(id, caseId);
      }
    } catch {
      throw new ApiError(503, "junctura_unavailable");
    }
    const items = tasks.flatMap(task => {
      const caseId = caseIds.get(task.executionId);
      if (!caseId) return [];
      return [{ ...task, caseId, taskRef: taskReferences.issue({ ...task, caseId }, subject) }];
    });
    return { items, nextCursor: upstream.nextCursor };
  }

  function taskStep(task) {
    if (!packProjection) throw new ApiError(503, "junctura_unavailable");
    const workflow = packProjection.workflows.find(candidate => candidate.id === task.definitionKey);
    const step = workflow?.steps.find(candidate => candidate.id === task.stepKey);
    if (!step) throw new ApiError(400, "invalid_input");
    return step;
  }

  function validateTaskForm(step, input, subject, taskId) {
    const decision = step.decisions.find(candidate => candidate.id === input.decision);
    if (!decision || (decision.requiresReason && !input.reason?.trim())) throw new ApiError(400, "invalid_input");

    const fields = new Map((step.form?.fields ?? []).map(field => [field.id, field]));
    const form = new Map();
    for (const [id, value] of Object.entries(input.form ?? {})) {
      const field = fields.get(id);
      if (field?.type === "file") {
        const objectId = taskReferences.readFile(value, subject, taskId);
        if (!objectId) throw new ApiError(400, "invalid_input");
        form.set(id, objectId);
        continue;
      }
      const valid = field?.type === "number" ? Number.isFinite(value)
        : typeof value === "string" && (
          field?.type === "text" || field?.type === "text-multiline"
          || (field?.type === "select" && field.options.includes(value))
          || (field?.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(value)
            && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value)
        );
      if (!valid) throw new ApiError(400, "invalid_input");
      form.set(id, value);
    }
    for (const field of fields.values()) {
      const value = form.get(field.id);
      if (field.required && (value === undefined || (typeof value === "string" && !value.trim()))) {
        throw new ApiError(400, "invalid_input");
      }
    }
    return Object.fromEntries(form);
  }

  function recordsOf(input, task, staff) {
    if (input.records === undefined) return undefined;
    if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > 10) throw new ApiError(400, "invalid_input");
    for (const record of input.records) {
      if (!isRecord(record) || !TASK_RECORD_COLLECTIONS.has(record.collection) || !isRecord(record.data)
        || Object.keys(record).some(key => key !== "collection" && key !== "data")) throw new ApiError(400, "invalid_input");
      const { collection, data } = record;
      if (TASK_IDENTITY_FIELDS.some(field => Object.hasOwn(data, field))) throw new ApiError(400, "invalid_input");
      if (collection === "ws_notices" && !staff.canPublish) throw new ApiError(403, "forbidden");
      if (collection !== "ws_notices" && !Object.hasOwn(data, "caseId") && !Object.hasOwn(data, "executionId")) {
        throw new ApiError(400, "invalid_input");
      }
      if ((Object.hasOwn(data, "caseId") && data.caseId !== task.caseId)
        || (Object.hasOwn(data, "executionId") && data.executionId !== task.executionId)
        || (Object.hasOwn(data, "unit") && data.unit !== task.unit)
        || Object.hasOwn(data, "senderUnit") || Object.hasOwn(data, "receiverUnit")) throw new ApiError(400, "invalid_input");
    }
    return input.records;
  }

  function readTaskReference(reference, subject, taskId) {
    if (!taskReferences || !subject) throw new ApiError(503, "junctura_unavailable");
    const task = taskReferences.read(reference, subject, taskId);
    if (!task) throw new ApiError(400, "invalid_input");
    return task;
  }

  async function checkTaskCase(task) {
    try {
      await core().checkCase(task);
    } catch (error) {
      if (error?.status === 404) throw new ApiError(404, "not_found");
      throw new ApiError(503, "junctura_unavailable");
    }
  }

  async function completeTask(req, { token, subject, staff }, taskId) {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) throw new ApiError(400, "invalid_input");
    const input = await readJson(req);
    if (Object.keys(input).some(field => !["taskRef", "decision", "reason", "form", "records"].includes(field))
      || !within(input.decision, { min: 1, max: 120 })
      || (input.reason !== undefined && !within(input.reason, { min: 1, max: 500 }))
      || (input.form !== undefined && !isRecord(input.form))) throw new ApiError(400, "invalid_input");

    const task = readTaskReference(input.taskRef, subject, taskId);
    const form = validateTaskForm(taskStep(task), input, subject, taskId);
    const records = recordsOf(input, task, staff);
    const output = {
      decision: input.decision,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.form !== undefined ? { form } : {}),
    };
    await checkTaskCase(task);
    try {
      await core().completeTask(token, task.executionId, { taskId, output, records }, key);
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    return [202, { taskId, caseId: task.caseId, completionStatus: "pending" }];
  }

  async function uploadTaskFile(req, { token, subject }, taskId) {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) throw new ApiError(400, "invalid_input");
    const task = readTaskReference(req.headers["x-task-ref"], subject, taskId);
    if (!taskStep(task).form?.fields.some(field => field.type === "file")) throw new ApiError(400, "invalid_input");
    const file = await readFileBody(req);
    await checkTaskCase(task);
    await claimTask(token, taskId);
    const id = taskReferences.fileId(key, subject, taskId);
    try {
      await core().uploadFile(id, task.caseId, file, key);
    } catch (error) {
      if (error?.status === 422 && error.code === "malware_detected") throw new ApiError(422, "malware_detected");
      if (error?.status === 409 && error.code === "staging_conflict") throw new ApiError(409, "staging_conflict");
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    return [200, { fileRef: taskReferences.issueFile(id, subject, taskId) }];
  }

  async function claimTask(token, taskId) {
    let upstream;
    try {
      upstream = await core().claimTask(token, taskId);
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    if (!isRecord(upstream) || !within(upstream.claimedBy, { min: 1, max: 120 }) || !validDateTime(upstream.claimedUntil)) {
      throw new ApiError(503, "junctura_unavailable");
    }
    return [200, { taskId, claimedBy: upstream.claimedBy, claimedUntil: upstream.claimedUntil }];
  }

  /** SSE proxy of DX-OS `GET /v1/events`; live-only, the browser refreshes after every reconnect. */
  async function streamTasks(res, token) {
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once("close", close);
    const deadline = setTimeout(close, 15_000);
    let upstream;
    try {
      upstream = await core().streamEvents(token, controller.signal);
      if (!upstream.body || !/^text\/event-stream(?:;|$)/i.test(upstream.headers.get("content-type") ?? "")) {
        throw new ApiError(503, "junctura_unavailable");
      }
    } catch (error) {
      close();
      res.off("close", close);
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    } finally {
      clearTimeout(deadline);
    }
    if (res.destroyed) return;
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      "x-content-type-options": "nosniff",
    });
    res.write(": connected\n\n");
    const decoder = new StringDecoder("utf8");
    let buffer = "";
    try {
      for await (const chunk of upstream.body) {
        buffer += decoder.write(Buffer.from(chunk));
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end + 2);
          const event = /^event: ([^\n]+)\n/.exec(frame)?.[1];
          if ((frame === ": heartbeat" || TASK_EVENTS.has(event)) && !res.write(`${frame}\n\n`)) {
            await once(res, "drain", { signal: controller.signal });
          }
        }
        if (buffer.length > MAX_JSON) break;
      }
    } catch {
      // The live-only feed reconnects and reads the current inbox on interruption.
    } finally {
      res.off("close", close);
      close();
      if (!res.destroyed) res.end();
    }
  }

  async function route(req, url, caller) {
    const { staff, token, subject } = caller;
    const { method } = req;
    const path = url.pathname;
    const segments = path.split("/").filter(Boolean);
    const stamp = () => now().toISOString();

    if (path === "/api/me" && method === "GET") {
      return [200, {
        username: staff.username,
        displayName: staff.displayName,
        facility: staff.facility,
        groups: staff.groups,
        canPublish: staff.canPublish,
      }];
    }

    if (path === "/api/tasks" && method === "GET") {
      const page = await taskPage(token, subject, {
        limit: taskLimit(url.searchParams.get("limit")),
        cursor: taskCursor(url.searchParams.get("cursor")),
        overdue: taskOverdue(url.searchParams.get("overdue")),
      });
      return [200, page];
    }

    // Task mutations use the caller's bearer on every upstream request.
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "tasks"
      && ["complete", "claim", "files"].includes(segments[3])) {
      let taskId;
      try {
        taskId = decodeURIComponent(segments[2]);
      } catch {
        throw new ApiError(400, "invalid_input");
      }
      if (!TASK_ID.test(taskId)) throw new ApiError(400, "invalid_input");
      if (method !== "POST") return [404, { error: "not_found" }];
      if (segments[3] === "complete") return completeTask(req, caller, taskId);
      if (segments[3] === "files") return uploadTaskFile(req, caller, taskId);
      return claimTask(token, taskId);
    }

    if (path === "/api/bang-tin") {
      if (method === "GET") return [200, { items: await latestNotices(junctura) }];
      if (method === "POST") {
        if (!staff.canPublish) throw new ApiError(403, "forbidden");
        const input = await readJson(req);
        if (!within(input.title, NOTICE_TITLE) || !within(input.body, NOTICE_BODY)) throw new ApiError(400, "invalid_input");
        const notice = await createNotice(junctura, { title: input.title, body: input.body, author: authorOf(staff), createdAt: stamp() });
        return [201, notice];
      }
      return [404, { error: "not_found" }];
    }

    // /api/ho-so/{executionId}/ghi-chu and /api/ho-so/{executionId}/tep
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "ho-so" && (segments[3] === "ghi-chu" || segments[3] === "tep")) {
      const executionId = segments[2];
      if (!EXECUTION_ID.test(executionId)) throw new ApiError(400, "invalid_input");
      await needExecution(executionId, token);
      if (segments[3] === "ghi-chu") {
        if (method === "GET") return [200, { items: await notesForExecution(junctura, executionId) }];
        if (method === "POST") {
          const input = await readJson(req);
          if (!within(input.text, NOTE_TEXT)) throw new ApiError(400, "invalid_input");
          const note = await createNote(junctura, { executionId, text: input.text, author: authorOf(staff), createdAt: stamp() });
          return [201, note];
        }
      } else if (method === "GET") {
        return [200, { items: await filesForExecution(junctura, executionId) }];
      } else if (method === "POST") {
        const { name, type, bytes } = await readFileBody(req);
        const meta = await createFile(junctura, { executionId, name, type, bytes, author: authorOf(staff), createdAt: stamp() });
        return [201, meta];
      }
      return [404, { error: "not_found" }];
    }

    // /api/tep/{fileId}
    if (segments.length === 3 && segments[0] === "api" && segments[1] === "tep" && method === "GET") {
      const fileId = segments[2];
      if (!EXECUTION_ID.test(fileId)) throw new ApiError(400, "invalid_input");
      const file = await readFile(junctura, fileId);
      if (!file) throw new ApiError(404, "not_found");
      const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`;
      return [200, file.bytes, {
        "content-type": FILE_TYPES.has(file.type) ? file.type : "application/octet-stream",
        "content-disposition": disposition,
        "content-length": String(file.bytes.length),
      }];
    }

    return null;
  }

  return async function handler(req, res) {
    let url;
    try {
      url = new URL(req.url, "http://portal.local");
    } catch {
      return send(res, 400, { error: "invalid_input" });
    }
    try {
      if (url.pathname === "/api" || !url.pathname.startsWith("/api/") || url.pathname.includes("//")) return send(res, 404, { error: "not_found" });
      // The pack projection is the one public route: a read-only, whitelisted
      // view of the installed pack (labels, record types, forms, workflows,
      // groups, deadlines — no user data, no sample units). Everything else
      // requires a verified staff token.
      if (url.pathname === "/api/pack") {
        if (req.method === "GET") return send(res, 200, packProjection);
        return send(res, 404, { error: "not_found" });
      }
      if (redeemToken && url.pathname === "/api/auth/token") {
        return send(res, ...(await redeemToken(req)));
      }

      const caller = await authenticate(req, url);
      if (url.pathname === "/api/tasks/events") {
        if (req.method !== "GET") return send(res, 404, { error: "not_found" });
        return await streamTasks(res, caller.token);
      }
      const outcome = await route(req, url, caller);
      if (!outcome) return send(res, 404, { error: "not_found" });
      const [status, body, headers] = outcome;
      if (Buffer.isBuffer(body)) {
        res.writeHead(status, { "x-content-type-options": "nosniff", ...headers });
        return res.end(body);
      }
      return send(res, status, body, headers);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ApiError) return send(res, error.status, { error: error.code, ...(error.details ?? {}) });
      if (error instanceof AuthError) return send(res, 401, { error: "unauthorized" });
      const upstream = error?.name === "JuncturaError";
      if (upstream && error.status === 404) return send(res, 404, { error: "not_found" });
      if (upstream && (error.status === 422 || error.code === "malware_detected")) return send(res, 422, { error: "malware_detected" });
      return send(res, 503, { error: "junctura_unavailable" });
    }
  };
}
