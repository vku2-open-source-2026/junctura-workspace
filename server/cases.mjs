// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// DX-OS workflows are the case records. The app credential exchanges the
// caller's token and reads pack configuration. Case requests use the
// delegated bearer under the same caller, tenant, and unit.
import { isVerifiedIdentity } from "./staff.mjs";
import { packContentHash, readActiveSelection, readInstalledPack } from "./pack-lifecycle.mjs";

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
const DELEGATED_TIMEOUT = 10_000;
const DEFAULT_PAGE_LIMIT = 50;
const MAX_PAGE_LIMIT = 100;
// The authorized execution records read for the summary metadata, per page,
// in flight at once — a bounded concurrent read, never one request per item
// in flight.
const METADATA_CONCURRENCY = 8;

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
const unavailable = (message, cause) => {
  const error = new CaseServiceError(503, "junctura_unavailable");
  if (message) error.message = message;
  if (cause !== undefined) error.cause = cause;
  return error;
};

const within = (value, { min, max }) => typeof value === "string" && [...value].length >= min && [...value].length <= max;
const isText = value => typeof value === "string" && value.length > 0;
const matches = (pattern, value) => typeof value === "string" && pattern.test(value);
const isDateTime = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}T/.test(value) && Number.isFinite(Date.parse(value));
const validCursor = value => value === null || matches(CURSOR, value);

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
    if (error.status === 413) return new CaseServiceError(413, "too_large");
    if (error.status === 422 && error.code === "idempotency_key_reused") return new CaseServiceError(422, "idempotency_key_reused");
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
    throw mapUpstreamError(error, "exchanging the delegated bearer");
  }
  const body = await response.json().catch(() => null);
  const accessToken = body?.access_token;
  if (!matches(/^[A-Za-z0-9._~-]+$/, accessToken) || accessToken === subjectToken ||
    typeof body.token_type !== "string" || body.token_type.toLowerCase() !== "bearer") {
    throw unavailable("the token exchange did not return a usable delegated bearer");
  }
  return accessToken;
}

/** One delegated case call: fetch with the delegated bearer, no redirects, a timeout, a validated URL. */
async function delegatedJson(fetcher, base, bearer, path, { method = "GET", json, idempotencyKey } = {}) {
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
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
      redirect: "error",
      signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
    });
  } catch (error) {
    throw unavailable(`the delegated call ${method} ${path} did not answer`, error);
  }
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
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
  if (status !== 200 || !isVerifiedIdentity(body)) throw unavailable("the delegated identity is not a verified identity");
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

const recordTypeNameOf = (pack, recordTypeId) =>
  pack?.manifest?.recordTypes?.find(recordType => recordType.id === recordTypeId)?.name ?? null;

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
    throw unavailable("the active pack selection could not be read", error);
  }
  if (!pointer || pointer.packId !== pack.manifest.id ||
    pointer.version !== pack.manifest.version || pointer.contentHash !== mountedHash) {
    throw unavailable(`the mounted pack ${pack.manifest.id} ${pack.manifest.version} is not the active selection`);
  }
  let installed;
  try {
    installed = await readInstalledPack(junctura, pointer);
  } catch (error) {
    throw unavailable("the installed pack could not be read", error);
  }
  if (installed?.status !== "available" || installed.contentHash !== mountedHash) {
    throw unavailable(`the selected pack ${pack.manifest.id} ${pack.manifest.version} is not a complete install`);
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

  return {
    /** Look up case links for the already authorized task page under the same participant scope. */
    async taskCaseIds(caller, executionIds) {
      const { bearer } = await authorize(caller);
      const caseIds = new Map();
      for (let offset = 0; offset < executionIds.length; offset += 10) {
        await Promise.all(executionIds.slice(offset, offset + 10).map(async executionId => {
          const result = await call(bearer, `/v1/workflows/executions/${encodeURIComponent(executionId)}`);
          if (result.status === 404) return;
          mapUpstreamStatus(result.status, result.body?.error, "reading the case of a task");
          if (result.body?.id !== executionId || (result.body.caseId != null && !matches(UUID, result.body.caseId))) {
            throw unavailable("the delegated execution does not match the task");
          }
          if (result.body.caseId) caseIds.set(executionId, result.body.caseId);
        }));
      }
      return caseIds;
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
      if (!workflowOfKey(pack, item.definition?.key)) throw new CaseServiceError(404, "not_found");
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
      const items = body.items.map(({ taskId, stepKey, unit, decision, reason, completedAt }) => ({
        taskId, stepKey, unit, decision, reason, completedAt,
      }));
      return { items, nextCursor: body.nextCursor };
    },
  };
}
