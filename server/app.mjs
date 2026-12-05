// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Request handler of the portal backend, the JSON API of `/api` behind Junctura
// sign-in. Every dependency is injected, so the router is testable without any
// network: `verifyToken` (JWKS), `junctura` (the SDK client of the backend
// application), `fetchExecution` (profile existence on Layer 1 with the caller's
// token), `staffFor` (the caller's verified Directory identity, resolved with
// the caller's own token; an optional `?unit=` selects among verified units),
// `packProjection` (the public presentation of the installed pack), `core`
// (the user-bearer transport to DX-OS), `documents` (the unit document library),
// `accessReview` (exceptional-access post-audit review by the managing unit),
// `taskCore` (workflow task commands and events over that transport),
// `taskReferences` and `now`.
// In same-client mode (`sameClient`, Workspace #15) the desk's case routes are
// additionally served from server/cases.mjs under the caller's delegated
// authority; without it they stay 404 and the public-client demo is unchanged.
// Errors are `{ error: code }`.
// Nothing is ever logged here: no tokens, no note or file content.
import { once } from "node:events";
import { StringDecoder } from "node:string_decoder";
import { AssistantError } from "./assistant.mjs";
import { auditEventsPath, auditExportPath, auditPageOf, auditVerificationOf } from "./audit.mjs";
import { ApiError } from "./errors.mjs";
import { AuthError } from "./jwt.mjs";
import { CaseServiceError, createCaseService } from "./cases.mjs";
import { DocumentServiceError } from "./documents.mjs";
import { SearchServiceError } from "./search.mjs";
import { clientAddress, createRateLimiter, sessionKey } from "./rate-limit.mjs";
import { COLLECTIONS, createFile, createNote, createNotice, filesForExecution, idempotencyKeyOf, latestNotices, notesForExecution, readFile } from "./store.mjs";
import { TaskCoreError } from "./tasks.mjs";
import { WorkspaceError } from "./workspace-api.mjs";
import { RoleError, ROLES, PERMISSIONS } from "./roles.mjs";

export { ApiError } from "./errors.mjs";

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

const TASK_RECORD_COLLECTIONS = new Set(["ws_case_notes", "ws_case_files"]);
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
    || !within(task.name, { min: 0, max: 120 })
    || typeof task.unit !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(task.unit)
    || !Array.isArray(task.candidateGroups) || task.candidateGroups.length === 0
    || new Set(task.candidateGroups).size !== task.candidateGroups.length
    || !task.candidateGroups.every(group => typeof group === "string" && /^[a-z][a-z0-9-]{1,63}$/.test(group))
    || !(task.dueAt === null || validDateTime(task.dueAt))
    || typeof task.overdue !== "boolean"
    || (task.claimedBy === null ? task.claimedUntil !== null
      : !within(task.claimedBy, { min: 1, max: 255 }) || !validDateTime(task.claimedUntil))) {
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
      if (!within(error.body?.claimedBy, { min: 1, max: 255 }) || !validDateTime(error.body?.claimedUntil)) {
        return new ApiError(503, "junctura_unavailable");
      }
      details.claimedBy = error.body.claimedBy;
      details.claimedUntil = error.body.claimedUntil;
    }
    return new ApiError(409, error.code, details);
  }
  if (error.status === 413) return new ApiError(413, "too_large");
  if (error.status === 422) {
    return new ApiError(422, error.code === "idempotency_key_reused" ? error.code : "invalid_input", details);
  }
  return new ApiError(503, "junctura_unavailable");
}

const lengthOf = value => [...String(value)].length;
const authorOf = staff => ({ displayName: staff.displayName, facility: staff.facility });

const within = (value, { min, max }) => typeof value === "string" && lengthOf(value) >= min && lengthOf(value) <= max;

function checkQuery(params, allowed) {
  for (const key of params.keys()) {
    if (!allowed.includes(key) || params.getAll(key).length > 1) throw new ApiError(400, "invalid_input");
  }
}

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
/** The optional `Idempotency-Key` request header as a valid key; an invalid one is a 400. */
function writeKeyOf(req) {
  try { return idempotencyKeyOf(req.headers["idempotency-key"]); } catch { throw new ApiError(400, "invalid_input"); }
}

