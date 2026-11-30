// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Post-audit review of exceptional (break-glass) access by the managing unit.
// The queue, its justification and the saved conclusion come from DX-OS
// `/v1/exceptional-accesses`, always with the signed-in reviewer's own bearer:
// the core checks `audit.read` and current membership in the configured
// reviewer group, and seals each decision in the tenant audit chain with the
// reviewer's subject. Workspace keeps no copy and accepts no subject, tenant,
// app or reviewer selector from the browser.
import { ApiError } from "./errors.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const CONTROL = /[\u0000-\u001f\u007f]/u;
const TASK_STATES = new Set(["pending", "valid", "invalid"]);
const REVIEW_STATES = new Set(["valid", "invalid"]);
const DECISIONS = new Set(["valid", "invalid"]);
const MAX_REVIEWS = 200;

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
  if (response.status === 422) {
    return new ApiError(422, code === "idempotency_key_reused" ? code : "invalid_input", details);
  }
  if (response.status === 429) return new ApiError(429, "rate_limited", details);
  return unavailable();
}

/** One review task of the core queue, validated before it reaches the browser. */
function reviewOf(value) {
  if (!isRecord(value) || typeof value.taskId !== "string" || !UUID.test(value.taskId)
    || typeof value.executionId !== "string" || !UUID.test(value.executionId)
    || typeof value.state !== "string" || !TASK_STATES.has(value.state)
    || !within(value.actor, 1, 255) || !within(value.capabilityId, 1, 255)
    || !within(value.subjectId, 1, 255) || !isDateTime(value.accessedAt)
    || !within(value.justification, 0, 500) || CONTROL.test(value.justification)
    || !(value.reviewedAt === null || isDateTime(value.reviewedAt))
    || !(value.reason === null || (within(value.reason, 1, 500) && !CONTROL.test(value.reason)))) {
    throw unavailable();
  }
  return {
    taskId: value.taskId,
    executionId: value.executionId,
    state: value.state,
    actor: value.actor,
    capabilityId: value.capabilityId,
    subjectId: value.subjectId,
    accessedAt: value.accessedAt,
    justification: value.justification,
    reviewedAt: value.reviewedAt,
    reason: value.reason,
  };
}

/** The validated decision body; the reason is the reviewer's saved conclusion. */
function decisionOf(input) {
  if (!isRecord(input) || Object.keys(input).some(key => key !== "decision" && key !== "reason")
    || typeof input.decision !== "string" || !DECISIONS.has(input.decision)
    || typeof input.reason !== "string" || !within(input.reason.trim(), 1, 500)
    || CONTROL.test(input.reason) || !input.reason.isWellFormed()) {
    throw invalid();
  }
  return { decision: input.decision, reason: input.reason.trim() };
}

/** The core receipt of one recorded decision, validated before it is returned. */
function receiptOf(value, executionId, reason) {
  if (!isRecord(value) || typeof value.taskId !== "string" || !UUID.test(value.taskId)
    || value.executionId !== executionId || typeof value.state !== "string"
    || !REVIEW_STATES.has(value.state) || !isDateTime(value.reviewedAt)) {
    throw unavailable();
  }
  return {
    taskId: value.taskId,
    executionId: value.executionId,
    state: value.state,
    reviewedAt: value.reviewedAt,
    reason,
  };
}

/**
 * Creates the exceptional-access review service over the caller-bearer
 * transport of `server/core-user.mjs`. Every method takes the caller's token
 * and throws `ApiError`; the request handler only shapes the route and inputs.
 */
export function createAccessReviewService({ core } = {}) {
  if (typeof core !== "function") throw new TypeError("a caller-bearer core transport is required");

  async function send(token, path, { method = "GET", body } = {}) {
    let response;
    try {
      response = await core(token, path, {
        method,
        ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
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
    /** The tenant review queue the caller's reviewer-group authority reaches. */
    async list(token) {
      const value = await jsonOf(await send(token, "/v1/exceptional-accesses"));
      if (!Array.isArray(value.tasks) || value.tasks.length > MAX_REVIEWS) throw unavailable();
      return { items: value.tasks.map(reviewOf) };
    },

    /** Records one conclusion for an access execution; the core checks the reviewer. */
    async review(token, executionId, input) {
      if (typeof executionId !== "string" || !UUID.test(executionId)) throw invalid();
      const { decision, reason } = decisionOf(input);
      const response = await send(token, `/v1/exceptional-accesses/${executionId}/review`, {
        method: "POST",
        body: { decision, reason },
      });
      return receiptOf(await jsonOf(response), executionId, reason);
    },
  };
}
