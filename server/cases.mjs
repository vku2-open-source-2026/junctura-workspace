// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// DX-OS workflows are the case records. The app credential exchanges the
// caller's token and reads pack configuration. Case requests use the
// delegated bearer under the same caller, tenant, and unit. The app-owned
// case timeline (ws_case_notes, ws_case_files and /v2/objects) uses the
// enrolled backend credential after that participant lookup: DX-OS scopes
// user-bearer data by unit, so a record written by one participant unit would
// be invisible to the other participant unit of the same case.
import { createHash, randomUUID } from "node:crypto";
import { isVerifiedIdentity } from "./staff.mjs";
import { readOperationsSummary } from "./operations.mjs";
import { packContentHash, readActiveSelection, readInstalledPack } from "./pack-lifecycle.mjs";

/** App-owned DX-OS collections of one case: notes and attachment metadata. */
export const WS_CASE_NOTES_COLLECTION = "ws_case_notes";
export const WS_CASE_FILES_COLLECTION = "ws_case_files";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ENGINE_ID = /^[A-Za-z0-9:_-]{1,128}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const RECORD_TYPE = /^[a-z][a-z0-9-]{0,62}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;
const CASE_STATUSES = new Set(["running", "completed", "cancelled"]);
const CREATE_KEYS = new Set(["recordType", "receiverUnit", "subject", "urgency", "input"]);
const LIST_KEYS = new Set(["limit", "cursor", "status", "recordType"]);

const SUBJECT = { min: 1, max: 255 };
const URGENCY = { min: 1, max: 32 };
const DISPLAY_NAME = { min: 1, max: 120 };
const NOTE_TEXT = { min: 1, max: 1000 };
const FILE_NAME = { min: 1, max: 120 };
const FILE_MEDIA = { min: 1, max: 127 };
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const FILE_STATES = new Set(["pending", "available", "rejected"]);
const FILE_NAME_CONTROL = /[\u0000-\u001f\u007f]/u;
const DELEGATED_TIMEOUT = 10_000;
const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;
const MAX_HISTORY_FIELDS = 32;
const MAX_HISTORY_TEXT = 2000;
const MAX_HISTORY_DETAIL_BYTES = 8192;
const SEARCH_QUERY = { min: 1, max: 256 };
// A search scans at most this many participant-scoped execution pages in one
// request; when the cap is reached the cursor continues from the last page.
const MAX_SEARCH_PAGES = 20;
// The authorized execution records read for the summary metadata, per page,
// in flight at once — a bounded concurrent read, never one request per item
// in flight.
const METADATA_CONCURRENCY = 8;

/** Case- and diacritic-insensitive text used by the case search. */
const foldSearch = value => value
  .normalize("NFD")
  .replace(/\p{Diacritic}/gu, "")
  .replace(/đ/gu, "d")
  .replace(/Đ/gu, "D")
  .toLocaleLowerCase("vi");
const searchSignature = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString("base64url");

/** Service failure with the HTTP status and Workspace error code to answer with. */
export class CaseServiceError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "CaseServiceError";
    this.status = status;
    this.code = code;
  }
}

const invalidInput = () => new CaseServiceError(400, "invalid_input");
const unavailable = (message, cause, stage) => {
  const error = new CaseServiceError(503, "junctura_unavailable");
  if (message) error.message = message;
  if (cause !== undefined) error.cause = cause;
  if (stage) error.stage = stage;
  return error;
};

const within = (value, { min, max }) => typeof value === "string" && [...value].length >= min && [...value].length <= max;
const isText = value => typeof value === "string" && value.length > 0;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);
const isDateTime = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const validCursor = value => value === null || matches(CURSOR, value);
const displayNameOf = staff => {
  const name = [...String(staff.displayName)].slice(0, DISPLAY_NAME.max).join("");
  return isText(name) && name.isWellFormed() ? name : null;
};
const controlFree = value => typeof value === "string" && value.isWellFormed() && !FILE_NAME_CONTROL.test(value);
const uuidKey = seed => {
  const bytes = createHash("sha256").update(seed).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.subarray(0, 16).toString("hex").replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
};

/** The documented ws_case_notes collection schema. */
export const WS_CASE_NOTES_SCHEMA = Object.freeze({
  schema: Object.freeze({
    type: "object",
    // Records written by accepted task completion may predate this schema;
    // they stay valid, and the reader below hides the ones without the
    // generated note shape.
    required: [],
    properties: {
      caseId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
      executionId: { type: "string", minLength: 1, maxLength: 128 },
      text: { type: "string", minLength: NOTE_TEXT.min, maxLength: NOTE_TEXT.max },
      author: {
        type: "object",
        required: ["displayName", "unit"],
        properties: {
          displayName: { type: "string", minLength: DISPLAY_NAME.min, maxLength: DISPLAY_NAME.max },
          unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
        },
      },
    },
  }),
  indexed: ["caseId", "executionId"],
  uniqueKey: null,
  searchable: [],
  sensitive: [],
});

