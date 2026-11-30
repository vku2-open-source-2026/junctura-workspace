// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The personal data-rights portal. Consent, access history, suspicious-access
// reports and emergency feedback come from the DX-OS `/v1/me/*` surface, always
// with the signed-in caller's own bearer: the core binds those reads and writes
// to the token's verified subject, tenant and issuer. The Workspace never sends
// the application credential here and never accepts a subject, tenant or app
// selector from the browser, so one session can only act on its own rights and
// visible access entries. Nothing is cached or copied; every page is a fresh
// read of the core.
import { ApiError } from "./errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACCESS_ID = /^(capability|app):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAPABILITY = /^urn:junctura:capability:[0-9a-f-]{36}:[a-z][a-z0-9-]{0,62}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const PURPOSE = /^[a-z][a-z0-9_]{1,62}$/;
const ACTION = /^[a-z][a-z0-9_.-]{1,63}$/;
const COLLECTION = /^[a-z][a-z0-9_-]{0,62}$/;
const CURSOR = /^[A-Za-z0-9_.-]{1,1024}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const CONTROL = /[\u0000-\u001f\u007f]/u;
const CONSENT_STATES = new Set(["active", "expired", "revoked"]);
const OUTCOMES = new Set(["success", "denied", "failed"]);
const DECISIONS = new Set(["recognized", "unrecognized", "other"]);
const FLAG_REASONS = new Set(["unrecognized", "other"]);
const CONSENT_CREATE_KEYS = new Set(["consumerAppId", "recipientUnit", "capabilityId", "purposes", "expiresAt"]);
const MAX_CONSENTS = 200;
const DEFAULT_ACCESS_LIMIT = 50;
const MAX_ACCESS_LIMIT = 100;

const unavailable = () => new ApiError(503, "junctura_unavailable");
const invalid = () => new ApiError(400, "invalid_input");
const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const within = (value, min, max) => typeof value === "string" && [...value].length >= min && [...value].length <= max;
const isDateTime = value => typeof value === "string" && DATE_TIME.test(value) && Number.isFinite(Date.parse(value));

/** One upstream failure, mapped to the Workspace envelope without hiding refusals. */
async function upstreamFailure(response) {
  let code = null;
  let requestId;
  try {
    const value = await response.clone().json();
    if (typeof value?.error === "string") code = value.error;
    if (typeof value?.requestId === "string" && UUID.test(value.requestId)) requestId = value.requestId;
  } catch { /* an error body is optional */ }
  try { await response.body?.cancel(); } catch { /* the error answer is not repeated */ }
  const details = requestId === undefined ? undefined : { requestId };
  if (response.status === 400) return invalid();
  if (response.status === 401) return new ApiError(401, "unauthorized", details);
  if (response.status === 403) return new ApiError(403, "forbidden", details);
  if (response.status === 404) return new ApiError(404, "not_found", details);
  if (response.status === 409) return new ApiError(409, "conflict", details);
  if (response.status === 413) return new ApiError(413, "too_large", details);
  if (response.status === 415) return new ApiError(415, "unsupported_type", details);
  if (response.status === 422) {
    return new ApiError(422, code === "idempotency_key_reused" ? code : "invalid_input", details);
  }
  if (response.status === 429) return new ApiError(429, "rate_limited", details);
  return unavailable();
}

/** One application display reference of an access or consent entry. */
function appDisplayOf(value) {
  if (!isRecord(value) || !UUID.test(value.appId)
    || !(value.displayName === null || typeof value.displayName === "string")) {
    throw unavailable();
  }
  return { appId: value.appId, displayName: value.displayName };
}

/** The capability reference of one capability access entry. */
function capabilityOf(value) {
  if (!isRecord(value) || typeof value.capabilityId !== "string" || !CAPABILITY.test(value.capabilityId)
    || typeof value.version !== "string" || !(value.title === null || typeof value.title === "string")) {
    throw unavailable();
  }
  return { capabilityId: value.capabilityId, version: value.version, title: value.title };
}