async function readJson(req) {
  const mediaType = String(req.headers["content-type"] ?? "").split(";", 1)[0].trim().toLowerCase();
  if (mediaType !== "application/json") throw new ApiError(415, "unsupported_type");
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

/** The Tier 3 multipart attachment: exactly one binary `file` and one textual `name` part. */
async function readMultipartFile(req) {
  const contentType = String(req.headers["content-type"] ?? "");
  if (contentType.split(";", 1)[0].trim().toLowerCase() !== "multipart/form-data") throw new ApiError(415, "unsupported_type");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_FILE + 256 * 1024) throw new ApiError(413, "too_large");
    chunks.push(chunk);
  }
  let form;
  try {
    form = await new Request("http://portal.local/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body: Buffer.concat(chunks),
    }).formData();
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  const names = [...form.keys()];
  if (names.length !== 2 || !names.includes("file") || !names.includes("name")) throw new ApiError(400, "invalid_input");
  const name = form.get("name");
  if (typeof name !== "string" || !name || lengthOf(name) > 120 || /[\r\n\u0000-\u001f\u007f]/u.test(name)) {
    throw new ApiError(400, "invalid_input");
  }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function" || typeof file.type !== "string" || typeof file.size !== "number") {
    throw new ApiError(400, "invalid_input");
  }
  const type = file.type.split(";", 1)[0].trim().toLowerCase();
  if (!FILE_TYPES.has(type)) throw new ApiError(415, "unsupported_type");
  if (file.size < 1) throw new ApiError(400, "invalid_input");
  if (file.size > MAX_FILE) throw new ApiError(413, "too_large");
  let bytes;
  try {
    bytes = Buffer.from(await file.arrayBuffer());
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  if (bytes.length !== file.size) throw new ApiError(400, "invalid_input");
  return { name, type, bytes };
}

/**
 * The Tier 3 unit-document multipart: one binary `file`, one textual `name`,
 * and the optional `labels` (JSON array) and `caseId` (linked record) parts.
 * The service validates the label vocabulary and the case link.
 */
async function readMultipartDocument(req) {
  const contentType = String(req.headers["content-type"] ?? "");
  if (contentType.split(";", 1)[0].trim().toLowerCase() !== "multipart/form-data") throw new ApiError(415, "unsupported_type");
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_FILE + 512 * 1024) throw new ApiError(413, "too_large");
    chunks.push(chunk);
  }
  let form;
  try {
    form = await new Request("http://portal.local/upload", {
      method: "POST",
      headers: { "content-type": contentType },
      body: Buffer.concat(chunks),
    }).formData();
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  const allowed = new Set(["file", "name", "labels", "caseId"]);
  const names = [...form.keys()];
  if (names.some(value => !allowed.has(value)) || new Set(names).size !== names.length
    || !names.includes("file") || !names.includes("name")) throw new ApiError(400, "invalid_input");
  const name = form.get("name");
  if (typeof name !== "string" || !name || lengthOf(name) > 120 || /[\r\n\u0000-\u001f\u007f]/u.test(name)) {
    throw new ApiError(400, "invalid_input");
  }
  const file = form.get("file");
  if (!file || typeof file.arrayBuffer !== "function" || typeof file.type !== "string" || typeof file.size !== "number") {
    throw new ApiError(400, "invalid_input");
  }
  const type = file.type.split(";", 1)[0].trim().toLowerCase();
  if (!FILE_TYPES.has(type)) throw new ApiError(415, "unsupported_type");
  if (file.size < 1) throw new ApiError(400, "invalid_input");
  if (file.size > MAX_FILE) throw new ApiError(413, "too_large");
  let bytes;
  try {
    bytes = Buffer.from(await file.arrayBuffer());
  } catch {
    throw new ApiError(400, "invalid_input");
  }
  if (bytes.length !== file.size) throw new ApiError(400, "invalid_input");
  let labels = [];
  const rawLabels = form.get("labels");
  if (rawLabels !== null) {
    if (typeof rawLabels !== "string") throw new ApiError(400, "invalid_input");
    try {
      labels = JSON.parse(rawLabels);
    } catch {
      throw new ApiError(400, "invalid_input");
    }
    if (!Array.isArray(labels) || labels.length > 10 || !labels.every(label => typeof label === "string")) {
      throw new ApiError(400, "invalid_input");
    }
  }
  const caseId = form.get("caseId");
  if (caseId !== null && (typeof caseId !== "string" || !EXECUTION_ID.test(caseId))) throw new ApiError(400, "invalid_input");
  return { name, type, bytes, labels, caseId };
}

const coreFailure = status => new ApiError(
  status === 400 ? 400 : status === 401 ? 401 : status === 403 ? 403 : status === 404 ? 404 : 503,
  status === 400 ? "invalid_input" : status === 401 ? "unauthorized" : status === 403 ? "forbidden" : status === 404 ? "not_found" : "junctura_unavailable",
);