/** The documented ws_case_files collection schema: metadata only, the bytes live in /v2/objects. */
export const WS_CASE_FILES_SCHEMA = Object.freeze({
  schema: Object.freeze({
    type: "object",
    // Same compatibility rule as ws_case_notes: older task-completion records
    // validate, while only the generated, clean shape is ever listed.
    required: [],
    properties: {
      caseId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
      executionId: { type: "string", minLength: 1, maxLength: 128 },
      state: { type: "string", enum: [...FILE_STATES] },
      name: { type: "string", minLength: FILE_NAME.min, maxLength: FILE_NAME.max },
      mediaType: { type: "string", minLength: FILE_MEDIA.min, maxLength: FILE_MEDIA.max },
      size: { type: "integer", minimum: 1, maximum: MAX_FILE_BYTES },
      objectId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$" },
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
  indexed: ["caseId", "executionId", "state"],
  uniqueKey: null,
  searchable: [],
  sensitive: [],
});

/**
 * Maps one delegated/SDK failure to the Workspace answer, keeping the core's
 * authorization verdicts (401 expired or invalid bearer, 403 missing or
 * revoked application assignment) instead of hiding them behind a 503, and
 * translating the reused-key 422 to the Workspace code. A 409
 * `execution_pending_reconciliation` is retryable under the same request key,
 * so it surfaces as 503 like every other unknown outcome.
 */
function mapUpstreamError(error, what) {
  if (error instanceof CaseServiceError) return error;
  if (error?.name === "JuncturaError") {
    if (error.status === 400) return invalidInput();
    if (error.status === 401) return new CaseServiceError(401, "unauthorized");
    if (error.status === 403) return new CaseServiceError(403, "forbidden");
    if (error.status === 404) return new CaseServiceError(404, "not_found");
    if (error.status === 409 && error.code === "idempotency_conflict") return new CaseServiceError(409, "idempotency_conflict");
    if (error.status === 409 && error.code === "staging_conflict") return new CaseServiceError(409, "staging_conflict");
    if (error.status === 412) return new CaseServiceError(412, "precondition_failed");
    if (error.status === 413) return new CaseServiceError(413, "too_large");
    if (error.status === 415) return new CaseServiceError(415, "unsupported_type");
    if (error.status === 422 && error.code === "idempotency_key_reused") return new CaseServiceError(422, "idempotency_key_reused");
    if (error.status === 422 && error.code === "malware_detected") return new CaseServiceError(422, "malware_detected");
  }
  return unavailable(`${what}: ${error?.message ?? "upstream unreadable"}`, error);
}

/** Maps one answered delegated call: 200/201 pass, anything else fails closed. */
function mapUpstreamStatus(status, code, what) {
  if (status === 200 || status === 201) return;
  throw mapUpstreamError(Object.assign(new Error(`HTTP ${status}${code ? ` ${code}` : ""}`), { name: "JuncturaError", status, code }), what);
}

/** One stored case note, or a fail-closed service error when the record is not the generated shape. */
function noteOf(record, caseId, executionId) {
  const data = record?.data;
  const author = data?.author;
  if (!matches(UUID, record?.id) || !data || data.caseId !== caseId || data.executionId !== executionId
    || !within(data.text, NOTE_TEXT) || !data.text.isWellFormed()
    || !author || !within(author.displayName, DISPLAY_NAME) || !author.displayName.isWellFormed()
    || !matches(UNIT, author.unit) || !isDateTime(record.created_at)) {
    throw unavailable("a case note is not a usable record");
  }
  return {
    id: record.id,
    caseId,
    executionId,
    text: data.text,
    author: { displayName: author.displayName, unit: author.unit },
    createdAt: record.created_at,
  };
}

/** One stored attachment metadata record, or a fail-closed service error. */
function fileRecordOf(record, caseId, executionId) {
  const data = record?.data;
  const uploadedBy = data?.uploadedBy;
  if (!matches(UUID, record?.id) || !data || data.caseId !== caseId || data.executionId !== executionId
    || !FILE_STATES.has(data.state) || !within(data.name, FILE_NAME) || !controlFree(data.name)
    || !within(data.mediaType, FILE_MEDIA) || !controlFree(data.mediaType)
    || !Number.isInteger(data.size) || data.size < 1 || data.size > MAX_FILE_BYTES
    || !matches(UUID, data.objectId)
    || !uploadedBy || !within(uploadedBy.displayName, DISPLAY_NAME) || !uploadedBy.displayName.isWellFormed()
    || !matches(UNIT, uploadedBy.unit) || !isDateTime(record.created_at)) {
    throw unavailable("a case file record is not a usable record");
  }
  return {
    id: record.id,
    caseId,
    executionId,
    state: data.state,
    name: data.name,
    mediaType: data.mediaType,
    size: data.size,
    objectId: data.objectId,
    uploadedBy: { displayName: uploadedBy.displayName, unit: uploadedBy.unit },
    uploadedAt: record.created_at,
  };
}

const publicFileOf = ({ id, caseId, name, mediaType, size, uploadedBy, uploadedAt }) =>
  ({ id, caseId, name, mediaType, size, uploadedBy, uploadedAt });

/** The paging parameters of the case timeline lists: only the unit selector, limit and cursor. */
function pageParams(url) {
  for (const key of url.searchParams.keys()) {
    if (!["unit", "limit", "cursor"].includes(key) || url.searchParams.getAll(key).length !== 1) throw invalidInput();
  }
  const params = new URLSearchParams();
  const limit = url.searchParams.get("limit") ?? String(DEFAULT_PAGE_LIMIT);
  if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_PAGE_LIMIT) throw invalidInput();
  params.set("limit", String(Number(limit)));
  params.set("order", "desc");
  const cursor = url.searchParams.get("cursor");
  if (cursor !== null) {
    if (!matches(CURSOR, cursor)) throw invalidInput();
    params.set("cursor", cursor);
  }
  return params;
}

/** The gateway base URL: validated once at startup, never from request input. */
function gatewayBase(juncturaUrl) {
  let url;
  try {
    url = new URL(juncturaUrl);
  } catch (error) {
    throw unavailable("JUNCTURA_URL must be a valid URL", error);
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw unavailable("JUNCTURA_URL must be a gateway origin");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw unavailable("JUNCTURA_URL must use HTTPS or loopback HTTP");
  }
  return url.origin;
}

/** Exchanges the caller's verified bearer for a short-lived delegated bearer, using the app credential of the SDK. */
async function exchangeBearer(junctura, subjectToken) {
  let response;
  try {
    response = await junctura.request("/v1/token-exchange", { method: "POST", json: { subjectToken } });
  } catch (error) {
    const mapped = mapUpstreamError(error, "exchanging the delegated bearer");
    if (mapped.status === 503) mapped.stage = "delegated-token-exchange";
    throw mapped;
  }
  const body = await response.json().catch(() => null);
  const accessToken = body?.access_token;
  if (!matches(/^[A-Za-z0-9._~-]+$/, accessToken) || accessToken === subjectToken ||
    typeof body.token_type !== "string" || body.token_type.toLowerCase() !== "bearer") {
    throw unavailable("the token exchange did not return a usable delegated bearer", undefined, "delegated-token-exchange");
  }
  return accessToken;
}

/**
 * One delegated call: fetch with the delegated bearer, no redirects, a timeout,
 * a validated versioned URL. `json` is serialized. The raw response is returned
 * so the caller can keep its status and headers.
 */
async function delegatedResponse(fetcher, base, bearer, path, { method = "GET", json, body, headers = {}, idempotencyKey } = {}) {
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
      method,
      headers: {
        authorization: `Bearer ${bearer}`,
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : body !== undefined ? { body } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
    });
  } catch (error) {
    throw unavailable(`the delegated call ${method} ${path} did not answer`, error);
  }
  return response;
}

/** The JSON answer of one delegated call, with the response headers for ETag preconditions. */
async function delegatedJson(fetcher, base, bearer, path, options) {
  const response = await delegatedResponse(fetcher, base, bearer, path, options);
  const body = await response.json().catch(() => null);
  return { status: response.status, body, headers: response.headers };
}

/**
 * The delegated identity must be the verified caller: the exact verified user
 * subject of the session and the single selected staff unit, under the
 * expected tenant. Everything else fails closed before any case call.
 */
async function delegatedAuthority(call, expectedTenant, bearer, caller) {
  const { status, body } = await call(bearer, "/v1/identity");
  if (status === 401) throw new CaseServiceError(401, "unauthorized");
  if (status === 403) throw new CaseServiceError(403, "forbidden");
  if (status !== 200 || !isVerifiedIdentity(body)) {
    throw unavailable("the delegated identity is not a verified identity", undefined, "delegated-identity");
  }
  if (body.tenantId !== expectedTenant || body.subject !== caller.subject ||
    body.units.length !== 1 || body.units[0] !== caller.staff.facility) {
    throw new CaseServiceError(403, "forbidden");
  }
  return body;
}

// ---------------------------------------------------------------- pack resolution

const unitListOf = pack => (Array.isArray(pack?.units?.units) ? pack.units.units : []);