/** The optional resource reference of an application access entry. */
function resourceRefOf(value) {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.type !== "string") throw unavailable();
  if (value.type === "record") {
    if (!COLLECTION.test(value.collection) || !UUID.test(value.id)) throw unavailable();
    return { type: "record", collection: value.collection, id: value.id };
  }
  if (value.type === "object") {
    if (!UUID.test(value.id)) throw unavailable();
    return { type: "object", id: value.id };
  }
  if (value.type === "workflowExecution") {
    if (!within(value.id, 1, 128) || !/^[A-Za-z0-9:_-]+$/u.test(value.id)) throw unavailable();
    return { type: "workflowExecution", id: value.id };
  }
  throw unavailable();
}

/** One consent of the caller's own `/v1/me/consents` answer. */
function consentOf(value) {
  if (!isRecord(value) || !UUID.test(value.consentId)
    || typeof value.capabilityId !== "string" || !CAPABILITY.test(value.capabilityId)
    || !(value.capabilityTitle === null || typeof value.capabilityTitle === "string")
    || !Array.isArray(value.purposes) || value.purposes.length < 1 || value.purposes.length > 8
    || !value.purposes.every(purpose => typeof purpose === "string" && PURPOSE.test(purpose))
    || new Set(value.purposes).size !== value.purposes.length
    || !isDateTime(value.createdAt) || !isDateTime(value.expiresAt)
    || !(value.revokedAt === null || isDateTime(value.revokedAt))
    || typeof value.state !== "string" || !CONSENT_STATES.has(value.state)) {
    throw unavailable();
  }
  const consumer = Object.hasOwn(value, "consumer");
  const recipientUnit = Object.hasOwn(value, "recipientUnit");
  if (consumer === recipientUnit) throw unavailable();
  const base = {
    consentId: value.consentId,
    capabilityId: value.capabilityId,
    capabilityTitle: value.capabilityTitle,
    purposes: [...value.purposes],
    createdAt: value.createdAt,
    expiresAt: value.expiresAt,
    revokedAt: value.revokedAt,
    state: value.state,
  };
  if (consumer) return { ...base, consumer: appDisplayOf(value.consumer) };
  if (typeof value.recipientUnit !== "string" || !UNIT.test(value.recipientUnit)) throw unavailable();
  return { ...base, recipientUnit: value.recipientUnit };
}

/** One visible access entry, either a capability call or an application event. */
function accessEntryOf(value) {
  if (!isRecord(value) || typeof value.accessId !== "string" || !ACCESS_ID.test(value.accessId)
    || !isDateTime(value.accessedAt) || !within(value.purpose, 1, 255) || CONTROL.test(value.purpose)
    || !(value.flaggedAt === null || isDateTime(value.flaggedAt))) {
    throw unavailable();
  }
  const common = {
    accessId: value.accessId,
    accessedAt: value.accessedAt,
    purpose: value.purpose,
    flaggedAt: value.flaggedAt,
  };
  if (value.source === "capability") {
    if (!UUID.test(value.executionId) || !within(value.state, 1, 64)
      || typeof value.emergency !== "boolean"
      || !(value.review === null || within(value.review, 1, 64))
      || (value.exceptionalAccess !== undefined && typeof value.exceptionalAccess !== "boolean")) {
      throw unavailable();
    }
    return {
      source: "capability",
      ...common,
      executionId: value.executionId,
      state: value.state,
      emergency: value.emergency,
      review: value.review,
      consumer: appDisplayOf(value.consumer),
      provider: appDisplayOf(value.provider),
      capability: capabilityOf(value.capability),
      ...(value.exceptionalAccess === undefined ? {} : { exceptionalAccess: value.exceptionalAccess }),
    };
  }
  if (value.source === "application") {
    if (typeof value.action !== "string" || !ACTION.test(value.action)
      || typeof value.outcome !== "string" || !OUTCOMES.has(value.outcome)
      || (value.reader !== undefined && !within(value.reader, 1, 128))
      || (value.unit !== undefined && !UNIT.test(value.unit))
      || (value.consentId !== undefined && !UUID.test(value.consentId))
      || (value.requestId !== undefined && !UUID.test(value.requestId))
      || (value.reasonCode !== undefined && value.reasonCode !== null
        && !["consent_revoked", "consent_expired"].includes(value.reasonCode))) {
      throw unavailable();
    }
    const resourceRef = resourceRefOf(value.resourceRef);
    return {
      source: "application",
      ...common,
      app: appDisplayOf(value.app),
      action: value.action,
      outcome: value.outcome,
      ...(value.reader === undefined ? {} : { reader: value.reader }),
      ...(value.unit === undefined ? {} : { unit: value.unit }),
      ...(value.consentId === undefined ? {} : { consentId: value.consentId }),
      ...(value.requestId === undefined ? {} : { requestId: value.requestId }),
      ...(value.reasonCode === undefined ? {} : { reasonCode: value.reasonCode }),
      ...(resourceRef === undefined ? {} : { resourceRef }),
    };
  }
  throw unavailable();
}

