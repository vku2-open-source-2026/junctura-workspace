// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Unit document library on DX-OS object storage. The app credential verifies
// the caller's delegated identity (tenant, subject and selected unit) and owns
// the ws_unit_documents metadata collection and /v2/objects bytes. Every list,
// detail and download is filtered by the verified unit that owns the document
// or by an explicit share to that unit; a shared unit can read but never edit
// labels or change the share. A document is published only after its object
// upload returned clean, exactly like the case attachments in server/cases.mjs.
import { createHash, randomUUID } from "node:crypto";
import { isVerifiedIdentity } from "./staff.mjs";

export const WS_UNIT_DOCUMENTS_COLLECTION = "ws_unit_documents";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENGINE_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const LABEL = /^[a-z][a-z0-9_-]{0,63}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;
const DOCUMENT_NAME = { min: 1, max: 120 };
const DOCUMENT_MEDIA = { min: 1, max: 127 };
const DISPLAY_NAME = { min: 1, max: 120 };
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const DOCUMENT_STATES = new Set(["pending", "available", "rejected"]);
const DOCUMENT_CONTROL = /[\u0000-\u001f\u007f]/u;
const MAX_LABELS = 10;
const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;
const PAGE_FETCH_LIMIT = 100;
const MAX_UPSTREAM_PAGES = 20;
const DELEGATED_TIMEOUT = 10_000;

/**
 * The documented ws_unit_documents collection schema: metadata only, the bytes
 * live in /v2/objects. The pinned DX-OS schema vocabulary has no `anyOf`,
 * `maxItems` or `uniqueItems`, and every indexed field needs a direct scalar
 * `type`; the optional share and case-link keys are therefore omitted instead
 * of stored as null, and their bounds stay in the service checks below.
 */
export const WS_UNIT_DOCUMENTS_SCHEMA = Object.freeze({
  schema: Object.freeze({
    type: "object",
    required: ["unit", "state", "name", "mediaType", "size", "objectId", "labels", "uploadedBy"],
    properties: {
      unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
      state: { type: "string", enum: [...DOCUMENT_STATES] },
      name: { type: "string", minLength: DOCUMENT_NAME.min, maxLength: DOCUMENT_NAME.max },
      mediaType: { type: "string", minLength: DOCUMENT_MEDIA.min, maxLength: DOCUMENT_MEDIA.max },
      size: { type: "integer", minimum: 1, maximum: MAX_FILE_BYTES },
      objectId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
      labels: {
        type: "array",
        items: { type: "string", pattern: "^[a-z][a-z0-9_-]{0,63}$" },
      },
      sharedUnit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
      linkedCaseId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
      linkedExecutionId: { type: "string", minLength: 1, maxLength: 128 },
      uploadedBy: {
        type: "object",
        required: ["displayName", "unit"],
        properties: {
          displayName: { type: "string", minLength: DISPLAY_NAME.min, maxLength: DISPLAY_NAME.max },
          unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
        },
      },
    },
  }),
  indexed: ["unit", "state", "sharedUnit", "linkedCaseId", "objectId"],
  uniqueKey: null,
  searchable: ["name"],
  sensitive: [],
});

/** Service failure with the HTTP status and Workspace error code to answer with. */
export class DocumentServiceError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "DocumentServiceError";
    this.status = status;
    this.code = code;
  }
}

