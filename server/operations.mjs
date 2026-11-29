// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Operations case counts for the coordinating space. Every figure comes from
// the DX-OS aggregate API over the Workspace-owned `ws_cases` mirror, never
// from a local roll-up. The aggregate response carries its `source` (owner,
// collection, measure, group dimension, filters and UTC creation bounds), so
// the screen can show a query the reader can replay against the same access.
// DX-OS applies the caller's unit and group scope; this module never widens it
// and never queries with the application identity.
import { ApiError } from "./errors.mjs";

/** The Workspace-owned case mirror documented in docs/API.md. */
export const CASE_COLLECTION = "ws_cases";

/** The resolved owner DX-OS reports in every aggregate `source`: an app UUID. */
const OWNER_APP_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/**
 * The public dimensions of the report. A dimension with no groupBy is the
 * overall count. Day buckets are UTC days of the mirror creation time.
 */
export const OPERATIONS_DIMENSIONS = Object.freeze([
  Object.freeze({ id: "status", groupBy: "status" }),
  Object.freeze({ id: "recordType", groupBy: "recordType" }),
  Object.freeze({ id: "senderUnit", groupBy: "senderUnit" }),
  Object.freeze({ id: "receiverUnit", groupBy: "receiverUnit" }),
  Object.freeze({ id: "day", groupBy: "day(createdAt)" }),
]);

/**
 * The exact aggregate request path for one dimension; `null` is the overall
 * count. `ownerAppId` is deliberately absent: it defaults to the calling app,
 * which is the Workspace application the caller's verified client belongs to,
 * so DX-OS resolves the owner of `ws_cases` itself and reports it in `source`.
 */
const aggregatePath = (groupBy = null) =>
  `/v2/data/${CASE_COLLECTION}/aggregate?count${groupBy === null ? "" : `&groupBy=${encodeURIComponent(groupBy)}`}`;

const isCount = value => Number.isSafeInteger(value) && value >= 0;

/** One aggregate answer, reduced to the count groups and the replayable source. */
function aggregateOf(path, value, ownerAppId, groupBy = null) {
  const { source } = value ?? {};
  const field = groupBy === "day(createdAt)" ? "createdAt" : groupBy;
  const day = groupBy === "day(createdAt)";
  const group = source?.groupBy?.[0];
  if (!isCount(value?.count) || !Array.isArray(value.groups)
    || source?.collection !== CASE_COLLECTION
    || typeof source.ownerAppId !== "string" || !OWNER_APP_ID.test(source.ownerAppId)
    || (ownerAppId !== null && source.ownerAppId !== ownerAppId) || source.measure !== "count"
    || source.field !== null || source.createdFrom !== null || source.createdTo !== null
    || !Array.isArray(source.filters) || source.filters.length !== 0
    || !Array.isArray(source.groupBy) || source.groupBy.length !== (field === null ? 0 : 1)
    || (field !== null && (group?.field !== field || group.day !== day))
    || (field === null && value.groups.length !== 0)) {
    throw new ApiError(503, "junctura_unavailable");
  }
  const items = value.groups.map(group => {
    if (!Array.isArray(group?.key) || group.key.length !== 1
      || (typeof group.key[0] !== "string" && group.key[0] !== null) || !isCount(group.count)) {
      throw new ApiError(503, "junctura_unavailable");
    }
    return { key: group.key, count: group.count };
  });
  if (field !== null && items.reduce((sum, item) => sum + item.count, 0) !== value.count) {
    throw new ApiError(503, "junctura_unavailable");
  }
  return { count: value.count, items, source, query: path };
}

/**
 * Reads the overall count and every dimension with the caller's bearer.
 * `readJson(path)` is the authenticated Core read supplied by app.mjs; it
 * throws ApiError for authorization, input and availability failures.
 */
export async function readOperationsSummary({ readJson, now = () => new Date() }) {
  const totalPath = aggregatePath();
  const paths = OPERATIONS_DIMENSIONS.map(dimension => aggregatePath(dimension.groupBy));
  const [total, ...dimensions] = await Promise.all([
    readJson(totalPath),
    ...paths.map(readJson),
  ]);
  const overall = aggregateOf(totalPath, total, null);
  const ownerAppId = overall.source.ownerAppId;
  return {
    collection: CASE_COLLECTION,
    generatedAt: now().toISOString(),
    total: { count: overall.count, source: overall.source, query: overall.query },
    dimensions: OPERATIONS_DIMENSIONS.map((dimension, index) => {
      const aggregate = aggregateOf(paths[index], dimensions[index], ownerAppId, dimension.groupBy);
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