/** The validated create body of one subject consent; no subject or tenant is ever accepted. */
function consentCreateOf(input) {
  if (!isRecord(input) || Object.keys(input).some(key => !CONSENT_CREATE_KEYS.has(key))) throw invalid();
  const hasApp = Object.hasOwn(input, "consumerAppId");
  const hasUnit = Object.hasOwn(input, "recipientUnit");
  if (hasApp === hasUnit) throw invalid();
  if (hasApp && (typeof input.consumerAppId !== "string" || !UUID.test(input.consumerAppId))) throw invalid();
  if (hasUnit && (typeof input.recipientUnit !== "string" || !UNIT.test(input.recipientUnit))) throw invalid();
  if (typeof input.capabilityId !== "string" || !CAPABILITY.test(input.capabilityId)) throw invalid();
  if (!Array.isArray(input.purposes) || input.purposes.length < 1 || input.purposes.length > 8
    || !input.purposes.every(purpose => typeof purpose === "string" && PURPOSE.test(purpose))
    || new Set(input.purposes).size !== input.purposes.length) throw invalid();
  if (!isDateTime(input.expiresAt)) throw invalid();
  return {
    ...(hasApp ? { consumerAppId: input.consumerAppId } : { recipientUnit: input.recipientUnit }),
    capabilityId: input.capabilityId,
    purposes: [...input.purposes],
    expiresAt: new Date(input.expiresAt).toISOString(),
  };
}

function accessLimitOf(value) {
  if (value === null || value === undefined) return DEFAULT_ACCESS_LIMIT;
  if (typeof value !== "string" || !/^[0-9]{1,3}$/u.test(value)) throw invalid();
  const limit = Number(value);
  if (limit < 1 || limit > MAX_ACCESS_LIMIT) throw invalid();
  return limit;
}

function accessPageOf(value, limit) {
  if (!isRecord(value) || !Array.isArray(value.entries) || value.entries.length > limit
    || !(value.nextCursor === null || (typeof value.nextCursor === "string" && CURSOR.test(value.nextCursor)))
    || typeof value.truncated !== "boolean" || !isDateTime(value.generatedAt)) {
    throw unavailable();
  }
  return {
    entries: value.entries.map(accessEntryOf),
    nextCursor: value.nextCursor,
    truncated: value.truncated,
    generatedAt: value.generatedAt,
  };
}

function flagResultOf(value, accessId) {
  if (!isRecord(value) || value.accessId !== accessId || !isDateTime(value.flaggedAt)) throw unavailable();
  return { accessId: value.accessId, flaggedAt: value.flaggedAt };
}

function feedbackResultOf(value, executionId) {
  if (!isRecord(value) || value.executionId !== executionId || !isDateTime(value.submittedAt)) throw unavailable();
  return { executionId: value.executionId, submittedAt: value.submittedAt };
}

/**
 * Creates the personal portal service over the caller-bearer transport of
 * `server/core-user.mjs`. Every method takes the caller's token and throws
 * `ApiError`; the request handler only shapes the route and its inputs.
 */