/** The route returns a response, or throws. `token` is the caller's access token. */
export function createApp({ verifyToken, junctura, fetchExecution, staffFor, roles = null, redeemToken, packProjection, units = [], core = null, workspace = null, documents = null, search = null, assistant = null, accessReview = null, taskCore, taskReferences, now = () => new Date(), sameClient = null, cases: caseService = null, rateLimit = {} }) {
  const unitNames = units.map(({ id, name }) => ({ id, name }));
  const limits = {
    perSession: createRateLimiter({ limit: rateLimit.perSession ?? 600, now: () => now().getTime() }),
    perAddress: createRateLimiter({ limit: rateLimit.perAddress ?? 300, now: () => now().getTime() }),
    failures: createRateLimiter({ limit: rateLimit.failures ?? 60, now: () => now().getTime() }),
  };
  const trustProxy = rateLimit.trustProxy === true;
  /** One DX-OS call with the caller's own bearer, never the application identity. */
  async function coreResponse(token, path, init) {
    if (typeof core !== "function") throw new ApiError(503, "junctura_unavailable");
    let response;
    try {
      response = await core(token, path, init);
    } catch {
      throw new ApiError(503, "junctura_unavailable");
    }
    if (!response || typeof response.status !== "number") throw new ApiError(503, "junctura_unavailable");
    if (!response.ok) {
      try { await response.body?.cancel(); } catch { /* the error answer is not repeated */ }
      throw coreFailure(response.status);
    }
    return response;
  }

  /**
   * Read-only authority probe against DX-OS using the caller's own bearer.
   * Never grants access on its own — DX-OS remains the sole authority — and
   * fails closed (`false`) on refusal or upstream error so `/api/me` never
   * breaks and never advertises unreachable operations pages.
   */
  async function probeCore(token, path) {
    if (typeof core !== "function") return false;
    try {
      const response = await core(token, path);
      const ok = Boolean(response && response.ok);
      try { await response?.body?.cancel(); } catch { /* ignore body cancel errors */ }
      return ok;
    } catch {
      return false;
    }
  }

  /** Resolves which operations surfaces DX-OS authorizes for this caller's bearer. */
  async function resolveCapabilities({ token, staff }) {
    const hasUnitGroup = staff.groups.some(group => group.startsWith(`/${staff.facility}/`));
    const [workflowsSummary, appStats, audit, accessReviewOk, dataMap] = await Promise.all([
      probeCore(token, "/v1/workflows/summary"),
      probeCore(token, "/v1/applications/stats"),
      probeCore(token, "/v1/audit-events?limit=1"),
      accessReview && hasUnitGroup ? probeCore(token, "/v1/exceptional-accesses") : Promise.resolve(false),
      probeCore(token, "/v1/storage/summary"),
    ]);
    return {
      operations: workflowsSummary && appStats,
      audit,
      accessReview: accessReviewOk,
      dataMap,
    };
  }

  /** A JSON DX-OS answer with the caller's authority; authorization and input errors pass through. */
  async function readCoreJson(token, path, init) {
    const response = await coreResponse(token, path, init);
    try {
      const value = await response.json();
      if (value === null || typeof value !== "object") throw new Error("not an object");
      return value;
    } catch {
      throw new ApiError(503, "junctura_unavailable");
    }
  }

  /** The inspection query without the portal-only unit selector; DX-OS never sees it. */
  function auditParams(url) {
    const params = new URLSearchParams(url.searchParams);
    params.delete("portalUnit");
    return params;
  }

  /** The head line of an audit export must be the chain head Core promises. */
  function chainHeadOf(bytes) {
    const line = bytes.toString("utf8").split("\n", 1)[0];
    let head;
    try {
      head = JSON.parse(line);
    } catch {
      throw new ApiError(503, "junctura_unavailable");
    }
    if (head === null || typeof head !== "object" || head.type !== "chainHead"
      || !Number.isInteger(head.sequence) || head.sequence < 0
      || typeof head.hash !== "string" || !/^sha256:[0-9a-f]{64}$/.test(head.hash)) {
      throw new ApiError(503, "junctura_unavailable");
    }
    return head;
  }

  // Same-client mode (Workspace #15): when wired, the desk's case routes go
  // through this service under the caller's delegated authority. Without it
  // the public-client demo keeps its routes and `/api/cases*` stays 404.
  const cases = caseService ?? (sameClient ? createCaseService({ junctura, now, ...sameClient }) : null);

  /** The same-client case routes; null when the path is not one of them. The
   * caller carries the verified staff, their token and the session subject
   * (`sub`) the delegated identity must match exactly. */
  async function caseRoute(req, url, caller) {
    if (!cases) return null;
    const { method } = req;
    const path = url.pathname;
    if ((path === "/api/cases" || path.startsWith("/api/cases/")) && url.searchParams.getAll("unit").length > 1) {
      throw new ApiError(400, "invalid_input");
    }
    if (path === "/api/cases/options" && method === "GET") return [200, await cases.options(caller)];
    if (path === "/api/cases") {
      if (method === "POST") {
        const body = await readJson(req);
        return [201, await cases.create(caller, { idempotencyKey: req.headers["idempotency-key"], body })];
      }
      if (method === "GET") return [200, await cases.list(caller, url)];
      return null;
    }
    const segments = path.split("/").filter(Boolean);
    if (segments.length === 3 && segments[0] === "api" && segments[1] === "cases" && method === "GET") {
      return [200, await cases.detail(caller, segments[2])];
    }
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "cases" && segments[3] === "history" && method === "GET") {
      return [200, await cases.history(caller, segments[2], url)];
    }
    // /api/cases/{caseId}/notes and /api/cases/{caseId}/files
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "cases" && (segments[3] === "notes" || segments[3] === "files")) {
      if (method === "GET") checkQuery(url.searchParams, ["unit", "limit", "cursor"]);
      else checkQuery(url.searchParams, ["unit"]);
      if (segments[3] === "notes") {
        if (method === "GET") return [200, await cases.listNotes(caller, segments[2], url)];
        if (method === "POST") {
          const body = await readJson(req);
          if (Object.keys(body).some(key => key !== "text")) throw new ApiError(400, "invalid_input");
          return [201, await cases.createNote(caller, segments[2], {
            text: body.text,
            idempotencyKey: req.headers["idempotency-key"] ?? null,
          })];
        }
        return null;
      }
      if (method === "GET") return [200, await cases.listFiles(caller, segments[2], url)];
      if (method === "POST") {
        const { name, type, bytes } = await readMultipartFile(req);
        return [201, await cases.uploadFile(caller, segments[2], {
          name,
          mediaType: type,
          bytes,
          idempotencyKey: req.headers["idempotency-key"] ?? null,
        })];
      }
      return null;
    }
    // The legacy portal download path serves the same app-owned attachment
    // record; the case participant lookup remains the authority.
    if (segments.length === 3 && segments[0] === "api" && segments[1] === "tep" && method === "GET") {
      if ([...url.searchParams.keys()].some(key => key !== "unit") || url.searchParams.getAll("unit").length > 1) {
        throw new ApiError(400, "invalid_input");
      }
      const file = await cases.readFile(caller, segments[2]);
      const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`;
      return [200, file.bytes, {
        "content-type": FILE_TYPES.has(file.mediaType) ? file.mediaType : "application/octet-stream",
        "content-disposition": disposition,
        "content-length": String(file.bytes.length),
      }];
    }
    return null;
  }

  /** The unit document library routes: `/api/documents` and its portal download path. */
  async function documentRoute(req, url, caller) {
    if (!documents) return null;
    const { method } = req;
    const path = url.pathname;
    if ((path === "/api/documents" || path.startsWith("/api/documents/")) && url.searchParams.getAll("unit").length > 1) {
      throw new ApiError(400, "invalid_input");
    }
    if (path === "/api/documents") {
      if (method === "GET") {
        checkQuery(url.searchParams, ["unit", "limit", "cursor", "label", "shared"]);
        return [200, await documents.list(caller, url)];
      }
      if (method === "POST") {
        checkQuery(url.searchParams, ["unit"]);
        const { name, type, bytes, labels, caseId } = await readMultipartDocument(req);
        return [201, await documents.upload(caller, {
          name,
          mediaType: type,
          bytes,
          labels,
          caseId,
          idempotencyKey: req.headers["idempotency-key"] ?? null,
        })];
      }
      return null;
    }
    const segments = path.split("/").filter(Boolean);
    if (segments.length === 3 && segments[0] === "api" && segments[1] === "documents" && method === "GET") {
      checkQuery(url.searchParams, ["unit"]);
      return [200, await documents.detail(caller, segments[2])];
    }
    if (segments.length === 3 && segments[0] === "api" && segments[1] === "documents" && method === "PATCH") {
      checkQuery(url.searchParams, ["unit"]);
      const input = await readJson(req);
      return [200, await documents.update(caller, segments[2], input)];
    }
    // The portal download path of one available document; the same verified
    // unit or share check gates the bytes, and the app-owned object is read
    // with the enrolled backend credential.
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "tai-lieu" && segments[3] === "tep" && method === "GET") {
      if ([...url.searchParams.keys()].some(key => key !== "unit") || url.searchParams.getAll("unit").length > 1) {
        throw new ApiError(400, "invalid_input");
      }
      const file = await documents.readFile(caller, segments[2]);
      const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`;
      return [200, file.bytes, {
        "content-type": FILE_TYPES.has(file.mediaType) ? file.mediaType : "application/octet-stream",
        "content-disposition": disposition,
        "content-length": String(file.bytes.length),
      }];
    }
    return null;
  }

  async function authenticate(req, url) {
    const match = /^Bearer (\S+)$/.exec(String(req.headers.authorization ?? ""));
    if (!match) throw new ApiError(401, "unauthorized");
    const claims = await verifyToken(match[1]);
    const { pathname } = url;
    const isProfile = pathname === "/api/me" && req.method === "GET";
    if (pathname === "/api/unit-names" && req.method === "GET") checkQuery(url.searchParams, ["portalUnit"]);
    // Audit and directory reserve `unit` for filtering; unit names use the same selector.
    const usesPortalUnit = pathname.startsWith("/api/audit/") || pathname === "/api/directory" || pathname === "/api/unit-names";
    const requestedUnit = url.searchParams.get(usesPortalUnit ? "portalUnit" : "unit");
    const outcome = await staffFor(match[1], claims, requestedUnit);
    if (isProfile && requestedUnit === null && !outcome.ok && outcome.units) {
      throw new ApiError(outcome.status, outcome.code, {
        units: outcome.units.map(id => ({ id, name: unitNames.find(unit => unit.id === id)?.name ?? null })),
      });
    }
    if (!outcome.ok) throw new ApiError(outcome.status, outcome.code);
    return { staff: outcome.staff, token: match[1], subject: typeof claims?.sub === "string" ? claims.sub : null };
  }

  /** The record must exist on Layer 1, checked with the caller's own token. */
  async function needExecution(executionId, token) {
    const outcome = await fetchExecution(executionId, token);
    if (outcome?.status === 404) throw new ApiError(404, "not_found");
    if (!outcome?.ok) throw new ApiError(503, "junctura_unavailable");
  }

  function tasksCore() {
    if (!taskCore) throw new ApiError(503, "junctura_unavailable");
    return taskCore;
  }

  async function taskPage(caller, options) {
    const { token, subject, staff } = caller;
    if (!taskReferences || !subject) throw new ApiError(503, "junctura_unavailable");
    let upstream;
    try {
      upstream = await tasksCore().listTasks(token, { ...options, unit: staff.facility });
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    if (!Array.isArray(upstream?.items) || upstream.items.length > options.limit
      || (upstream.nextCursor !== null && (typeof upstream.nextCursor !== "string" || !CURSOR.test(upstream.nextCursor)
        || upstream.nextCursor === options.cursor))) {
      throw new ApiError(503, "junctura_unavailable");
    }

    const tasks = upstream.items.map(taskOf);
    if (tasks.some(task => task.unit !== staff.facility ||
      !task.candidateGroups.some(group => staff.groups.includes(`/${task.unit}/${group}`)))) {
      throw new ApiError(503, "junctura_unavailable");
    }
    const taskCases = cases && tasks.length
      ? await cases.taskCases(caller, [...new Set(tasks.map(task => task.executionId))])
      : new Map();
    const items = tasks.map(task => {
      const linkedCase = taskCases.get(task.executionId) ?? { caseId: null };
      return { ...task, ...linkedCase, taskRef: taskReferences.issue({ ...task, caseId: linkedCase.caseId }, subject) };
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

  function recordsOf(input, task) {
    if (input.records === undefined) return undefined;
    if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > 10) throw new ApiError(400, "invalid_input");
    for (const record of input.records) {
      if (!isRecord(record) || !TASK_RECORD_COLLECTIONS.has(record.collection) || !isRecord(record.data)
        || Object.keys(record).some(key => key !== "collection" && key !== "data")) throw new ApiError(400, "invalid_input");
      const { data } = record;
      if (TASK_IDENTITY_FIELDS.some(field => Object.hasOwn(data, field))) throw new ApiError(400, "invalid_input");
      if (!Object.hasOwn(data, "caseId") && !Object.hasOwn(data, "executionId")) {
        throw new ApiError(400, "invalid_input");
      }
      if ((Object.hasOwn(data, "caseId") && (!task.caseId || data.caseId !== task.caseId))
        || (Object.hasOwn(data, "executionId") && data.executionId !== task.executionId)
        || (Object.hasOwn(data, "unit") && data.unit !== task.unit)
        || Object.hasOwn(data, "senderUnit") || Object.hasOwn(data, "receiverUnit")) throw new ApiError(400, "invalid_input");
    }
    return input.records;
  }

  function readTaskReference(reference, { subject, staff }, taskId) {
    if (!taskReferences || !subject) throw new ApiError(503, "junctura_unavailable");
    const task = taskReferences.read(reference, subject, taskId);
    if (!task) throw new ApiError(400, "invalid_input");
    if (task.unit !== staff.facility) throw new ApiError(403, "forbidden");
    return task;
  }

  async function completeTask(req, caller, taskId) {
    const { token, subject } = caller;
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) throw new ApiError(400, "invalid_input");
    const input = await readJson(req);
    if (Object.keys(input).some(field => !["taskRef", "decision", "reason", "form", "records"].includes(field))
      || !within(input.decision, { min: 1, max: 120 })
      || (input.reason !== undefined && !within(input.reason, { min: 1, max: 500 }))
      || (input.form !== undefined && !isRecord(input.form))) throw new ApiError(400, "invalid_input");

    const task = readTaskReference(input.taskRef, caller, taskId);
    const form = validateTaskForm(taskStep(task), input, subject, taskId);
    const records = recordsOf(input, task);
    const output = {
      decision: input.decision,
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.form !== undefined ? { form } : {}),
    };
    try {
      await tasksCore().completeTask(token, task.executionId, { taskId, output, records }, key);
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    return [202, { taskId, caseId: task.caseId, completionStatus: "pending" }];
  }

  async function uploadTaskFile(req, caller, taskId) {
    const { token, subject } = caller;
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) throw new ApiError(400, "invalid_input");
    const task = readTaskReference(req.headers["x-task-ref"], caller, taskId);
    if (!taskStep(task).form?.fields.some(field => field.type === "file")) throw new ApiError(400, "invalid_input");
    const { bytes } = await readFileBody(req);
    await claimTask(token, taskId);
    const id = taskReferences.fileId(key, subject, taskId);
    try {
      await tasksCore().uploadFile(token, id, bytes, key);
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
      upstream = await tasksCore().claimTask(token, taskId);
    } catch (error) {
      throw taskErrorOf(error) ?? new ApiError(503, "junctura_unavailable");
    }
    if (!isRecord(upstream) || !within(upstream.claimedBy, { min: 1, max: 255 }) || !validDateTime(upstream.claimedUntil)) {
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
      upstream = await tasksCore().streamEvents(token, controller.signal);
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
    const idle = setTimeout(close, 30_000);
    let buffer = "";
    try {
      for await (const chunk of upstream.body) {
        idle.refresh();
        buffer = (buffer + decoder.write(Buffer.from(chunk))).replace(/\r\n|\r(?!$)/g, "\n");
        for (let end = buffer.indexOf("\n\n"); end >= 0; end = buffer.indexOf("\n\n")) {
          if (end > MAX_JSON) return;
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
      clearTimeout(idle);
      res.off("close", close);
      close();
      if (!res.destroyed) res.end();
    }
  }

  /** The reviewer must carry a verified role group of the selected unit; the core then checks the exact review group. */
  function requireReviewUnit(staff) {
    if (!staff.groups.some(group => group.startsWith(`/${staff.facility}/`))) throw new ApiError(403, "forbidden");
  }

  /**
   * The exceptional-access post-audit routes. The queue and the conclusion are
   * DX-OS records; every call carries the reviewer's own bearer, so the core
   * checks `audit.read`, the configured reviewer group and the access
   * execution. The Workspace only forwards the validated decision and adds
   * the verified reviewer reference to the core receipt.
   */
  async function accessReviewRoute(req, url, caller) {
    if (!accessReview) return null;
    const { method } = req;
    const path = url.pathname;
    const segments = path.split("/").filter(Boolean);
    if (path === "/api/exceptional-accesses") {
      if (method !== "GET") return null;
      checkQuery(url.searchParams, ["unit"]);
      requireReviewUnit(caller.staff);
      const page = await accessReview.list(caller.token);
      return [200, { unit: caller.staff.facility, items: page.items }];
    }
    if (segments.length === 4 && segments[0] === "api" && segments[1] === "exceptional-accesses"
      && segments[3] === "review") {
      if (method !== "POST") return null;
      checkQuery(url.searchParams, ["unit"]);
      requireReviewUnit(caller.staff);
      if (!caller.subject) throw new ApiError(403, "forbidden");
      let executionId;
      try {
        executionId = decodeURIComponent(segments[2]);
      } catch {
        throw new ApiError(400, "invalid_input");
      }
      const input = await readJson(req);
      const receipt = await accessReview.review(caller.token, executionId, input);
      return [200, {
        ...receipt,
        reviewer: { subject: caller.subject, displayName: caller.staff.displayName, unit: caller.staff.facility },
      }];
    }
    return null;
  }

  async function route(req, url, caller) {
    const { staff, token, subject } = caller;
    const { method } = req;
    const path = url.pathname;
    const segments = path.split("/").filter(Boolean);
    const stamp = () => now().toISOString();

    const accessReviewOutcome = await accessReviewRoute(req, url, caller);
    if (accessReviewOutcome) return accessReviewOutcome;

    // Unified full-text search: cases through the participant-scoped execution
    // list, notices and unit documents through the DX-OS search index. Every hit
    // is rechecked against the caller's verified unit and groups before it is
    // returned, and the cursor is bound to the caller and the query.
    if (search && path === "/api/search") {
      if (method !== "GET") return [404, { error: "not_found" }];
      checkQuery(url.searchParams, ["unit", "q", "type", "limit", "cursor"]);
      return [200, await search.search({ token, staff, subject }, {
        q: url.searchParams.get("q"),
        type: url.searchParams.get("type"),
        limit: url.searchParams.get("limit"),
        cursor: url.searchParams.get("cursor"),
      })];
    }

    // The opt-in question answering assistant: only the question reaches the
    // configured model endpoint, and the answer always carries the permitted
    // notice/document sources the unified search returned for this caller.
    if (path === "/api/assistant/ask") {
      if (!assistant) throw new ApiError(404, "feature_disabled");
      if (method !== "POST") return [404, { error: "not_found" }];
      checkQuery(url.searchParams, ["unit"]);
      const input = await readJson(req);
      if (Object.keys(input).some(key => key !== "question")) throw new ApiError(400, "invalid_input");
      return [200, await assistant.ask(caller, { question: input.question })];
    }

    // Roles and who holds them: only an account with `roles.manage` reads or
    // changes them. The stored grants never leave the backend identity.
    if (path === "/api/roles" || path === "/api/role-grants" || (segments.length === 4 && segments[0] === "api" && segments[1] === "role-grants")) {
      if (!roles) throw new ApiError(404, "feature_disabled");
      if (!(staff.permissions ?? []).includes(PERMISSIONS.ROLES_MANAGE)) throw new ApiError(403, "forbidden");
      checkQuery(url.searchParams, ["unit"]);
      if (path === "/api/roles") {
        if (method !== "GET") return [404, { error: "not_found" }];
        return [200, {
          permissions: Object.values(PERMISSIONS),
          roles: ROLES.map(role => ({ id: role.id, name: role.name, description: role.description, permissions: [...role.permissions] })),
          grants: await roles.listGrants(),
        }];
      }
      if (path === "/api/role-grants") {
        if (method !== "POST") return [404, { error: "not_found" }];
        const input = await readJson(req);
        if (Object.keys(input).some(key => !["username", "unit", "role"].includes(key))) throw new ApiError(400, "invalid_input");
        return [201, await roles.grant({ username: input.username, unit: input.unit, role: input.role, by: staff.username })];
      }
      if (method !== "POST" || segments[3] !== "revoke") return [404, { error: "not_found" }];
      const input = await readJson(req);
      if (Object.keys(input).length !== 0) throw new ApiError(400, "invalid_input");
      return [200, await roles.revoke({ id: segments[2], by: staff.username })];
    }

    if (path === "/api/unit-names" && method === "GET") {
      return [200, { items: unitNames }];
    }

    if (path === "/api/me" && method === "GET") {
      return [200, {
        username: staff.username,
        displayName: staff.displayName,
        fullName: staff.fullName ?? staff.displayName,
        facility: staff.facility,
        groups: staff.groups,
        canPublish: staff.canPublish,
        roles: (staff.roles ?? []).map(role => ({ id: role.id, name: role.name })),
        permissions: staff.permissions ?? [],
        features: { assistant: assistant !== null },
        capabilities: await resolveCapabilities(caller),
      }];
    }

    // The operations report reads the workflow execution aggregate with the
    // caller's short-lived delegated bearer, never the login or backend token.
    // Without the same-client service the exchange is unusable, so the report
    // fails closed instead of widening the caller's scope.
    if (path === "/api/operations/summary") {
      if (method !== "GET") return [404, { error: "not_found" }];
      if ([...url.searchParams.keys()].some(name => name !== "unit")) throw new ApiError(400, "invalid_input");
      if (!cases) throw new ApiError(503, "junctura_unavailable");
      return [200, await cases.operationsSummary(caller)];
    }

    // Audit inspection: only the documented filters and paging reach DX-OS;
    // a user without management audit.read gets Core's 403, never the app's.
    if (path === "/api/audit/events") {
      if (method !== "GET") return [404, { error: "not_found" }];
      return [200, auditPageOf(await readCoreJson(token, auditEventsPath(auditParams(url))))];
    }

    if (path === "/api/audit/verify") {
      if (method !== "POST") return [404, { error: "not_found" }];
      if ([...url.searchParams.keys()].some(name => name !== "portalUnit")) throw new ApiError(400, "invalid_input");
      const verification = await readCoreJson(token, "/v1/audit-events/verify", {
        method: "POST",
        body: "{}",
        headers: { "content-type": "application/json" },
      });
      return [200, auditVerificationOf(verification)];
    }

    if (path === "/api/audit/export") {
      if (method !== "GET") return [404, { error: "not_found" }];
      const response = await coreResponse(token, auditExportPath(auditParams(url)));
      let bytes;
      try {
        bytes = Buffer.from(await response.arrayBuffer());
      } catch {
        throw new ApiError(503, "junctura_unavailable");
      }
      const head = chainHeadOf(bytes);
      return [200, bytes, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "content-disposition": `attachment; filename="audit-${stamp().replace(/[:.]/g, "-")}.ndjson"`,
        "cache-control": "no-store",
        "x-audit-chain-sequence": String(head.sequence),
        "x-audit-chain-hash": head.hash,
      }];
    }

    if (path === "/api/tasks" && method === "GET") {
      checkQuery(url.searchParams, ["unit", "limit", "cursor", "overdue"]);
      const page = await taskPage(caller, {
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
      checkQuery(url.searchParams, ["unit"]);
      if (segments[3] === "complete") return completeTask(req, caller, taskId);
      if (segments[3] === "files") return uploadTaskFile(req, caller, taskId);
      const input = await readJson(req);
      if (Object.keys(input).some(key => key !== "taskRef")) throw new ApiError(400, "invalid_input");
      readTaskReference(input.taskRef, caller, taskId);
      return claimTask(token, taskId);
    }

    if (workspace && path === "/api/notices") {
      if (method === "GET") {
        checkQuery(url.searchParams, ["unit", "limit", "cursor"]);
        return [200, await workspace.listNotices({
          token,
          staff,
          subject,
          limit: url.searchParams.get("limit"),
          cursor: url.searchParams.get("cursor"),
        })];
      }
      if (method === "POST") {
        if (staff.canPublish !== true) throw new ApiError(403, "forbidden");
        checkQuery(url.searchParams, ["unit"]);
        const input = await readJson(req);
        return [201, await workspace.publishNotice({
          token,
          staff,
          subject,
          input,
          idempotencyKey: req.headers["idempotency-key"] ?? null,
        })];
      }
      return [404, { error: "not_found" }];
    }

    // /api/notices/{noticeId}
    if (workspace && segments.length === 3 && segments[0] === "api" && segments[1] === "notices") {
      if (method !== "GET") return [404, { error: "not_found" }];
      checkQuery(url.searchParams, ["unit"]);
      return [200, await workspace.getNotice({
        token,
        staff,
        subject,
        noticeId: segments[2],
      })];
    }

    // /api/notices/{noticeId}/pin
    if (workspace && method === "POST" && segments.length === 4 && segments[0] === "api" && segments[1] === "notices" && segments[3] === "pin") {
      if (staff.canPublish !== true) throw new ApiError(403, "forbidden");
      checkQuery(url.searchParams, ["unit"]);
      const input = await readJson(req);
      if (Object.keys(input).length !== 1 || req.headers["idempotency-key"] !== undefined) throw new ApiError(400, "invalid_input");
      return [200, await workspace.pinNotice({
        token,
        staff,
        subject,
        noticeId: segments[2],
        pinned: input.pinned,
      })];
    }

    if (workspace && path === "/api/directory" && method === "GET") {
      checkQuery(url.searchParams, ["type", "unit", "q", "limit", "cursor", "portalUnit"]);
      return [200, await workspace.listDirectory({
        token,
        type: url.searchParams.get("type") ?? "units",
        q: url.searchParams.get("q"),
        unit: url.searchParams.get("unit"),
        limit: url.searchParams.get("limit"),
        cursor: url.searchParams.get("cursor"),
      })];
    }

    if (path === "/api/bang-tin") {
      if (method === "GET") return [200, { items: await latestNotices(junctura) }];
      if (method === "POST") {
        if (!staff.canPublish) throw new ApiError(403, "forbidden");
        const input = await readJson(req);
        if (!within(input.title, NOTICE_TITLE) || !within(input.body, NOTICE_BODY)) throw new ApiError(400, "invalid_input");
        const notice = await createNotice(junctura, { title: input.title, body: input.body, author: authorOf(staff), createdAt: stamp(), idempotencyKey: writeKeyOf(req) });
        return [201, notice];
      }
      return [404, { error: "not_found" }];
    }

    if (cases && (segments[1] === "ho-so" || segments[1] === "tep")) return null;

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
          const note = await createNote(junctura, { executionId, text: input.text, author: authorOf(staff), createdAt: stamp(), idempotencyKey: writeKeyOf(req) });
          return [201, note];
        }
      } else if (method === "GET") {
        return [200, { items: await filesForExecution(junctura, executionId) }];
      } else if (method === "POST") {
        const { name, type, bytes } = await readFileBody(req);
        const meta = await createFile(junctura, { executionId, name, type, bytes, author: authorOf(staff), createdAt: stamp(), idempotencyKey: writeKeyOf(req) });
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
      // Per session when a bearer token is sent, else per address; repeated failed
      // sign-ins from one address are limited on their own.
      const address = clientAddress(req, { trustProxy });
      const session = sessionKey(req);
      const verdict = limits.failures.isLimited(address) ? { limited: true, retryAfter: 60 }
        : session ? limits.perSession.hit(session) : limits.perAddress.hit(`a:${address}`);
      if (verdict.limited) return send(res, 429, { error: "rate_limited" }, { "retry-after": String(verdict.retryAfter) });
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
      // A disabled optional feature is indistinguishable from an absent route,
      // before any identity or upstream work.
      if (url.pathname === "/api/assistant/ask" && assistant === null) {
        return send(res, 404, { error: "feature_disabled" });
      }

      const caller = await authenticate(req, url);
      if (url.pathname === "/api/tasks/events") {
        if (req.method !== "GET") return send(res, 404, { error: "not_found" });
        checkQuery(url.searchParams, ["unit"]);
        return await streamTasks(res, caller.token);
      }
      const outcome = await documentRoute(req, url, caller) ?? await caseRoute(req, url, caller) ?? await route(req, url, caller);
      if (!outcome) return send(res, 404, { error: "not_found" });
      const [status, body, headers] = outcome;
      if (Buffer.isBuffer(body)) {
        res.writeHead(status, { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers });
        return res.end(body);
      }
      return send(res, status, body, headers);
    } catch (error) {
      if (res.destroyed) return;
      if (error instanceof ApiError) {
        if (error.status === 401) limits.failures.hit(clientAddress(req, { trustProxy }));
        return send(res, error.status, { error: error.code, ...error.details });
      }
      if (error instanceof WorkspaceError) return send(res, error.status, {
        error: error.code,
        ...(error.requestId ? { requestId: error.requestId } : {}),
      });
      if (error instanceof RoleError) return send(res, error.status, { error: error.code });
      if (error instanceof CaseServiceError) {
        if (error.stage) console.warn(`Workspace case service: ${error.stage}`);
        return send(res, error.status, { error: error.code });
      }
      if (error instanceof DocumentServiceError) return send(res, error.status, { error: error.code });
      if (error instanceof SearchServiceError) return send(res, error.status, { error: error.code });
      if (error instanceof AssistantError) return send(res, error.status, { error: error.code });
      if (error instanceof AuthError) {
        limits.failures.hit(clientAddress(req, { trustProxy }));
        return send(res, 401, { error: "unauthorized" });
      }
      const upstream = error?.name === "JuncturaError";
      if (upstream && error.status === 404) return send(res, 404, { error: "not_found" });
      if (upstream && (error.status === 422 || error.code === "malware_detected")) return send(res, 422, { error: "malware_detected" });
      return send(res, 503, { error: "junctura_unavailable" });
    }
  };
}