const invalidInput = () => new DocumentServiceError(400, "invalid_input");
const unavailable = (message, cause) => {
  const error = new DocumentServiceError(503, "junctura_unavailable");
  if (message) error.message = message;
  if (cause !== undefined) error.cause = cause;
  return error;
};
const within = (value, { min, max }) => typeof value === "string" && [...value].length >= min && [...value].length <= max;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);
const isDateTime = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const controlFree = value => typeof value === "string" && value.isWellFormed() && !DOCUMENT_CONTROL.test(value);
const displayNameOf = staff => {
  const name = [...String(staff.displayName)].slice(0, DISPLAY_NAME.max).join("");
  return name.length > 0 && name.isWellFormed() ? name : null;
};
const uuidKey = seed => {
  const bytes = createHash("sha256").update(seed).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.subarray(0, 16).toString("hex").replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
};
const filterSignature = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Maps one SDK/delegated failure to the Workspace answer. */
function mapUpstreamError(error, what) {
  if (error instanceof DocumentServiceError) return error;
  if (error?.name === "JuncturaError") {
    if (error.status === 400) return invalidInput();
    if (error.status === 401) return new DocumentServiceError(401, "unauthorized");
    if (error.status === 403) return new DocumentServiceError(403, "forbidden");
    if (error.status === 404) return new DocumentServiceError(404, "not_found");
    if (error.status === 409 && error.code === "staging_conflict") return new DocumentServiceError(409, "staging_conflict");
    if (error.status === 409 && error.code === "conflict") return new DocumentServiceError(409, "conflict");
    if (error.status === 412) return new DocumentServiceError(412, "precondition_failed");
    if (error.status === 413) return new DocumentServiceError(413, "too_large");
    if (error.status === 415) return new DocumentServiceError(415, "unsupported_type");
    if (error.status === 422 && error.code === "idempotency_key_reused") return new DocumentServiceError(422, "idempotency_key_reused");
    if (error.status === 422 && error.code === "malware_detected") return new DocumentServiceError(422, "malware_detected");
  }
  return unavailable(`${what}: ${error?.message ?? "upstream unreadable"}`, error);
}

/** Maps one answered delegated call: 200/201 pass, anything else fails closed. */
function mapUpstreamStatus(status, code, what) {
  if (status === 200 || status === 201) return;
  throw mapUpstreamError(Object.assign(new Error(`HTTP ${status}${code ? ` ${code}` : ""}`), { name: "JuncturaError", status, code }), what);
}

/** The gateway base URL: validated once at startup, never from request input. */
function gatewayBase(juncturaUrl) {
  let url;
  try {
    url = new URL(juncturaUrl);
  } catch {
    throw unavailable("JUNCTURA_URL is not a usable URL");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw unavailable("JUNCTURA_URL must use HTTPS or loopback HTTP");
  }
  return url.origin;
}

/** The caller's verified bearer exchanged for a short-lived delegated bearer of the enrolled app. */
async function exchangeBearer(junctura, subjectToken) {
  let response;
  try {
    response = await junctura.request("/v1/token-exchange", { method: "POST", json: { subjectToken } });
  } catch (error) {
    throw mapUpstreamError(error, "exchanging the delegated bearer");
  }
  const body = await response.json().catch(() => null);
  const accessToken = body?.access_token;
  if (!matches(/^[A-Za-z0-9._~-]+$/, accessToken) || accessToken === subjectToken
    || typeof body.token_type !== "string" || body.token_type.toLowerCase() !== "bearer") {
    throw unavailable("the token exchange did not return a usable delegated bearer");
  }
  return accessToken;
}

