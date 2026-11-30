// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Operations case counts for the coordinating space. Every figure comes from
// the DX-OS workflow execution aggregate API, never from a local roll-up or a
// separate case mirror. The aggregate response carries its `source` (resource,
// scope, tenant, application, grouping and filters), so the screen can show a
// query the reader can replay against the same access. The caller's token is
// exchanged for a short-lived delegated bearer by the case service before this
// module runs; DX-OS applies that caller's unit and group participation before
// counting, and this module never widens it and never queries with the
// application identity.
import { ApiError } from "./errors.mjs";

/** The DX-OS aggregate resource every figure comes from. */
export const EXECUTION_RESOURCE = "workflow_executions";

/** The delegated participant scope the aggregate must report. */
const DELEGATED_SCOPE = "delegated-participant";

/** The public dimensions of the report. A dimension with no groupBy is the overall count. */
export const OPERATIONS_DIMENSIONS = Object.freeze([
  Object.freeze({ id: "status", groupBy: "status", field: "status" }),
  Object.freeze({ id: "recordType", groupBy: "definitionKey", field: "definitionKey" }),
  Object.freeze({ id: "senderUnit", groupBy: "senderUnit", field: "senderUnit" }),
  Object.freeze({ id: "receiverUnit", groupBy: "receiverUnit", field: "receiverUnit" }),
  Object.freeze({ id: "day", groupBy: "startDay", field: "startDay" }),
]);

const STATUSES = new Set(["running", "completed", "cancelled"]);
const TENANT_ID = /^[a-z][a-z0-9-]{0,62}$/;
const APP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The exact aggregate request path for one dimension; `null` is the overall count. */
const aggregatePath = dimension =>
  `/v1/workflows/executions:aggregate${dimension === null ? "" : `?groupBy=${encodeURIComponent(dimension.groupBy)}`}`;

const isCount = value => Number.isSafeInteger(value) && value >= 0;

const isDateTime = value => typeof value === "string"
  && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  && Number.isFinite(Date.parse(value));

const isDay = value => {
  if (typeof value !== "string" || !DAY.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

/** One group value of a requested dimension, accepting the contract's null key. */
function isGroupValue(field, value) {
  if (value === null) return true;
  if (typeof value !== "string" || !value.isWellFormed()) return false;
  if (field === "status") return STATUSES.has(value);
  if (field === "definitionKey") return value.length >= 1 && value.length <= 128;
  if (field === "senderUnit" || field === "receiverUnit") return UNIT.test(value);
  if (field === "startDay") return isDay(value);
  return false;
}

/** The reported scope must be exactly the query this module sent, with no hidden filter. */
function isSource(source, groupBy) {
  const expected = groupBy === null ? [] : [groupBy];
  return source !== null && typeof source === "object" && !Array.isArray(source)
    && source.resource === EXECUTION_RESOURCE
    && source.scope === DELEGATED_SCOPE
    && typeof source.tenantId === "string" && TENANT_ID.test(source.tenantId)
    && (source.appId === null || (typeof source.appId === "string" && APP_ID.test(source.appId)))
    && Array.isArray(source.groupBy) && source.groupBy.length === expected.length
    && source.groupBy.every((field, index) => field === expected[index])
    && source.from === null && source.to === null
    && source.status === null && source.definitionKey === null;
}

/** One aggregate answer, reduced to the count groups and the replayable source. */
function aggregateOf(path, value, dimension) {
  const { rows, total, source, generatedAt } = value ?? {};
  const field = dimension?.field ?? null;
  if (!Array.isArray(rows) || !isCount(total) || !isSource(source, dimension?.groupBy ?? null)
    || !isDateTime(generatedAt)) {
    throw new ApiError(503, "junctura_unavailable");
  }
  const seen = new Set();
  const items = rows.map(row => {
    const keys = row !== null && typeof row === "object" && !Array.isArray(row) ? Object.keys(row) : [];
    if (keys.length !== (field === null ? 1 : 2) || !keys.includes("count")
      || (field !== null && !keys.includes(field)) || !isCount(row.count)
      || (field !== null && !isGroupValue(field, row[field]))) {
      throw new ApiError(503, "junctura_unavailable");
    }
    const key = field === null ? [] : [row[field]];
    const identity = JSON.stringify(key);
    if (seen.has(identity)) throw new ApiError(503, "junctura_unavailable");
    seen.add(identity);
    return { key, count: row.count };
  });
  if (field === null) {
    if (rows.length !== (total === 0 ? 0 : 1) || (rows.length === 1 && rows[0].count !== total)) {
      throw new ApiError(503, "junctura_unavailable");
    }
  } else if (items.reduce((sum, item) => sum + item.count, 0) !== total) {
    throw new ApiError(503, "junctura_unavailable");
  }
  return { total, items, source, generatedAt, query: path };
}

/** Both answers must describe the same caller scope; a mixed report is unusable. */
const sameScope = (left, right) => left.scope === right.scope
  && left.tenantId === right.tenantId && left.appId === right.appId;

/**
 * Reads the overall count and every dimension with the delegated bearer.
 * `readJson(path)` is the authenticated delegated Core read supplied by the
 * case service; it throws ApiError for authorization, input and availability
 * failures.
 */
export async function readOperationsSummary({ readJson }) {
  const totalPath = aggregatePath(null);
  const paths = OPERATIONS_DIMENSIONS.map(aggregatePath);
  const [totalAnswer, ...dimensionAnswers] = await Promise.all([
    readJson(totalPath),
    ...paths.map(readJson),
  ]);
  const overall = aggregateOf(totalPath, totalAnswer, null);
  return {
    resource: EXECUTION_RESOURCE,
    generatedAt: overall.generatedAt,
    total: { count: overall.total, source: overall.source, query: overall.query },
    dimensions: OPERATIONS_DIMENSIONS.map((dimension, index) => {
      const aggregate = aggregateOf(paths[index], dimensionAnswers[index], dimension);
      if (!sameScope(overall.source, aggregate.source)) throw new ApiError(503, "junctura_unavailable");
      return {
        id: dimension.id,
        groupBy: dimension.groupBy,
        items: aggregate.items,
        source: aggregate.source,
        query: aggregate.query,
      };
    }),
  };
}