const unitMapOf = pack => {
  const units = new Map();
  for (const unit of unitListOf(pack)) {
    if (unit && isText(unit.id) && UNIT.test(unit.id) && isText(unit.unitType)) units.set(unit.id, unit);
  }
  return units;
};

const workflowOfRecordType = (pack, recordTypeId) =>
  pack?.manifest?.workflows?.find(workflow => workflow.recordType === recordTypeId) ?? null;

const workflowOfKey = (pack, key) => pack?.manifest?.workflows?.find(workflow => workflow.id === key) ?? null;

/** The completion form stores clean file object IDs in the slots declared as files. */
function historyFormOf(output, step) {
  const input = output?.form;
  if (input === null || typeof input !== "object" || Array.isArray(input)) return {};
  const fileFields = new Set(step?.form?.fields.filter(field => field.type === "file").map(field => field.id));
  const form = Object.create(null);
  const files = [];
  let remaining = MAX_HISTORY_DETAIL_BYTES - Buffer.byteLength('{"form":{},"files":[]}');
  for (const fieldId of Object.keys(input).slice(0, MAX_HISTORY_FIELDS)) {
    if (!matches(ENGINE_ID, fieldId)) continue;
    const value = input[fieldId];
    if (fileFields.has(fieldId)) {
      if (!matches(UUID, value)) continue;
      const file = { fieldId, objectId: value };
      const size = Buffer.byteLength(JSON.stringify(file)) + 1;
      if (size > remaining) continue;
      remaining -= size;
      files.push(file);
    } else if (Number.isFinite(value) ||
      (typeof value === "string" && value.length <= MAX_HISTORY_TEXT * 2 && value.isWellFormed() &&
        within(value, { min: 0, max: MAX_HISTORY_TEXT }))) {
      const size = Buffer.byteLength(JSON.stringify([fieldId, value]));
      if (size > remaining) continue;
      remaining -= size;
      form[fieldId] = value;
    }
  }
  return {
    ...(Object.keys(form).length ? { form } : {}),
    ...(files.length ? { files } : {}),
  };
}

const recordTypeNameOf = (pack, recordTypeId) =>
  pack?.manifest?.recordTypes?.find(recordType => recordType.id === recordTypeId)?.name ?? null;

const unitNameOf = (pack, unitId) =>
  pack?.units?.units?.find(unit => unit?.id === unitId)?.name ?? unitId;

/** The role groups verified for exactly the selected unit (`/{unit}/{group}` paths). */
const openGroupPath = (workflow, unit) => `/${unit}/${workflow.open.role}`;

const senderAllowed = (workflow, sender, groups) =>
  workflow.senderUnitTypes.includes(sender.unitType) &&
  (workflow.open.unitTypes ?? workflow.senderUnitTypes).includes(sender.unitType) &&
  groups.includes(openGroupPath(workflow, sender.id));

const formFieldOf = field => ({
  id: field.id,
  label: field.label,
  type: field.type,
  ...(field.required === true ? { required: true } : {}),
  ...(Array.isArray(field.options) ? { options: field.options } : {}),
});

/**
 * The one installed pack record of the active selection (app-owned
 * configuration, read with the backend credential through the lifecycle
 * reader): the selection must name exactly the mounted pack, version and
 * content hash, and the recorded install must be complete (`available`) —
 * anything else is a deployment fault and fails closed instead of starting a
 * case on a guessed definition or an unmounted pack.
 */
async function activePackRecord(junctura, pack, mountedHash) {
  let pointer;
  try {
    pointer = await readActiveSelection(junctura);
  } catch (error) {
    throw unavailable("the active pack selection could not be read", error, "pack-selection-read");
  }
  if (!pointer || pointer.packId !== pack.manifest.id ||
    pointer.version !== pack.manifest.version || pointer.contentHash !== mountedHash) {
    throw unavailable(`the mounted pack ${pack.manifest.id} ${pack.manifest.version} is not the active selection`, undefined, "pack-selection-mismatch");
  }
  let installed;
  try {
    installed = await readInstalledPack(junctura, pointer);
  } catch (error) {
    throw unavailable("the installed pack could not be read", error, "pack-install-read");
  }
  if (installed?.status !== "available" || installed.contentHash !== mountedHash) {
    throw unavailable(`the selected pack ${pack.manifest.id} ${pack.manifest.version} is not a complete install`, undefined, "pack-install-incomplete");
  }
  return installed;
}

const installedUnitIdsOf = record =>
  new Set((Array.isArray(record?.directory?.units) ? record.directory.units : []).filter(id => isText(id)));

const definitionIdOf = (record, workflowId) => {
  const entries = (Array.isArray(record?.definitions) ? record.definitions : [])
    .filter(definition => definition?.workflow === workflowId);
  const [entry] = entries;
  return entries.length === 1 && entry.key === workflowId && matches(ENGINE_ID, entry.definitionId) ? entry.definitionId : null;
};

/**
 * The per-step participant overrides of one opening: every step runs on the
 * default routing receiver (the submitted receiver unit) unless the step's
 * unit types exclude that unit's type — then the sending unit takes the step
 * when its own unit type admits it, and a step neither unit can serve is
 * invalid input.
 */
function taskUnitsFor(workflow, sender, receiver) {
  if (!receiver || receiver.id === sender.id || !workflow.receiverUnitTypes.includes(receiver.unitType)) return null;
  const overrides = {};
  for (const step of workflow.steps) {
    if (step.unitTypes.includes(receiver.unitType)) continue;
    if (!step.unitTypes.includes(sender.unitType)) return null;
    overrides[step.id] = sender.id;
  }
  return overrides;
}

/**
 * Validates the submitted open-form values against the pack's open form and
 * returns the cleaned wire form: required fields must be present and
 * nonempty, select values must be one of the declared options, number and
 * date values must be primitive-shaped, and optional blanks are left out.
 */
function validateFormInput(workflow, input) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw invalidInput();
  const fields = Array.isArray(workflow.open?.form?.fields) ? workflow.open.form.fields : [];
  const byId = new Map(fields.map(field => [field.id, field]));
  for (const [key, value] of Object.entries(input)) {
    if (!byId.has(key) || typeof value !== "string" || !value.isWellFormed() || byId.get(key).type === "file") throw invalidInput();
  }
  const values = {};
  for (const field of fields) {
    const raw = typeof input[field.id] === "string" ? input[field.id] : undefined;
    if (field.required === true && !(raw !== undefined && raw.trim().length > 0)) throw invalidInput();
    if (raw === undefined || raw.trim().length === 0) continue;
    if (field.type === "select") {
      if (!Array.isArray(field.options) || !field.options.includes(raw)) throw invalidInput();
    } else if (field.type === "number") {
      if (!/^-?\d+(?:\.\d+)?$/.test(raw) || !Number.isFinite(Number(raw))) throw invalidInput();
    } else if (field.type === "date") {
      const date = new Date(raw + "T00:00:00Z");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== raw) throw invalidInput();
    }
    values[field.id] = raw;
  }
  return values;
}

