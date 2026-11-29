// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Request handler of the portal backend, the JSON API of `/api` behind Junctura
// sign-in. Every dependency is injected, so the router is testable without any
// network: `verifyToken` (JWKS), `junctura` (the SDK client of the backend
// application), `fetchExecution` (profile existence on Layer 1 with the caller's
// token), `staffFor` (the caller's verified Directory identity, resolved with
// the caller's own token; an optional `?unit=` selects among verified units),
// `packProjection` (the public presentation of the installed pack), `core`
// (the delegated-user transport to DX-OS, server/core-user.mjs) and `now`.
// In same-client mode (`sameClient`, Workspace #15) the desk's case routes are
// additionally served from server/cases.mjs under the caller's delegated
// authority; without it they stay 404 and the public-client demo is unchanged.
// Errors are `{ error: code }`.
// Nothing is ever logged here: no tokens, no note or file content.
import { auditEventsPath, auditExportPath, auditPageOf, auditVerificationOf } from "./audit.mjs";
import { ApiError } from "./errors.mjs";
import { AuthError } from "./jwt.mjs";
import { readOperationsSummary } from "./operations.mjs";
import { CaseServiceError, createCaseService } from "./cases.mjs";
import { COLLECTIONS, createFile, createNote, createNotice, filesForExecution, latestNotices, notesForExecution, readFile } from "./store.mjs";
import { WorkspaceError } from "./workspace-api.mjs";

export { ApiError } from "./errors.mjs";

const EXECUTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MAX_JSON = 64 * 1024;
const MAX_FILE = 5 * 1024 * 1024;
const FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const NOTICE_TITLE = { min: 1, max: 120 };
const NOTICE_BODY = { min: 1, max: 2000 };
const NOTE_TEXT = { min: 1, max: 1000 };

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

const coreFailure = status => new ApiError(
  status === 400 ? 400 : status === 401 ? 401 : status === 403 ? 403 : status === 404 ? 404 : 503,
  status === 400 ? "invalid_input" : status === 401 ? "unauthorized" : status === 403 ? "forbidden" : status === 404 ? "not_found" : "junctura_unavailable",
);

/** The route returns a response, or throws. `token` is the caller's access token. */
export function createApp({ verifyToken, junctura, fetchExecution, staffFor, redeemToken, packProjection, core = null, workspace = null, now = () => new Date(), sameClient = null }) {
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
  const cases = sameClient ? createCaseService({ junctura, now, ...sameClient }) : null;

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
    return null;
  }

  async function authenticate(req, url) {
    const match = /^Bearer (\S+)$/.exec(String(req.headers.authorization ?? ""));
    if (!match) throw new ApiError(401, "unauthorized");
    const claims = await verifyToken(match[1]);
    // `unit` is the DX-OS audit filter on inspection routes, so the portal
    // unit selection there travels as `portalUnit`; the directory takes no
    // unit selector; elsewhere `unit` stays the verified-unit selector.
    const requestedUnit = url.pathname.startsWith("/api/audit/")
      ? url.searchParams.get("portalUnit")
      : url.pathname === "/api/directory" ? null : url.searchParams.get("unit");
    const outcome = await staffFor(match[1], claims, requestedUnit);
    if (!outcome.ok) throw new ApiError(outcome.status, outcome.code);
    return { staff: outcome.staff, token: match[1], subject: typeof claims?.sub === "string" ? claims.sub : null };
  }

  /** The record must exist on Layer 1, checked with the caller's own token. */
  async function needExecution(executionId, token) {
    const outcome = await fetchExecution(executionId, token);
    if (outcome?.status === 404) throw new ApiError(404, "not_found");
    if (!outcome?.ok) throw new ApiError(503, "junctura_unavailable");
  }

  async function route(req, url, { staff, token, subject }) {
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

    // The operations report reads the case mirror with the caller's bearer:
    // DX-OS owns the count and its replayable source, the portal owns neither.
    if (path === "/api/operations/summary") {
      if (method !== "GET") return [404, { error: "not_found" }];
      if ([...url.searchParams.keys()].some(name => name !== "unit")) throw new ApiError(400, "invalid_input");
      return [200, await readOperationsSummary({
        readJson: corePath => readCoreJson(token, corePath),
        now,
      })];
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
      checkQuery(url.searchParams, ["type", "unit", "q", "limit", "cursor"]);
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
        const notice = await createNotice(junctura, { title: input.title, body: input.body, author: authorOf(staff), createdAt: stamp() });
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
      const outcome = await caseRoute(req, url, caller) ?? await route(req, url, caller);
      if (!outcome) return send(res, 404, { error: "not_found" });
      const [status, body, headers] = outcome;
      if (Buffer.isBuffer(body)) {
        res.writeHead(status, { "x-content-type-options": "nosniff", ...headers });
        return res.end(body);
      }
      return send(res, status, body, headers);
    } catch (error) {
      if (error instanceof ApiError) return send(res, error.status, { error: error.code });
      if (error instanceof WorkspaceError) return send(res, error.status, {
        error: error.code,
        ...(error.requestId ? { requestId: error.requestId } : {}),
      });
      if (error instanceof CaseServiceError) return send(res, error.status, { error: error.code });
      if (error instanceof AuthError) return send(res, 401, { error: "unauthorized" });
      const upstream = error?.name === "JuncturaError";
      if (upstream && error.status === 404) return send(res, 404, { error: "not_found" });
      if (upstream && (error.status === 422 || error.code === "malware_detected")) return send(res, 422, { error: "malware_detected" });
      return send(res, 503, { error: "junctura_unavailable" });
    }
  };
}