export function createPersonalService({ core } = {}) {
  if (typeof core !== "function") throw new TypeError("a caller-bearer core transport is required");

  async function send(token, path, { method = "GET", body, headers = {} } = {}) {
    let response;
    try {
      response = await core(token, path, {
        method,
        headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch {
      throw unavailable();
    }
    if (!response || typeof response.status !== "number") throw unavailable();
    if (!response.ok) throw await upstreamFailure(response);
    return response;
  }

  async function jsonOf(response) {
    try {
      const value = await response.json();
      if (!isRecord(value)) throw new Error("not an object");
      return value;
    } catch {
      throw unavailable();
    }
  }

  return {
    /** The caller's own consents, newest first as the core returns them. */
    async listConsents(token) {
      const value = await jsonOf(await send(token, "/v1/me/consents"));
      if (!Array.isArray(value.consents) || value.consents.length > MAX_CONSENTS) throw unavailable();
      return { consents: value.consents.map(consentOf) };
    },

    /** Grants one consent for the caller's own subject, under a required replay key. */
    async createConsent(token, { idempotencyKey, input } = {}) {
      if (typeof idempotencyKey !== "string" || !UUID.test(idempotencyKey)) throw invalid();
      const body = consentCreateOf(input);
      const response = await send(token, "/v1/me/consents", {
        method: "POST",
        body,
        headers: { "idempotency-key": idempotencyKey },
      });
      return consentOf(await jsonOf(response));
    },

    /** Revokes one consent of the caller's own subject; the core owns ownership. */
    async revokeConsent(token, consentId) {
      if (typeof consentId !== "string" || !UUID.test(consentId)) throw invalid();
      const response = await send(token, `/v1/me/consents/${consentId}/revoke`, { method: "POST", body: {} });
      return consentOf(await jsonOf(response));
    },

    /** The merged access history visible to the caller's own bound subject. */
    async listAccess(token, { limit, cursor } = {}) {
      const pageLimit = accessLimitOf(limit);
      if (cursor !== null && cursor !== undefined && (typeof cursor !== "string" || !CURSOR.test(cursor))) {
        throw invalid();
      }
      const query = new URLSearchParams({ limit: String(pageLimit) });
      if (cursor) query.set("cursor", cursor);
      const response = await send(token, `/v1/me/data-access?${query}`);
      return accessPageOf(await jsonOf(response), pageLimit);
    },

    /** Flags one visible entry of the caller's own history; the core answers 404 for anyone else's. */
    async flagAccess(token, accessId, input) {
      if (typeof accessId !== "string" || !ACCESS_ID.test(accessId)) throw invalid();
      if (!isRecord(input) || Object.keys(input).length !== 1
        || typeof input.reason !== "string" || !FLAG_REASONS.has(input.reason)) throw invalid();
      const response = await send(token, `/v1/me/data-access/${accessId}/flag`, {
        method: "POST",
        body: { reason: input.reason },
      });
      return { status: response.status, body: flagResultOf(await jsonOf(response), accessId) };
    },

    /** The caller's own feedback on one break-glass access visible in their history. */
    async submitEmergencyFeedback(token, executionId, input) {
      if (typeof executionId !== "string" || !UUID.test(executionId)) throw invalid();
      if (!isRecord(input) || Object.keys(input).some(key => key !== "decision" && key !== "message")
        || typeof input.decision !== "string" || !DECISIONS.has(input.decision)
        || (input.message !== undefined && (!within(input.message, 1, 500)
          || CONTROL.test(input.message) || !input.message.isWellFormed()))) throw invalid();
      const body = { decision: input.decision, ...(input.message === undefined ? {} : { message: input.message }) };
      const response = await send(token, `/v1/me/emergency-accesses/${executionId}/feedback`, {
        method: "POST",
        body,
      });
      return { status: response.status, body: feedbackResultOf(await jsonOf(response), executionId) };
    },
  };
}
