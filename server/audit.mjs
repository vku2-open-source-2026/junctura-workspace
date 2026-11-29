// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Audit inspection of the DX-OS tenant chain. The portal only forwards the
// documented inspection filters (`unit`, `action`, `actor`, `subjectId`,
// `from`, `to`) and the page/cursor pair, never an app or tenant selector.
// DX-OS decides authority from the caller's own bearer: a user without
// management `audit.read` receives 403 and this module never substitutes the
// application identity. Exports are the same authorized snapshot Core serves,
// first line included, so the chain head always travels with the NDJSON.
import { ApiError } from "./errors.mjs";

// `unit` is the DX-OS audit filter. The portal's verified-unit selector is
// `portalUnit` on these routes (consumed before this module) and is removed by
// the caller; `auditUnit` stays accepted for the early portal client.
const FILTERS = new Map([
  ["unit", "unit"],
  ["auditUnit", "unit"],
  ["action", "action"],
  ["actor", "actor"],
  ["subjectId", "subjectId"],
  ["from", "from"],
  ["to", "to"],
]);
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const ACTION = /^[a-z][a-z0-9_.-]{1,63}$/;
const SUBJECT = /^[^\u0000-\u001f\u007f]{1,255}$/u;
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;

const badQuery = () => new ApiError(400, "invalid_input");

function validateFilter(name, value) {
  if (name === "unit" && !UNIT.test(value)) throw badQuery();
  if (name === "action" && !ACTION.test(value)) throw badQuery();
  if ((name === "actor" || name === "subjectId") && !SUBJECT.test(value)) throw badQuery();
  if (name === "from" || name === "to") {
    if (!DATE_TIME.test(value) || Number.isNaN(Date.parse(value))) throw badQuery();
  }
}

function validateLimit(value) {
  if (!/^\d{1,3}$/.test(value)) throw badQuery();
  const limit = Number(value);
  if (limit < 1 || limit > 100) throw badQuery();
}

/** The validated query string shared by the list and export paths. */
function auditQuery(searchParams, { paged }) {
  const seen = new Set();
  const targets = new Set();
  const query = new URLSearchParams();
  for (const [name, value] of searchParams) {
    if (seen.has(name)) throw badQuery();
    seen.add(name);
    const target = FILTERS.get(name);
    if (target !== undefined) {
      if (targets.has(target)) throw badQuery();
      targets.add(target);
      validateFilter(target, value);
      query.set(target, value);
    } else if (paged && name === "limit") {
      validateLimit(value);
      query.set(name, value);
    } else if (paged && name === "cursor") {
      if (!CURSOR.test(value)) throw badQuery();
      query.set(name, value);
    } else {
      throw badQuery();
    }
  }
  const from = query.get("from");
  const to = query.get("to");
  if (from != null && to != null && Date.parse(from) > Date.parse(to)) throw badQuery();
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

/** The authorized list page path, with only the documented inspection parameters. */
export const auditEventsPath = searchParams => `/v1/audit-events${auditQuery(searchParams, { paged: true })}`;

/** The authorized NDJSON export path; the snapshot has no page or cursor. */
export const auditExportPath = searchParams => `/v1/audit-events:export${auditQuery(searchParams, { paged: false })}`;

/** The one page shape of `GET /v1/audit-events`; anything else is an unusable upstream answer. */
export function auditPageOf(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || !Array.isArray(value.items)
    || !(value.nextCursor === null || typeof value.nextCursor === "string")) {
    throw new ApiError(503, "junctura_unavailable");
  }
  return { items: value.items, nextCursor: value.nextCursor };
}

/** The verification answer: a boolean verdict, a chain head and the first break when any. */
export function auditVerificationOf(value) {
  const validHash = value?.headHash === null || (typeof value?.headHash === "string" && /^sha256:[0-9a-f]{64}$/.test(value.headHash));
  const firstBreak = value?.firstBreak;
  const validBreak = firstBreak === null || (firstBreak !== null && typeof firstBreak === "object" && !Array.isArray(firstBreak)
    && Number.isInteger(firstBreak.chainSeq) && typeof firstBreak.reason === "string"
    && (firstBreak.eventId === null || typeof firstBreak.eventId === "string"));
  if (value === null || typeof value !== "object" || Array.isArray(value)
    || typeof value.verified !== "boolean"
    || !Number.isInteger(value.entries) || value.entries < 0
    || !Number.isInteger(value.newlySealed) || value.newlySealed < 0
    || !validHash || !validBreak || typeof value.verifiedAt !== "string") {
    throw new ApiError(503, "junctura_unavailable");
  }
  return {
    verified: value.verified,
    entries: value.entries,
    newlySealed: value.newlySealed,
    headHash: value.headHash,
    firstBreak: firstBreak === null ? null : {
      chainSeq: firstBreak.chainSeq,
      eventId: firstBreak.eventId,
      reason: firstBreak.reason,
    },
    verifiedAt: value.verifiedAt,
  };
}