/** One delegated call with the user bearer: fetch, no redirects, a timeout, a validated versioned URL. */
async function delegatedJson(fetcher, base, bearer, path) {
  let url;
  try {
    url = new URL(path, base);
    if (url.origin !== base || !url.pathname.startsWith("/v1/")) throw new Error("path outside the gateway API");
  } catch (error) {
    throw unavailable(`the delegated URL is not usable: ${path}`, error);
  }
  let response;
  try {
    response = await fetcher(url, {
      headers: { accept: "application/json", authorization: `Bearer ${bearer}` },
      redirect: "error",
      signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
    });
  } catch (error) {
    throw unavailable(`the delegated call GET ${path} did not answer`, error);
  }
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

/** The unit labels of the installed pack, used only to reject a share target that is not an installed unit. */
const installedUnitsOf = pack => new Set(
  (Array.isArray(pack?.units?.units) ? pack.units.units : [])
    .map(unit => unit?.id)
    .filter(unit => typeof unit === "string" && UNIT.test(unit)),
);

/**
 * One stored document metadata record in the generated shape, or null when the
 * record is not readable. Callers that serve a single record fail closed on
 * null; list pages skip it like the case timeline skips foreign records.
 */
export function documentOf(record) {
  const data = record?.data;
  const uploadedBy = data?.uploadedBy;
  if (!matches(UUID, record?.id) || !data
    || !matches(UNIT, data.unit) || !DOCUMENT_STATES.has(data.state)
    || !within(data.name, DOCUMENT_NAME) || !controlFree(data.name)
    || !within(data.mediaType, DOCUMENT_MEDIA) || !controlFree(data.mediaType)
    || !Number.isInteger(data.size) || data.size < 1 || data.size > MAX_FILE_BYTES
    || !matches(UUID, data.objectId)
    || !Array.isArray(data.labels) || data.labels.length > MAX_LABELS
    || !data.labels.every(label => matches(LABEL, label)) || new Set(data.labels).size !== data.labels.length
    || !(data.sharedUnit === null || data.sharedUnit === undefined || matches(UNIT, data.sharedUnit))
    || !uploadedBy || !within(uploadedBy.displayName, DISPLAY_NAME) || !uploadedBy.displayName.isWellFormed()
    || !matches(UNIT, uploadedBy.unit) || uploadedBy.unit !== data.unit
    || !isDateTime(record.created_at)) {
    return null;
  }
  const sharedUnit = data.sharedUnit ?? null;
  if (sharedUnit === data.unit) return null;
  const linkedCaseId = data.linkedCaseId ?? null;
  const linkedExecutionId = data.linkedExecutionId ?? null;
  if ((linkedCaseId === null) !== (linkedExecutionId === null)) return null;
  if (linkedCaseId !== null && (!matches(UUID, linkedCaseId) || !matches(ENGINE_ID, linkedExecutionId))) return null;
  return {
    id: record.id,
    unit: data.unit,
    state: data.state,
    name: data.name,
    mediaType: data.mediaType,
    size: data.size,
    objectId: data.objectId,
    labels: [...data.labels],
    sharedUnit,
    linkedCaseId,
    linkedExecutionId,
    uploadedBy: { displayName: uploadedBy.displayName, unit: uploadedBy.unit },
    uploadedAt: record.created_at,
  };
}

/** The public document of one stored record, shaped for the caller's list or detail. */
function publicDocumentOf(document, callerUnit) {
  return {
    id: document.id,
    name: document.name,
    mediaType: document.mediaType,
    size: document.size,
    labels: [...document.labels],
    ownerUnit: document.unit,
    shared: document.unit !== callerUnit,
    sharedWith: document.sharedUnit,
    record: document.linkedCaseId === null ? null : { caseId: document.linkedCaseId, executionId: document.linkedExecutionId },
    uploadedBy: { ...document.uploadedBy },
    uploadedAt: document.uploadedAt,
    state: document.state,
  };
}

export const visibleTo = (document, unit) => document.unit === unit || document.sharedUnit === unit;

/** A page size of 1..100, the contract default of 50 when absent. */
function pageLimit(value) {
  if (value === null || value === undefined) return DEFAULT_PAGE_LIMIT;
  if (typeof value !== "string" || !/^[0-9]{1,3}$/u.test(value)) throw invalidInput();
  const limit = Number(value);
  if (limit < 1 || limit > MAX_PAGE_LIMIT) throw invalidInput();
  return limit;
}

/** The document list parameters: unit selector, paging, one optional label and the shared scope. */
function listParams(url) {
  const allowed = new Set(["unit", "limit", "cursor", "label", "shared"]);
  for (const key of url.searchParams.keys()) {
    if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1) throw invalidInput();
  }
  const limit = pageLimit(url.searchParams.get("limit"));
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null && !matches(CURSOR, cursor)) throw invalidInput();
  const label = url.searchParams.get("label");
  if (label !== null && !matches(LABEL, label)) throw invalidInput();
  const sharedValue = url.searchParams.get("shared");
  if (sharedValue !== null && sharedValue !== "true" && sharedValue !== "false") throw invalidInput();
  return { limit, cursor, label, shared: sharedValue === "true" };
}

/**
 * The unit document library service. `junctura` is the enrolled backend SDK
 * client, `fetcher` the HTTP transport for delegated identity and case
 * lookups, and `pack` the mounted pack whose installed units bound a share.
 */