/** The validated metadata wrapper the delegated start body carries in `input`. */
function metadataOf(subject, urgency, staff) {
  return {
    subject,
    ...(urgency !== undefined ? { urgency } : {}),
    openedBy: { displayName: staff.displayName, unit: staff.facility },
  };
}

/** The server-generated metadata read back from an authorized execution record; null when absent or not the generated shape. */
function metadataFromInput(input, senderUnit) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return null;
  const { subject, urgency, openedBy, form } = input;
  if (!within(subject, SUBJECT) || (urgency !== undefined && !within(urgency, URGENCY))) return null;
  if (openedBy === null || typeof openedBy !== "object" || Array.isArray(openedBy) ||
    !within(openedBy.displayName, DISPLAY_NAME) || openedBy.unit !== senderUnit) return null;
  if (form === null || typeof form !== "object" || Array.isArray(form)) return null;
  if (!Object.values(form).every(value => typeof value === "string")) return null;
  return {
    subject,
    ...(urgency !== undefined ? { urgency } : {}),
    openedBy: { displayName: openedBy.displayName, unit: openedBy.unit },
    form,
  };
}

/**
 * The execution summary of one delegated list item: the authoritative status
 * and durable time fields plus the pack record type. The scoped list carries
 * no input, so the subject/urgency metadata is joined by the caller of this
 * function from the authorized execution records. Items whose definition key
 * the installed pack does not declare are not presented (null); a malformed
 * item fails closed.
 */
function summaryOf(pack, item, at) {
  const caseId = item?.caseId;
  const executionId = item?.id;
  const key = item?.definition?.key;
  const status = item?.status;
  if (!isText(key)) throw unavailable("a delegated execution item has no workflow key");
  const workflow = workflowOfKey(pack, key);
  if (!workflow) return null;
  if (!matches(UUID, caseId) || !matches(ENGINE_ID, executionId) ||
    !CASE_STATUSES.has(status) ||
    !matches(UNIT, item?.senderUnit) || !matches(UNIT, item?.receiverUnit) ||
    !isDateTime(item?.startedAt) || !isDateTime(item?.updatedAt) ||
    !(item.dueAt === null || isDateTime(item.dueAt))) {
    throw unavailable("a delegated execution item is not a usable execution record");
  }
  const dueAt = item.dueAt;
  const dueTime = dueAt === null ? NaN : Date.parse(dueAt);
  return {
    caseId,
    executionId,
    recordType: workflow.recordType,
    status,
    senderUnit: item.senderUnit,
    receiverUnit: item.receiverUnit,
    dueAt,
    overdue: status === "running" && Number.isFinite(dueTime) && dueTime < at,
    createdAt: item.startedAt,
    updatedAt: item.updatedAt,
  };
}

/** Validates the delegated start receipt (the assertion subset the slice relies on). */
function receiptOf(body, definitionId, senderUnit) {
  const caseId = body?.caseId;
  const executionId = body?.id;
  const dueAt = body?.dueAt;
  const status = body?.status;
  const metadata = metadataFromInput(body?.input, senderUnit);
  if (!matches(UUID, caseId) || !matches(ENGINE_ID, executionId) || body.definitionId !== definitionId ||
    !isDateTime(dueAt) || !CASE_STATUSES.has(status) || !metadata) {
    throw unavailable("the delegated start receipt is not a usable execution record");
  }
  return { caseId, executionId, dueAt, status, metadata };
}

/** The authorized, pack-driven open options of the caller's verified unit. */
export function createCaseService({ junctura, juncturaUrl, expectedTenant, pack, now = () => new Date(), fetcher = fetch }) {
  if (typeof juncturaUrl !== "string" || !juncturaUrl) throw unavailable("JUNCTURA_URL is required for the delegated case calls");
  const base = gatewayBase(juncturaUrl);
  if (!isText(expectedTenant)) throw unavailable("JUNCTURA_TENANT is required for the delegated identity check");
  const mountedHash = packContentHash(pack);
  const units = unitMapOf(pack);
  const call = (bearer, path, options) => delegatedJson(fetcher, base, bearer, path, options);

  /** Exchange plus delegated identity check for one case request. */
  async function authorize(caller) {
    const bearer = await exchangeBearer(junctura, caller.token);
    const authority = await delegatedAuthority(call, expectedTenant, bearer, caller);
    return { bearer, groups: authority.groups };
  }

  /** The scoped list lookup by the exact caseId; an empty answer is 404, never a guess. */
  async function caseItemOf(bearer, caseId) {
    const found = await call(bearer, `/v1/workflows/executions?caseId=${caseId}&limit=1`);
    mapUpstreamStatus(found.status, found.body?.error, "looking up the case");
    const items = found.body?.items;
    if (!Array.isArray(items)) throw unavailable("the delegated case lookup is not a page");
    if (items.length === 0) throw new CaseServiceError(404, "not_found");
    const [item] = items;
    if (items.length !== 1 || item?.caseId !== caseId || !matches(ENGINE_ID, item.id)) {
      throw unavailable("the delegated case lookup returned a different case");
    }
    return item;
  }

  /**
   * One authorized execution record by id; the returned caseId and id must be
   * exactly the expected ones before any of its content is used.
   */
  async function recordOf(bearer, item) {
    const record = await call(bearer, `/v1/workflows/executions/${encodeURIComponent(item.id)}`);
    mapUpstreamStatus(record.status, record.body?.error, "reading the case");
    if (record.body?.caseId !== item.caseId || record.body?.id !== item.id ||
      !matches(ENGINE_ID, item.definition?.id) || record.body.definitionId !== item.definition.id) {
      throw unavailable("the delegated execution record does not match the listed case");
    }
    return record.body;
  }

  /** The summary metadata of one page, read with bounded concurrent authorized records. */
  async function metadataOfPage(bearer, summaries) {
    const metadata = new Array(summaries.length);
    let next = 0;
    const worker = async () => {
      while (next < summaries.length) {
        const index = next++;
        const { item } = summaries[index];
        try {
          metadata[index] = metadataFromInput((await recordOf(bearer, item)).input, item.senderUnit);
        } catch (error) {
          if (error.status !== 404) throw error;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(METADATA_CONCURRENCY, summaries.length) }, worker));
    return metadata;
  }

  function openableWorkflows(caller, groups) {
    const sender = units.get(caller.staff.facility);
    if (!sender) return [];
    return pack.manifest.workflows.filter(workflow =>
      senderAllowed(workflow, sender, caller.staff.groups) && senderAllowed(workflow, sender, groups));
  }

  // The app-owned case timeline collections are registered desired-state before
  // the first read or write, like the notice board in server/workspace-api.mjs.
  let caseSchemasReady = null;
  const ensureCaseSchemas = () => {
    caseSchemasReady ??= (async () => {
      for (const [collection, schema] of [
        [WS_CASE_NOTES_COLLECTION, WS_CASE_NOTES_SCHEMA],
        [WS_CASE_FILES_COLLECTION, WS_CASE_FILES_SCHEMA],
      ]) {
        try {
          const response = await junctura.request(`/v2/data-schemas/${collection}`, { method: "PUT", json: schema });
          await response.body?.cancel();
        } catch {
          throw unavailable(`the ${collection} schema could not be registered`);
        }
      }
    })().catch(error => {
      caseSchemasReady = null;
      throw error;
    });
    return caseSchemasReady;
  };

  /**
   * The app-owned case records and objects are read and written with the
   * enrolled backend credential, after the delegated participant lookup. DX-OS
   * scopes v2 records and objects by the caller's unit, so a user-bearer write
   * from the sender unit would be invisible to the receiver unit of the same
   * case. The backend keeps the timeline in its tenant/app scope; the
   * participant lookup above remains the authority for every call, and the
   * backend never leaves its own app-owned collections.
   */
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

  /** One filtered data page of an app-owned case collection. */
  async function dataPage(collection, params) {
    const page = await appJson(`/v2/data/${collection}?${params}`, undefined, `listing ${collection}`);
    if (!Array.isArray(page?.items) || !validCursor(page.nextCursor)) {
      throw unavailable(`the ${collection} list is not a usable page`);
    }
    return page;
  }

  /** One app-owned record create, replay-safe with the supplied key. */
  async function createCaseRecord(collection, data, idempotencyKey) {
    return appJson(`/v2/data/${collection}`, {
      method: "POST",
      json: { data },
      idempotencyKey,
    }, `creating a ${collection} record`);
  }

  /** The multipart object body: one binary file part and the owned metadata-record link. */
  const objectForm = (bytes, recordId) => {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type: "application/octet-stream" }), "file");
    form.append("recordRef", new Blob([JSON.stringify({ collection: WS_CASE_FILES_COLLECTION, id: recordId })], { type: "application/json" }), "recordRef");
    return form;
  };

  /** Upload the bytes as the enrolled backend; a staging conflict is retried once with a fresh object key. */
  async function uploadObject(objectId, recordId, bytes, idempotencyKey) {
    const attempt = key => appJson(`/v2/objects/${objectId}`, {
      method: "PUT",
      body: objectForm(bytes, recordId),
      idempotencyKey: key,
    }, "uploading the case file");
    try {
      return await attempt(idempotencyKey);
    } catch (error) {
      if (error instanceof CaseServiceError && error.status === 409 && error.code === "staging_conflict") {
        return attempt(uuidKey(`${idempotencyKey}:staging-conflict`));
      }
      throw error;
    }
  }

  /**
   * Move one attachment metadata record between its generated states. Reads the
   * current ETag and replaces under If-Match; a lost race is re-read once.
   */
  async function markFileState(fileId, state, expected) {
    const path = `/v2/data/${WS_CASE_FILES_COLLECTION}/${fileId}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const current = await appCall(path, undefined, "reading the case file record");
      let currentBody;
      try {
        currentBody = await current.json();
      } catch (error) {
        throw unavailable("the case file record is not JSON", error);
      }
      const file = fileRecordOf(currentBody, expected.caseId, expected.executionId);
      if (file.state === state) return currentBody;
      if (file.state !== "pending") throw unavailable("a case file record changed state unexpectedly");
      const etag = current.headers.get("etag");
      if (!etag || !/^"[^"]+"$/u.test(etag)) throw unavailable("the case file record carries no usable ETag");
      let patched;
      try {
        patched = await appCall(path, {
          method: "PATCH",
          json: { data: { ...currentBody.data, state } },
          ifMatch: etag,
        }, "updating the case file record");
      } catch (error) {
        if (error instanceof CaseServiceError && error.status === 412) {
          if (attempt === 0) continue;
          throw unavailable("the case file record kept moving while it was updated");
        }
        throw error;
      }
      let updatedBody;
      try {
        updatedBody = await patched.json();
      } catch (error) {
        throw unavailable("the updated case file record is not JSON", error);
      }
      const updated = fileRecordOf(updatedBody, expected.caseId, expected.executionId);
      if (updated.state !== state) throw unavailable("the case file record did not reach the requested state");
      return updatedBody;
    }
    throw unavailable("the case file record kept moving while it was updated");
  }

  return {
    /**
     * The operations report under delegated authority: the caller's token is
     * exchanged for a short-lived delegated bearer and the workflow-execution
     * aggregate is read with it. A refused exchange is 403 and an unusable one
     * is 503; there is no fallback to the caller's own token or the backend.
     */
    async operationsSummary(caller) {
      let bearer;
      try {
        bearer = await exchangeBearer(junctura, caller.token);
      } catch (error) {
        if (error instanceof CaseServiceError && [400, 401, 403].includes(error.status)) {
          throw new CaseServiceError(403, "forbidden");
        }
        if (error instanceof CaseServiceError) throw unavailable("the delegated bearer exchange is not usable", error);
        throw error;
      }
      return readOperationsSummary({
        readJson: async path => {
          const answer = await call(bearer, path);
          mapUpstreamStatus(answer.status, answer.body?.error, "reading the operations aggregate");
          if (answer.body === null || typeof answer.body !== "object" || Array.isArray(answer.body)) {
            throw unavailable("the operations aggregate is not an object");
          }
          return answer.body;
        },
      });
    },

    /** Join the already authorized tasks to case links and participant-visible labels. */
    async taskCases(caller, executionIds) {
      const { bearer } = await authorize(caller);
      const cases = new Map();
      for (let offset = 0; offset < executionIds.length; offset += 10) {
        await Promise.all(executionIds.slice(offset, offset + 10).map(async executionId => {
          const result = await call(bearer, `/v1/workflows/executions/${encodeURIComponent(executionId)}`);
          if (result.status === 404) return;
          mapUpstreamStatus(result.status, result.body?.error, "reading the case of a task");
          if (result.body?.id !== executionId || (result.body.caseId != null && !matches(UUID, result.body.caseId))) {
            throw unavailable("the delegated execution does not match the task");
          }
          const { caseId } = result.body;
          if (!caseId) return;
          cases.set(executionId, { caseId });
          try {
            const item = await caseItemOf(bearer, caseId);
            if (item.id !== executionId || !matches(ENGINE_ID, item.definition?.id) ||
              item.definition.id !== result.body.definitionId) return;
            const summary = summaryOf(pack, item, now().getTime());
            const metadata = summary && metadataFromInput(result.body.input, summary.senderUnit);
            if (metadata) {
              const { senderUnit, createdAt } = summary;
              cases.set(executionId, { caseId, subject: metadata.subject, senderUnit, createdAt });
            }
          } catch (error) {
            // Keep the task link when the optional label lookup fails.
            if (!(error instanceof CaseServiceError)) throw error;
          }
        }));
      }
      return cases;
    },

    /** Authorized options: openable workflows with forms, the installed receiver unit ids/names, unit types and groups. */
    async options(caller) {
      const { groups } = await authorize(caller);
      const record = await activePackRecord(junctura, pack, mountedHash);
      const installed = installedUnitIdsOf(record);
      const senderUnit = units.get(caller.staff.facility);
      const workflows = [];
      if (senderUnit && installed.has(senderUnit.id)) {
        const openable = openableWorkflows(caller, groups);
        for (const workflow of openable) {
          const dueInDays = workflow.steps[0]?.deadlineDays;
          if (!definitionIdOf(record, workflow.id) || !Number.isInteger(dueInDays) || dueInDays < 1 || dueInDays > 90 ||
            workflow.open.form.fields.some(field => field.type === "file" && field.required)) continue;
          const receiverUnits = [...units.values()]
            .filter(unit => installed.has(unit.id) && taskUnitsFor(workflow, senderUnit, unit) &&
              !openable.some(other => other !== workflow && other.recordType === workflow.recordType &&
                taskUnitsFor(other, senderUnit, unit)))
            .map(unit => ({ id: unit.id, name: isText(unit.name) ? unit.name : unit.id, unitType: unit.unitType }));
          workflows.push({
            id: workflow.id,
            name: workflow.name,
            ...(workflow.description ? { description: workflow.description } : {}),
            recordType: workflow.recordType,
            ...(recordTypeNameOf(pack, workflow.recordType) ? { recordTypeName: recordTypeNameOf(pack, workflow.recordType) } : {}),
            senderGroups: [...workflow.senderGroups],
            receiverGroups: [...workflow.receiverGroups],
            openRole: workflow.open.role,
            openForm: { fields: (workflow.open.form?.fields ?? []).map(formFieldOf) },
            receiverUnitTypes: [...workflow.receiverUnitTypes],
            receiverUnits,
            dueInDays,
          });
        }
      }
      return {
        senderUnit: { id: caller.staff.facility, name: isText(senderUnit?.name) ? senderUnit.name : caller.staff.facility },
        unitTypes: (pack.manifest.unitTypes ?? []).map(unitType => ({ id: unitType.id, name: unitType.name })),
        groups: (pack.manifest.groups ?? []).map(group => ({ id: group.id, name: group.name })),
        workflows,
      };
    },

    /** Opens one case under the caller's delegated authority and answers the durable case detail. */
    async create(caller, { idempotencyKey, body }) {
      if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey)) throw invalidInput();
      if (body === null || typeof body !== "object" || Array.isArray(body)) throw invalidInput();
      for (const key of Object.keys(body)) {
        if (!CREATE_KEYS.has(key)) throw invalidInput();
      }
      const recordType = body.recordType;
      if (typeof recordType !== "string" || !RECORD_TYPE.test(recordType)) throw invalidInput();
      if (!workflowOfRecordType(pack, recordType)) throw invalidInput();
      const senderUnit = units.get(caller.staff.facility);
      const openable = openableWorkflows(caller, caller.staff.groups).filter(workflow => workflow.recordType === recordType);
      if (openable.length === 0) throw new CaseServiceError(403, "forbidden");
      const receiverUnit = body.receiverUnit;
      const routes = openable.map(workflow => ({ workflow, taskUnits: taskUnitsFor(workflow, senderUnit, units.get(receiverUnit)) }))
        .filter(route => route.taskUnits !== null);
      if (routes.length !== 1) throw invalidInput();
      const [{ workflow, taskUnits }] = routes;
      if (!within(body.subject, SUBJECT) || !body.subject.trim() || !body.subject.isWellFormed()) throw invalidInput();
      if (body.urgency !== undefined && (!within(body.urgency, URGENCY) || !body.urgency.isWellFormed())) throw invalidInput();
      const form = validateFormInput(workflow, body.input);
      const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
      const dueInDays = steps[0]?.deadlineDays;
      if (!Number.isInteger(dueInDays) || dueInDays < 1 || dueInDays > 90) {
        throw unavailable(`the pack workflow "${workflow.id}" has no usable first-step deadline`);
      }
      const { bearer, groups } = await authorize(caller);
      if (!groups.includes(openGroupPath(workflow, senderUnit.id))) throw new CaseServiceError(403, "forbidden");
      const record = await activePackRecord(junctura, pack, mountedHash);
      const installed = installedUnitIdsOf(record);
      if (!installed.has(senderUnit.id)) throw new CaseServiceError(403, "forbidden");
      if (!installed.has(receiverUnit)) throw invalidInput();
      const definitionId = definitionIdOf(record, workflow.id);
      if (!definitionId) throw unavailable(`the installed pack record carries no persisted definition id for workflow "${workflow.id}"`);
      const displayName = [...caller.staff.displayName].slice(0, DISPLAY_NAME.max).join("");
      if (!displayName || !displayName.isWellFormed()) throw new CaseServiceError(403, "forbidden");
      const startBody = {
        definitionId,
        input: { ...metadataOf(body.subject, body.urgency, { ...caller.staff, displayName }), form },
        unit: receiverUnit,
        taskUnits,
        dueInDays,
      };
      const { status, body: receiptBody } = await call(bearer, "/v1/workflows/executions", {
        method: "POST",
        json: startBody,
        idempotencyKey,
      });
      mapUpstreamStatus(status, receiptBody?.error, "starting the case");
      const receipt = receiptOf(receiptBody, definitionId, senderUnit.id);
      // The durable record of the created case carries the authoritative
      // startedAt/updatedAt — a replay of the same request answers the same
      // stored dates, never fresh portal stamps.
      const item = await caseItemOf(bearer, receipt.caseId).catch(error => {
        if (error.status === 404) throw unavailable("the opened case is not visible yet", error);
        throw error;
      });
      if (item.id !== receipt.executionId || item.definition?.id !== definitionId || item.definition.key !== workflow.id ||
        item.senderUnit !== senderUnit.id || item.receiverUnit !== receiverUnit) {
        throw unavailable("the listed case differs from the start receipt");
      }
      const summary = summaryOf(pack, item, Date.parse(item.startedAt));
      const { form: input, ...metadata } = receipt.metadata;
      return {
        ...summary,
        ...metadata,
        status: receipt.status,
        dueAt: receipt.dueAt,
        overdue: receipt.status === "running" && Date.parse(receipt.dueAt) < Date.parse(summary.createdAt),
        updatedAt: receipt.status === "running" ? summary.createdAt : summary.updatedAt,
        input,
      };
    },

    /**
     * The participant-scoped case list page: the contract's summaries with the
     * small subject/urgency metadata joined from the authorized execution
     * records (bounded concurrent reads), never the submitted form input. An
     * empty filtered page still carries the core's nextCursor.
     */
    async list(caller, url) {
      for (const key of url.searchParams.keys()) {
        if ((!LIST_KEYS.has(key) && key !== "unit") || url.searchParams.getAll(key).length !== 1) {
          throw invalidInput();
        }
      }
      const params = new URLSearchParams();
      const limit = url.searchParams.get("limit") ?? String(DEFAULT_PAGE_LIMIT);
      if (!/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > MAX_PAGE_LIMIT) throw invalidInput();
      params.set("limit", limit);
      const cursor = url.searchParams.get("cursor");
      if (cursor !== null) {
        if (!CURSOR.test(cursor)) throw invalidInput();
        params.set("cursor", cursor);
      }
      const status = url.searchParams.get("status");
      if (status !== null) {
        if (!CASE_STATUSES.has(status)) throw invalidInput();
        params.set("status", status);
      }
      const recordType = url.searchParams.get("recordType");
      if (recordType !== null) {
        if (!RECORD_TYPE.test(recordType) || !workflowOfRecordType(pack, recordType)) throw invalidInput();
      }
      const { bearer } = await authorize(caller);
      const { status: upstream, body } = await call(bearer, `/v1/workflows/executions?${params}`);
      mapUpstreamStatus(upstream, body?.error, "listing the cases");
      if (!Array.isArray(body?.items) || body.items.length > Number(limit) || !validCursor(body.nextCursor)) {
        throw unavailable("the delegated case list is not a usable page");
      }
      const at = now().getTime();
      const summaries = body.items
        .map(item => {
          const summary = summaryOf(pack, item, at);
          return summary === null ? null : { item, summary };
        })
        .filter(entry => entry !== null && (recordType === null || entry.summary.recordType === recordType));
      const metadata = await metadataOfPage(bearer, summaries);
      return {
        items: summaries.flatMap((entry, index) => {
          const fields = metadata[index];
          if (!fields) return [];
          return [{
            ...entry.summary, subject: fields.subject,
            ...(fields.urgency !== undefined ? { urgency: fields.urgency } : {}),
          }];
        }),
        nextCursor: body.nextCursor,
      };
    },

    /**
     * Full-text search of the cases the caller participates in. DX-OS does not
     * index workflow executions, so the Workspace scans the participant-scoped
     * execution list under the caller's delegated bearer, joins the same
     * subject/urgency metadata the case list uses, and matches the query case-
     * and diacritic-insensitively. Nothing outside that participant-scoped
     * list is ever read, and the cursor is bound to the query, the unit and
     * the caller subject.
     */
    async search(caller, { query, limit, cursor = null }) {
      if (!within(query, SEARCH_QUERY) || !query.isWellFormed()) throw invalidInput();
      if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) throw invalidInput();
      const unit = caller?.staff?.facility;
      if (!matches(UNIT, unit)) throw invalidInput();
      const signature = searchSignature({ v: 1, q: query, unit, subject: caller?.subject ?? null });
      let state = { f: signature, c: null };
      if (cursor !== null) {
        if (!matches(CURSOR, cursor)) throw invalidInput();
        let decoded;
        try {
          decoded = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
        } catch {
          throw invalidInput();
        }
        if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded)
          || decoded.f !== signature
          || !(decoded.c === null || (typeof decoded.c === "string" && matches(CURSOR, decoded.c)))) {
          throw invalidInput();
        }
        state = decoded;
      }
      const needle = foldSearch(query);
      const { bearer } = await authorize(caller);
      const items = [];
      let pageCursor = state.c;
      let pages = 0;
      while (items.length < limit && pages < MAX_SEARCH_PAGES) {
        const remaining = limit - items.length;
        const params = new URLSearchParams({ limit: String(remaining) });
        if (pageCursor) params.set("cursor", pageCursor);
        const { status, body } = await call(bearer, `/v1/workflows/executions?${params}`);
        mapUpstreamStatus(status, body?.error, "searching the cases");
        if (!Array.isArray(body?.items) || body.items.length > remaining || !validCursor(body.nextCursor)) {
          throw unavailable("the delegated case search is not a usable page");
        }
        const summaries = body.items
          .map(item => {
            const summary = summaryOf(pack, item, now().getTime());
            return summary === null ? null : { item, summary };
          })
          .filter(Boolean);
        const metadata = await metadataOfPage(bearer, summaries);
        for (let index = 0; index < summaries.length; index++) {
          const fields = metadata[index];
          if (!fields) continue;
          const { item, summary } = summaries[index];
          const text = [
            fields.subject,
            fields.urgency,
            summary.caseId,
            summary.executionId,
            summary.recordType,
            recordTypeNameOf(pack, summary.recordType),
            item.definition?.key,
            item.definition?.name,
            summary.senderUnit,
            unitNameOf(pack, summary.senderUnit),
            summary.receiverUnit,
            unitNameOf(pack, summary.receiverUnit),
            fields.openedBy?.displayName,
          ].filter(value => typeof value === "string" && value.length > 0).join("\n");
          if (!foldSearch(text).includes(needle)) continue;
          items.push({
            ...summary,
            subject: fields.subject,
            ...(fields.urgency !== undefined ? { urgency: fields.urgency } : {}),
          });
          if (items.length >= limit) break;
        }
        const next = body.nextCursor;
        if (items.length >= limit) {
          pageCursor = next;
          break;
        }
        pages += 1;
        if (!next) { pageCursor = null; break; }
        pageCursor = next;
      }
      return { items, nextCursor: pageCursor ? encodeCursor({ f: signature, c: pageCursor }) : null };
    },

    /** One case by its exact caseId: the scoped list resolves the execution, the authorized record carries the metadata. */
    async detail(caller, caseId) {
      if (typeof caseId !== "string" || !UUID.test(caseId)) throw invalidInput();
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      const summary = summaryOf(pack, item, now().getTime());
      if (!summary) throw new CaseServiceError(404, "not_found");
      const record = await recordOf(bearer, item);
      const metadata = metadataFromInput(record.input, item.senderUnit);
      if (!metadata) throw unavailable("the authorized execution record carries no usable case metadata");
      return {
        ...summary,
        subject: metadata.subject,
        ...(metadata.urgency !== undefined ? { urgency: metadata.urgency } : {}),
        openedBy: metadata.openedBy,
        input: metadata.form,
      };
    },

    /** One page of the case's readable notes, newest first; only participants reach this route. */
    async listNotes(caller, caseId, url) {
      if (!matches(UUID, caseId)) throw invalidInput();
      const params = pageParams(url);
      params.set("where[caseId]", `eq:${JSON.stringify(caseId)}`);
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      await ensureCaseSchemas();
      const page = await dataPage(WS_CASE_NOTES_COLLECTION, params);
      // Records written by another accepted path (task completion) may not
      // carry the generated note shape; they stay hidden instead of breaking
      // the whole readable page.
      const items = [];
      for (const record of page.items) {
        try {
          items.push(noteOf(record, caseId, item.id));
        } catch { /* not a readable case note */ }
      }
      return { items, nextCursor: page.nextCursor };
    },

    /** Add one note to the case as the caller's verified identity; returns the stored note. */
    async createNote(caller, caseId, { text, idempotencyKey = null }) {
      if (!matches(UUID, caseId) || !within(text, NOTE_TEXT) || !text.isWellFormed()) throw invalidInput();
      if (idempotencyKey !== null && !matches(UUID, idempotencyKey)) throw invalidInput();
      const displayName = displayNameOf(caller.staff);
      if (!displayName) throw new CaseServiceError(403, "forbidden");
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      await ensureCaseSchemas();
      const data = {
        caseId,
        executionId: item.id,
        text,
        author: { displayName, unit: caller.staff.facility },
      };
      const record = await createCaseRecord(WS_CASE_NOTES_COLLECTION, data, idempotencyKey ?? randomUUID());
      return noteOf(record, caseId, item.id);
    },

    /** One page of the case's available attachment metadata, newest first; pending and rejected files never appear. */
    async listFiles(caller, caseId, url) {
      if (!matches(UUID, caseId)) throw invalidInput();
      const params = pageParams(url);
      params.set("where[caseId]", `eq:${JSON.stringify(caseId)}`);
      params.set("where[state]", 'eq:"available"');
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      await ensureCaseSchemas();
      const page = await dataPage(WS_CASE_FILES_COLLECTION, params);
      const items = [];
      for (const record of page.items) {
        try {
          const file = fileRecordOf(record, caseId, item.id);
          if (file.state === "available") items.push(publicFileOf(file));
        } catch { /* not a readable, clean case attachment */ }
      }
      return { items, nextCursor: page.nextCursor };
    },

    /**
     * Attach one file to the case. The metadata record is created pending with
     * its own object id and the object is uploaded with a recordRef to that
     * record, so only a clean object whose metadata reached `available` is ever
     * listed. Retrying with the same Idempotency-Key and bytes replays the
     * record and the object upload; a rejected scan leaves no listed file. The
     * records and object belong to the enrolled backend, after the participant
     * lookup, so both participant units read the same attachment.
     */
    async uploadFile(caller, caseId, { name, mediaType, bytes, idempotencyKey = null }) {
      if (!matches(UUID, caseId)) throw invalidInput();
      if (!within(name, FILE_NAME) || !controlFree(name)) throw invalidInput();
      if (!within(mediaType, FILE_MEDIA) || !controlFree(mediaType)) throw invalidInput();
      if (!FILE_TYPES.has(mediaType)) throw new CaseServiceError(415, "unsupported_type");
      if (!Buffer.isBuffer(bytes) || bytes.length < 1) throw invalidInput();
      if (bytes.length > MAX_FILE_BYTES) throw new CaseServiceError(413, "too_large");
      if (idempotencyKey !== null && !matches(UUID, idempotencyKey)) throw invalidInput();
      const key = idempotencyKey ?? randomUUID();
      const displayName = displayNameOf(caller.staff);
      if (!displayName) throw new CaseServiceError(403, "forbidden");
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      await ensureCaseSchemas();
      const pending = {
        caseId,
        executionId: item.id,
        state: "pending",
        name,
        mediaType,
        size: bytes.length,
        objectId: uuidKey(`case-file-object:${key}`),
        uploadedBy: { displayName, unit: caller.staff.facility },
      };
      const created = await createCaseRecord(WS_CASE_FILES_COLLECTION, pending, key);
      const file = fileRecordOf(created, caseId, item.id);
      let upload;
      try {
        upload = await uploadObject(file.objectId, file.id, bytes, uuidKey(`case-file-object-upload:${key}`));
      } catch (error) {
        if (error instanceof CaseServiceError && error.status === 422 && error.code === "malware_detected") {
          await markFileState(file.id, "rejected", { caseId, executionId: item.id }).catch(() => {});
        }
        throw error;
      }
      if (upload?.id !== file.objectId || upload?.size !== bytes.length) {
        throw unavailable("the object store receipt does not match the case file");
      }
      const updated = await markFileState(file.id, "available", { caseId, executionId: item.id });
      return publicFileOf(fileRecordOf(updated, caseId, item.id));
    },

    /**
     * The bytes of one listed attachment. The participant lookup under the
     * caller's delegated bearer is the gate, so a guessed file id of a case the
     * caller cannot see is 404; the app-owned record and object are then read
     * with the enrolled backend credential.
     */
    async readFile(caller, fileId) {
      if (!matches(UUID, fileId)) throw invalidInput();
      const { bearer } = await authorize(caller);
      const current = await appCall(`/v2/data/${WS_CASE_FILES_COLLECTION}/${fileId}`, undefined, "reading the case file record");
      let currentBody;
      try {
        currentBody = await current.json();
      } catch (error) {
        throw unavailable("the case file record is not JSON", error);
      }
      const caseId = currentBody?.data?.caseId;
      const executionId = currentBody?.data?.executionId;
      if (!matches(UUID, caseId) || !matches(ENGINE_ID, executionId)) throw unavailable("the case file record has no usable case id");
      const file = fileRecordOf(currentBody, caseId, executionId);
      if (file.state !== "available") throw new CaseServiceError(404, "not_found");
      const item = await caseItemOf(bearer, caseId);
      if (item.id !== executionId) throw unavailable("the case file record points at a different execution");
      const response = await appCall(`/v2/objects/${file.objectId}`, undefined, "reading the case file bytes");
      let bytes;
      try {
        bytes = Buffer.from(await response.arrayBuffer());
      } catch (error) {
        throw unavailable("the case file bytes could not be read", error);
      }
      return { name: file.name, mediaType: file.mediaType, bytes };
    },

    /** The step history of one case: the exact caseId lookup first, then the standard history envelope. */
    async history(caller, caseId, url) {
      if (typeof caseId !== "string" || !UUID.test(caseId)) throw invalidInput();
      const params = new URLSearchParams();
      for (const [key, value] of url.searchParams) {
        if (url.searchParams.getAll(key).length !== 1) throw invalidInput();
        if (key === "unit") continue;
        if (key === "cursor" && matches(CURSOR, value) ||
          key === "limit" && /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= MAX_PAGE_LIMIT) {
          params.set(key, value);
        } else throw invalidInput();
      }
      const { bearer } = await authorize(caller);
      const item = await caseItemOf(bearer, caseId);
      const workflow = workflowOfKey(pack, item.definition?.key);
      if (!workflow) throw new CaseServiceError(404, "not_found");
      const query = params.size === 0 ? "" : `?${params}`;
      const history = await call(bearer, `/v1/workflows/executions/${encodeURIComponent(item.id)}/history${query}`);
      mapUpstreamStatus(history.status, history.body?.error, "reading the case history");
      const body = history.body;
      if (!Array.isArray(body?.items) || body.items.length > Number(params.get("limit") ?? 20) || !validCursor(body.nextCursor)) {
        throw unavailable("the delegated case history is not a usable envelope");
      }
      for (const entry of body.items) {
        if (!matches(ENGINE_ID, entry?.taskId) || !matches(ENGINE_ID, entry.stepKey) ||
          !matches(UNIT, entry.unit) || !isDateTime(entry.completedAt) ||
          !(entry.decision === undefined || entry.decision === null || within(entry.decision, { min: 1, max: 120 })) ||
          !(entry.reason === undefined || entry.reason === null || within(entry.reason, { min: 1, max: 500 }))) {
          throw unavailable("the delegated case history carries an unusable entry");
        }
      }
      const items = body.items.map(({ taskId, stepKey, unit, decision, reason, completedAt, output }) => ({
        taskId, stepKey, unit, decision, reason, completedAt,
        ...historyFormOf(output, workflow.steps.find(step => step.id === stepKey)),
      }));
      return { items, nextCursor: body.nextCursor };
    },
  };
}