export function createDocumentService({ junctura, juncturaUrl, expectedTenant, pack = null, fetcher = fetch }) {
  if (typeof junctura?.request !== "function") throw new TypeError("junctura is required");
  if (typeof juncturaUrl !== "string" || !juncturaUrl) throw unavailable("JUNCTURA_URL is required for the document calls");
  if (typeof expectedTenant !== "string" || !expectedTenant) throw unavailable("JUNCTURA_TENANT is required for the delegated identity check");
  if (typeof fetcher !== "function") throw new TypeError("fetcher must be a function");
  const base = gatewayBase(juncturaUrl);
  const installedUnits = installedUnitsOf(pack);

  let schemaReady = null;
  const ensureSchema = () => {
    schemaReady ??= (async () => {
      try {
        const response = await junctura.request(`/v2/data-schemas/${WS_UNIT_DOCUMENTS_COLLECTION}`, {
          method: "PUT",
          json: WS_UNIT_DOCUMENTS_SCHEMA,
        });
        await response.body?.cancel();
      } catch {
        throw unavailable("the unit document schema could not be registered");
      }
    })().catch(error => {
      schemaReady = null;
      throw error;
    });
    return schemaReady;
  };

  /** Exchange plus delegated identity check: the caller must be exactly the verified subject on the selected unit. */
  async function authorize(caller) {
    const bearer = await exchangeBearer(junctura, caller.token);
    const identity = await delegatedJson(fetcher, base, bearer, "/v1/identity");
    if (identity.status === 401) throw new DocumentServiceError(401, "unauthorized");
    if (identity.status === 403) throw new DocumentServiceError(403, "forbidden");
    if (identity.status !== 200 || !isVerifiedIdentity(identity.body)) {
      throw unavailable("the delegated identity is not a verified identity");
    }
    if (identity.body.tenantId !== expectedTenant || identity.body.subject !== caller.subject
      || identity.body.units.length !== 1 || identity.body.units[0] !== caller.staff.facility) {
      throw new DocumentServiceError(403, "forbidden");
    }
    return bearer;
  }

  async function appCall(path, options, what) {
    try {
      return await junctura.request(path, options);
    } catch (error) {
      throw mapUpstreamError(error, what);
    }
  }

  async function appJson(path, options, what) {
    const response = await appCall(path, options, what);
    let body;
    try {
      body = await response.json();
    } catch (error) {
      throw unavailable(`the ${what} answer is not JSON`, error);
    }
    return body;
  }

  /** One filtered page of the document metadata collection. */
  async function dataPage(params) {
    const page = await appJson(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}?${params}`, undefined, "listing the unit documents");
    if (!Array.isArray(page?.items) || !(page.nextCursor === null || matches(CURSOR, page.nextCursor))) {
      throw unavailable("the unit document list is not a usable page");
    }
    return page;
  }

  async function createRecord(data, idempotencyKey) {
    return appJson(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}`, {
      method: "POST",
      json: { data },
      idempotencyKey,
    }, "creating the unit document record");
  }

  /** Read one document record with the backend credential; an unknown or malformed id is not found. */
  async function readRecord(id) {
    const response = await appCall(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}/${id}`, undefined, "reading the unit document record");
    let body;
    try {
      body = await response.json();
    } catch (error) {
      throw unavailable("the unit document record is not JSON", error);
    }
    const document = documentOf(body);
    if (!document) throw unavailable("the unit document record is not usable");
    return { record: body, document, etag: response.headers.get("etag") };
  }

  /** Replace one record under its current ETag; a lost race is re-read once. */
  async function patchRecord(id, update) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await readRecord(id);
      const next = update(current.document, current.record.data);
      if (next === null) return current;
      if (!current.etag || !/^"[^"]+"$/u.test(current.etag)) throw unavailable("the unit document record carries no usable ETag");
      let patched;
      try {
        patched = await appCall(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}/${id}`, {
          method: "PATCH",
          json: { data: next },
          ifMatch: current.etag,
        }, "updating the unit document record");
      } catch (error) {
        if (error instanceof DocumentServiceError && error.status === 412) {
          if (attempt === 0) continue;
          throw new DocumentServiceError(409, "conflict");
        }
        throw error;
      }
      let body;
      try {
        body = await patched.json();
      } catch (error) {
        throw unavailable("the updated unit document record is not JSON", error);
      }
      const document = documentOf(body);
      if (!document) throw unavailable("the updated unit document record is not usable");
      return { record: body, document, etag: patched.headers.get("etag") };
    }
    throw new DocumentServiceError(409, "conflict");
  }

  /** The multipart object body: one binary file part and the owned metadata-record link. */
  const objectForm = (bytes, recordId) => {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "application/octet-stream" }), "file");
    form.append("recordRef", new Blob([JSON.stringify({ collection: WS_UNIT_DOCUMENTS_COLLECTION, id: recordId })], { type: "application/json" }), "recordRef");
    return form;
  };

  /** Upload the bytes as the enrolled backend; a staging conflict retries once with a fresh object key. */
  async function uploadObject(objectId, recordId, bytes, idempotencyKey) {
    const attempt = key => appJson(`/v2/objects/${objectId}`, {
      method: "PUT",
      body: objectForm(bytes, recordId),
      idempotencyKey: key,
    }, "uploading the unit document bytes");
    try {
      return await attempt(idempotencyKey);
    } catch (error) {
      if (error instanceof DocumentServiceError && error.status === 409 && error.code === "staging_conflict") {
        return attempt(uuidKey(`${idempotencyKey}:staging-conflict`));
      }
      throw error;
    }
  }

  /** Move a published metadata record to available after a clean scan; a replay may already be available. */
  async function markAvailable(id, expectedUnit) {
    const outcome = await patchRecord(id, (document, data) => {
      if (document.unit !== expectedUnit) throw unavailable("the unit document record changed owner");
      if (document.state === "available") return null;
      if (document.state !== "pending") throw new DocumentServiceError(409, "conflict");
      return { ...data, state: "available" };
    });
    return outcome.document;
  }

  /** The participant-authorized case link: only a case the caller may read becomes a document link. */
  async function caseLinkOf(bearer, caseId) {
    const found = await delegatedJson(fetcher, base, bearer, `/v1/workflows/executions?caseId=${caseId}&limit=1`);
    mapUpstreamStatus(found.status, found.body?.error, "looking up the linked case");
    const items = found.body?.items;
    if (!Array.isArray(items)) throw unavailable("the delegated case lookup is not a page");
    if (items.length === 0) throw new DocumentServiceError(404, "not_found");
    const [item] = items;
    if (items.length !== 1 || item?.caseId !== caseId || !matches(ENGINE_ID, item.id)) {
      throw unavailable("the delegated case lookup returned a different case");
    }
    return { caseId, executionId: item.id };
  }

  /** One label-normalized page over the paged document records, with the filter bound into the cursor. */
  async function filteredPage({ caller, unit, shared, label, limit, cursor }) {
    const signature = filterSignature({ v: 1, unit, shared, label });
    let state = { f: signature, c: null, s: 0 };
    if (cursor !== null) {
      let decoded;
      try {
        decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
      } catch {
        throw invalidInput();
      }
      if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)
        || decoded.f !== signature
        || !(decoded.c === null || (typeof decoded.c === "string" && matches(CURSOR, decoded.c)))
        || !Number.isInteger(decoded.s) || decoded.s < 0 || decoded.s > PAGE_FETCH_LIMIT) {
        throw invalidInput();
      }
      state = decoded;
    }

    const items = [];
    let pageCursor = state.c;
    let skip = state.s;
    let done = false;
    for (let fetched = 0; fetched < MAX_UPSTREAM_PAGES; fetched++) {
      const params = new URLSearchParams({ limit: String(PAGE_FETCH_LIMIT), order: "desc" });
      params.set(shared ? "where[sharedUnit]" : "where[unit]", `eq:${JSON.stringify(unit)}`);
      params.set("where[state]", 'eq:"available"');
      if (pageCursor) params.set("cursor", pageCursor);
      const page = await dataPage(params);
      const visible = page.items
        .map(documentOf)
        .filter(Boolean)
        .filter(document => shared ? document.sharedUnit === unit : document.unit === unit)
        .filter(document => label === null || document.labels.includes(label));
      const nextPage = page.nextCursor;
      if (skip >= visible.length) {
        skip -= visible.length;
        if (nextPage) { pageCursor = nextPage; continue; }
        done = true;
        break;
      }
      let index = skip;
      skip = 0;
      while (index < visible.length && items.length < limit) {
        items.push(publicDocumentOf(visible[index], caller.staff.facility));
        index += 1;
      }
      if (items.length >= limit) {
        if (index < visible.length) {
          return { items, nextCursor: encodeCursor({ f: signature, c: pageCursor, s: index }) };
        }
        if (nextPage) {
          pageCursor = nextPage;
          skip = 0;
          continue;
        }
        done = true;
        break;
      }
      if (nextPage) { pageCursor = nextPage; continue; }
      done = true;
      break;
    }
    if (!done) return { items, nextCursor: encodeCursor({ f: signature, c: pageCursor, s: skip }) };
    return { items, nextCursor: null };
  }

  /** Validate one labels array: 0..10 unique labels in the DX-OS object-tag vocabulary. */
  function labelsOf(value) {
    if (!Array.isArray(value) || value.length > MAX_LABELS) throw invalidInput();
    if (!value.every(label => matches(LABEL, label))) throw invalidInput();
    const unique = [...new Set(value)];
    if (unique.length !== value.length) throw invalidInput();
    return unique;
  }

  /** A share target must be an installed unit of the mounted pack and never the owner itself. */
  function shareTargetOf(value, owner) {
    if (value === null) return null;
    if (!matches(UNIT, value) || value === owner) throw invalidInput();
    if (installedUnits.size > 0 && !installedUnits.has(value)) throw invalidInput();
    return value;
  }

  return Object.freeze({
    /** One page of the caller's unit documents, or of documents explicitly shared with that unit. */
    async list(caller, url) {
      if (!caller?.staff || !matches(UNIT, caller.staff.facility)) throw invalidInput();
      const { limit, cursor, label, shared } = listParams(url);
      await authorize(caller);
      await ensureSchema();
      return filteredPage({ caller, unit: caller.staff.facility, shared, label, limit, cursor });
    },

    /**
     * Upload one document: the metadata record is created pending with its own
     * object id, the object is uploaded with a recordRef to that record, and
     * only a clean scan moves the record to available. A pending or rejected
     * record never appears in a list. Retrying with the same Idempotency-Key
     * and bytes replays the record and object upload.
     */
    async upload(caller, { name, mediaType, bytes, labels = [], caseId = null, idempotencyKey = null }) {
      if (!caller?.staff || !matches(UNIT, caller.staff.facility)) throw invalidInput();
      if (!within(name, DOCUMENT_NAME) || !controlFree(name)) throw invalidInput();
      if (!within(mediaType, DOCUMENT_MEDIA) || !controlFree(mediaType)) throw invalidInput();
      if (!FILE_TYPES.has(mediaType)) throw new DocumentServiceError(415, "unsupported_type");
      if (!Buffer.isBuffer(bytes) || bytes.length < 1) throw invalidInput();
      if (bytes.length > MAX_FILE_BYTES) throw new DocumentServiceError(413, "too_large");
      const normalizedLabels = labelsOf(labels);
      if (caseId !== null && !matches(UUID, caseId)) throw invalidInput();
      if (idempotencyKey !== null && !matches(UUID, idempotencyKey)) throw invalidInput();
      const displayName = displayNameOf(caller.staff);
      if (!displayName) throw new DocumentServiceError(403, "forbidden");
      const key = idempotencyKey ?? randomUUID();
      const bearer = await authorize(caller);
      const link = caseId === null ? null : await caseLinkOf(bearer, caseId);
      await ensureSchema();
      const pending = {
        unit: caller.staff.facility,
        state: "pending",
        name,
        mediaType,
        size: bytes.length,
        objectId: uuidKey(`unit-document-object:${key}`),
        labels: normalizedLabels,
        ...(link === null ? {} : { linkedCaseId: link.caseId, linkedExecutionId: link.executionId }),
        uploadedBy: { displayName, unit: caller.staff.facility },
      };
      const created = await createRecord(pending, key);
      const document = documentOf(created);
      if (!document || document.unit !== caller.staff.facility) throw unavailable("the created unit document record is not usable");
      let upload;
      try {
        upload = await uploadObject(document.objectId, document.id, bytes, uuidKey(`unit-document-object-upload:${key}`));
      } catch (error) {
        if (error instanceof DocumentServiceError && error.status === 422 && error.code === "malware_detected") {
          await patchRecord(document.id, (current, data) => current.state === "rejected" ? null : { ...data, state: "rejected" }).catch(() => {});
        }
        throw error;
      }
      if (upload?.id !== document.objectId || upload?.size !== bytes.length) {
        throw unavailable("the object store receipt does not match the unit document");
      }
      const available = await markAvailable(document.id, caller.staff.facility);
      return publicDocumentOf(available, caller.staff.facility);
    },

    /** One document record of the owning unit or of a unit it is explicitly shared with. */
    async detail(caller, documentId) {
      if (!caller?.staff || !matches(UNIT, caller.staff.facility) || !matches(UUID, documentId)) throw invalidInput();
      await authorize(caller);
      await ensureSchema();
      const { document } = await readRecord(documentId);
      if (!visibleTo(document, caller.staff.facility)) throw new DocumentServiceError(404, "not_found");
      return publicDocumentOf(document, caller.staff.facility);
    },

    /** Edit labels or the one explicit share target; only the owning unit may write. */
    async update(caller, documentId, input) {
      if (!caller?.staff || !matches(UNIT, caller.staff.facility) || !matches(UUID, documentId)) throw invalidInput();
      if (input === null || typeof input !== "object" || Array.isArray(input)) throw invalidInput();
      const keys = Object.keys(input);
      if (keys.length === 0 || keys.some(key => key !== "labels" && key !== "sharedUnit")) throw invalidInput();
      const labels = Object.hasOwn(input, "labels") ? labelsOf(input.labels) : null;
      if (Object.hasOwn(input, "sharedUnit") && !(input.sharedUnit === null || typeof input.sharedUnit === "string")) throw invalidInput();
      await authorize(caller);
      await ensureSchema();
      const current = await readRecord(documentId);
      if (current.document.unit !== caller.staff.facility) {
        if (current.document.sharedUnit === caller.staff.facility) throw new DocumentServiceError(403, "forbidden");
        throw new DocumentServiceError(404, "not_found");
      }
      if (current.document.state !== "available") throw new DocumentServiceError(409, "conflict");
      const sharedUnit = Object.hasOwn(input, "sharedUnit")
        ? shareTargetOf(input.sharedUnit, current.document.unit)
        : undefined;
      const outcome = await patchRecord(documentId, (document, data) => {
        if (document.unit !== caller.staff.facility) {
          if (document.sharedUnit === caller.staff.facility) throw new DocumentServiceError(403, "forbidden");
          throw new DocumentServiceError(404, "not_found");
        }
        if (document.state !== "available") throw new DocumentServiceError(409, "conflict");
        const next = { ...data, ...(labels !== null ? { labels } : {}) };
        if (sharedUnit !== undefined) {
          if (sharedUnit === null) delete next.sharedUnit;
          else next.sharedUnit = sharedUnit;
        }
        return next;
      });
      return publicDocumentOf(outcome.document, caller.staff.facility);
    },

    /** The bytes of one available document visible to the caller's unit. */
    async readFile(caller, documentId) {
      if (!caller?.staff || !matches(UNIT, caller.staff.facility) || !matches(UUID, documentId)) throw invalidInput();
      await authorize(caller);
      await ensureSchema();
      const { document } = await readRecord(documentId);
      if (!visibleTo(document, caller.staff.facility) || document.state !== "available") {
        throw new DocumentServiceError(404, "not_found");
      }
      const response = await appCall(`/v2/objects/${document.objectId}`, undefined, "reading the unit document bytes");
      let bytes;
      try {
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw unavailable("the unit document bytes could not be read", error);
      }
      return { name: document.name, mediaType: document.mediaType, bytes };
    },
  });
}
