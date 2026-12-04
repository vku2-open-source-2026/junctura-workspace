// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Tier 3 notice board and directory reads on DX-OS. Every request carries the
// signed-in user's bearer: the Workspace exchanges it for a short-lived
// delegated bearer through the backend application identity and calls DX-OS on
// the user's behalf, so unit and group authority keeps being checked in the
// core. Notices are app-owned records in `ws_notices`; the collection schema
// (with the recipient and ordering indexes) is registered desired-state before
// the first read or write, like `server/pack-lifecycle.mjs` does for `ws_packs`.
// The directory has no name search upstream, so a `q` filter is applied here
// over the paged directory lists. Nothing is cached and nothing is logged.
import { createHash, randomUUID } from "node:crypto";

export const WS_NOTICES_COLLECTION = "ws_notices";

/** The documented ws_notices collection schema and its indexed fields. */
export const WS_NOTICES_SCHEMA = Object.freeze({
  schema: Object.freeze({
    type: "object",
    required: ["title", "body", "author", "pinned", "audienceKey"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 120 },
      body: { type: "string", minLength: 1, maxLength: 2000 },
      author: {
        type: "object",
        required: ["displayName", "unit"],
        properties: {
          displayName: { type: "string", minLength: 1, maxLength: 120 },
          unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
        },
      },
      pinned: { type: "boolean" },
      audienceKey: { type: "string", minLength: 3, maxLength: 135 },
    },
  }),
  indexed: ["audienceKey", "pinned"],
  uniqueKey: null,
  searchable: ["title", "body"],
  sensitive: [],
});

const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const isUnit = value => typeof value === "string" && UNIT.test(value);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;
const DIRECTORY_TYPES = new Set(["unit-types", "units", "groups", "members"]);
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const UPSTREAM_PAGE = 100;
const MAX_UPSTREAM_PAGES = 20;
const NOTICE_TITLE = { min: 1, max: 120 };
const NOTICE_BODY = { min: 1, max: 2000 };

export class WorkspaceError extends Error {
  constructor(status, code, requestId) {
    super(code);
    this.name = "WorkspaceError";
    this.status = status;
    this.code = code;
    if (typeof requestId === "string" && UUID.test(requestId)) this.requestId = requestId;
  }
}

const invalid = () => new WorkspaceError(400, "invalid_input");

/** The author line of a notice: the login plus the role that lets the account publish. */
const authorName = staff => {
  const role = (staff.roles ?? []).find(item => item.permissions?.includes("notices.publish"));
  return [...(role ? `${staff.displayName} · ${role.name}` : staff.displayName)].slice(0, 120).join("");
};
const unavailable = () => new WorkspaceError(503, "junctura_unavailable");
const lengthOf = value => [...String(value)].length;
const within = (value, { min, max }) => typeof value === "string" && value.isWellFormed()
  && lengthOf(value) >= min && lengthOf(value) <= max;

/** Case- and diacritic-insensitive text used by the directory name search. */
const foldName = value => value
  .normalize("NFD")
  .replace(/\p{Diacritic}/gu, "")
  .replace(/đ/gu, "d")
  .replace(/Đ/gu, "D")
  .toLocaleLowerCase("vi");

/** A page size of 1..100, the contract default of 50 when absent. */
function pageLimit(value) {
  if (value === null || value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== "string" || !/^[0-9]{1,3}$/u.test(value)) throw invalid();
  const limit = Number(value);
  if (limit < 1 || limit > MAX_LIMIT) throw invalid();
  return limit;
}

/** The opaque Workspace cursor: base64url JSON, bounded and only read locally. */
const decodeCursor = cursor => {
  if (typeof cursor !== "string" || !CURSOR.test(cursor)) throw invalid();
  let value;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalid();
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value;
};
const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString("base64url");
const filterSignature = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");

const audienceOf = key => {
  if (key === "all") return { kind: "all" };
  if (typeof key !== "string") return null;
  const [kind, unit, group, ...rest] = key.split("/");
  if (kind === "unit" && isUnit(unit) && group === undefined) return { kind, unit };
  if (kind === "group" && isUnit(unit) && isUnit(group) && rest.length === 0) return { kind, unit, group };
  return null;
};

/** One notice of a record, or null when the record is not a readable notice. */
export const noticeOf = record => {
  const data = record?.data;
  if (typeof record?.id !== "string" || !UUID.test(record.id) || !data) return null;
  const author = data.author;
  if (!within(author?.displayName, { min: 1, max: 120 }) || !isUnit(author.unit)) return null;
  if (!within(data.title, NOTICE_TITLE) || !within(data.body, NOTICE_BODY)) return null;
  const { created_at: createdAt } = record;
  const audience = audienceOf(data.audienceKey);
  if (!audience || typeof data.pinned !== "boolean" || typeof createdAt !== "string" || !Number.isFinite(Date.parse(createdAt))) return null;
  return {
    id: record.id,
    title: data.title,
    body: data.body,
    author: { displayName: author.displayName, unit: author.unit },
    pinned: data.pinned,
    audience,
    createdAt,
  };
};

/** The recipient targets visible to the caller: all, its unit and its unit's own groups. */
export const audienceKeysFor = ({ facility, groups }) => {
  const keys = new Set(["all", `unit/${facility}`]);
  for (const path of groups) {
    const key = `group${path}`;
    if (audienceOf(key)?.unit === facility) keys.add(key);
  }
  return [...keys].sort();
};

const audienceKeyOf = value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  const { kind, unit, group } = value;
  const size = Object.keys(value).length;
  if (kind === "all" && size === 1) return "all";
  if (kind === "unit" && size === 2 && isUnit(unit)) return `unit/${unit}`;
  if (kind === "group" && size === 3 && isUnit(unit) && isUnit(group)) return `group/${unit}/${group}`;
  throw invalid();
};

/** One directory entry of an upstream list item, with its searchable name. */
const directoryEntryOf = (type, item, unit) => {
  if (!item || typeof item !== "object" || Array.isArray(item)) return null;
  if (type === "unit-types") {
    return typeof item.unitType === "string" && UNIT.test(item.unitType) && within(item.name, { min: 1, max: 120 })
      ? { kind: "unit-type", unitType: item.unitType, name: item.name } : null;
  }
  if (type === "units") {
    return typeof item.unit === "string" && UNIT.test(item.unit) && typeof item.unitType === "string" && UNIT.test(item.unitType) && within(item.name, { min: 1, max: 120 })
      ? { kind: "unit", unit: item.unit, unitType: item.unitType, name: item.name } : null;
  }
  if (type === "groups") {
    return item.unit === unit && isUnit(item.group) && within(item.name, { min: 1, max: 120 })
      ? { kind: "group", unit: item.unit, group: item.group, name: item.name } : null;
  }
  const groups = Array.isArray(item.groups) ? item.groups.filter(group => typeof group === "string" && UNIT.test(group)) : [];
  return item.unit === unit && within(item.subject, { min: 1, max: 255 })
    ? { kind: "member", unit: item.unit, subject: item.subject, groups: [...new Set(groups)] } : null;
};

const directoryNameOf = entry => entry.kind === "member" ? entry.subject : entry.name;

const directoryPath = (type, unit, cursor) => {
  const base = type === "unit-types" ? "/v1/directory/unit-types"
    : type === "units" ? "/v1/directory/units"
      : `/v1/directory/units/${encodeURIComponent(unit)}/${type}`;
  const query = new URLSearchParams({ limit: String(UPSTREAM_PAGE) });
  if (cursor) query.set("cursor", cursor);
  return `${base}?${query}`;
};

/**
 * A Workspace-bound DX-OS caller. `junctura` is the backend SDK client (app
 * identity, used for schema registration and token exchange); `fetcher` is the
 * HTTP implementation used for the delegated user calls, injectable for tests.
 */
export function createWorkspace({ junctura, baseUrl, fetcher = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  if (typeof junctura?.request !== "function" || typeof baseUrl !== "string" || !baseUrl) throw new TypeError("junctura and baseUrl are required");
  if (typeof fetcher !== "function") throw new TypeError("fetcher must be a function");
  const origin = baseUrl.replace(/\/+$/u, "");
  let schemaReady = null;

  /** The app-owned ws_notices schema is registered desired-state before any read or write. */
  const ensureSchema = () => {
    schemaReady ??= (async () => {
      try {
        const response = await junctura.request(`/v2/data-schemas/${WS_NOTICES_COLLECTION}`, { method: "PUT", json: WS_NOTICES_SCHEMA });
        await response.body?.cancel();
      } catch {
        throw unavailable();
      }
    })().catch(error => {
      schemaReady = null;
      throw error;
    });
    return schemaReady;
  };

  /** A short-lived delegated bearer for this one user request. */
  const delegate = async token => {
    let response;
    try {
      response = await junctura.request("/v1/token-exchange", { method: "POST", json: { subjectToken: token } });
    } catch (error) {
      const status = Number(error?.status);
      if (status === 401 && error?.code !== "authentication_failed") throw new WorkspaceError(401, "unauthorized", error.requestId);
      if (status === 403) throw new WorkspaceError(403, "forbidden", error.requestId);
      throw unavailable();
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw unavailable();
    }
    if (!body || typeof body.access_token !== "string" || !body.access_token) throw unavailable();
    return body.access_token;
  };

  const failure = (status, code, requestId) => {
    if (status === 400) return invalid();
    if (status === 401) return new WorkspaceError(401, "unauthorized", requestId);
    if (status === 403) return new WorkspaceError(403, "forbidden", requestId);
    if (status === 404) return new WorkspaceError(404, "not_found");
    if (status === 409) return new WorkspaceError(409, "conflict");
    if (status === 412) return new WorkspaceError(412, "precondition_failed");
    if (status === 422) return code === "idempotency_key_reused" ? new WorkspaceError(422, "idempotency_key_reused") : invalid();
    return unavailable();
  };

  /** One delegated DX-OS call; refuses to leave the configured origin. */
  const call = async (delegated, path, init = {}) => {
    const url = new URL(path, origin);
    if (url.origin !== new URL(origin).origin || !/^\/v[12]\//u.test(url.pathname)) throw unavailable();
    let response;
    try {
      response = await fetcher(url, {
        ...init,
        headers: {
          accept: "application/json",
          ...(init.headers ?? {}),
          authorization: `Bearer ${delegated}`,
        },
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw unavailable();
    }
    if (!response.ok) {
      let code = null;
      try {
        const detail = await response.json();
        if (typeof detail?.error === "string") code = detail.error;
      } catch { /* the error body is optional */ }
      throw failure(response.status, code, response.headers.get("x-request-id"));
    }
    return response;
  };

  const jsonOf = async response => {
    try {
      return await response.json();
    } catch {
      throw unavailable();
    }
  };

  const pageOf = async (bearer, path, previousCursor) => {
    const body = await jsonOf(await call(bearer, path));
    const next = body?.nextCursor;
    if (!Array.isArray(body?.items) || (next !== null &&
      (typeof next !== "string" || !CURSOR.test(next) || next === previousCursor))) throw unavailable();
    return body;
  };

  const noticeBearer = async (token, staff, subject, write = false) => {
    const bearer = await delegate(token);
    const identity = await jsonOf(await call(bearer, "/v1/identity"));
    if (!Array.isArray(identity?.units) || identity.units.length !== 1 || !Array.isArray(identity.groups)
      || !identity.groups.every(group => typeof group === "string")) throw unavailable();
    if (identity.units[0] !== staff.facility || typeof subject !== "string" || !subject
      || identity.subject !== subject) throw new WorkspaceError(403, "forbidden");
    if (write && !staff.groups.every(group =>
      !group.startsWith(`/${staff.facility}/`) || identity.groups.includes(group))) {
      throw new WorkspaceError(403, "forbidden");
    }
    return { bearer, keys: audienceKeysFor({
      facility: staff.facility,
      groups: staff.groups.filter(group => identity.groups.includes(group)),
    }) };
  };

  return Object.freeze({
    /** One page of the visible notice board. */
    async listNotices({ token, staff, subject, limit, cursor = null }) {
      const size = pageLimit(limit);
      let state = { p: true, c: null };
      if (cursor !== null) state = decodeCursor(cursor);
      if (typeof state.p !== "boolean" || (state.c !== null &&
        (typeof state.c !== "string" || !CURSOR.test(state.c)))) throw invalid();
      const { bearer, keys } = await noticeBearer(token, staff, subject);
      const signature = filterSignature(keys);
      if (cursor !== null && state.a !== signature) throw invalid();
      await ensureSchema();
      const items = [];
      for (const pinned of state.p ? [true, false] : [false]) {
        const upstreamCursor = pinned === state.p ? state.c : null;
        const remaining = size - items.length;
        const query = new URLSearchParams({
          limit: String(remaining || 1),
          order: "desc",
          "where[audienceKey]": `in:${JSON.stringify(keys)}`,
          "where[pinned]": `eq:${pinned}`,
        });
        if (upstreamCursor) query.set("cursor", upstreamCursor);
        const path = `/v2/data/${WS_NOTICES_COLLECTION}?${query}`;
        const page = await pageOf(bearer, path, upstreamCursor).catch(error => {
          if (error instanceof WorkspaceError && error.status === 404) throw unavailable();
          throw error;
        });
        const visible = page.items.filter(record => keys.includes(record?.data?.audienceKey) && record.data.pinned === pinned)
          .map(noticeOf).filter(Boolean);
        if (remaining === 0 && (page.items.length > 0 || page.nextCursor)) {
          return { items, nextCursor: encodeCursor({ a: signature, p: pinned, c: upstreamCursor }) };
        }
        items.push(...visible.slice(0, remaining));
        if (page.nextCursor) return { items, nextCursor: encodeCursor({ a: signature, p: pinned, c: page.nextCursor }) };
      }
      return { items, nextCursor: null };
    },

    /** One notice addressed to the caller, or 404 when it is outside the verified audience. */
    async getNotice({ token, staff, subject, noticeId }) {
      if (!UUID.test(noticeId)) throw invalid();
      const { bearer, keys } = await noticeBearer(token, staff, subject);
      await ensureSchema();
      const response = await call(bearer, `/v2/data/${WS_NOTICES_COLLECTION}/${noticeId}`);
      const notice = noticeOf(await jsonOf(response));
      if (!notice || notice.id !== noticeId) throw unavailable();
      if (!keys.includes(audienceKeyOf(notice.audience))) throw new WorkspaceError(404, "not_found");
      return notice;
    },

    /** Publish one notice as the caller's verified unit; returns the stored notice. */
    async publishNotice({ token, staff, subject, input, idempotencyKey = null }) {
      if (!within(input?.title, NOTICE_TITLE) || !within(input?.body, NOTICE_BODY)) throw invalid();
      if (Object.keys(input).some(field => !["title", "body", "audience", "pinned"].includes(field))) throw invalid();
      if (input.pinned !== undefined && typeof input.pinned !== "boolean") throw invalid();
      const audienceKey = audienceKeyOf(input.audience);
      if (idempotencyKey !== null && !UUID.test(idempotencyKey)) throw invalid();
      const { bearer } = await noticeBearer(token, staff, subject, true);
      await ensureSchema();
      const data = {
        title: input.title,
        body: input.body,
        author: { displayName: authorName(staff), unit: staff.facility },
        pinned: input.pinned === true,
        audienceKey,
      };
      const response = await call(bearer, `/v2/data/${WS_NOTICES_COLLECTION}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey ?? randomUUID(),
        },
        body: JSON.stringify({ data }),
      });
      const notice = noticeOf(await jsonOf(response));
      if (!notice) throw unavailable();
      return notice;
    },

    /** Set the pinned flag of one notice; the caller's publication right is checked by the route. */
    async pinNotice({ token, staff, subject, noticeId, pinned }) {
      if (!UUID.test(noticeId) || typeof pinned !== "boolean") throw invalid();
      const { bearer, keys } = await noticeBearer(token, staff, subject, true);
      await ensureSchema();
      const path = `/v2/data/${WS_NOTICES_COLLECTION}/${noticeId}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await call(bearer, path);
        const record = await jsonOf(current);
        const notice = noticeOf(record);
        if (!notice || notice.id !== noticeId) throw unavailable();
        if (!keys.includes(record.data.audienceKey)) throw new WorkspaceError(404, "not_found");
        if (notice.pinned === pinned) return notice;
        const etag = current.headers.get("etag");
        if (!etag || !/^"[^"]+"$/u.test(etag)) throw unavailable();
        try {
          const response = await call(bearer, path, {
            method: "PATCH",
            headers: {
              "content-type": "application/json",
              "if-match": etag,
            },
            body: JSON.stringify({ data: { ...record.data, pinned } }),
          });
          const updated = await jsonOf(response);
          const result = noticeOf(updated);
          if (result?.id !== noticeId || result.pinned !== pinned
            || updated.data.audienceKey !== record.data.audienceKey) throw unavailable();
          return result;
        } catch (error) {
          if (error instanceof WorkspaceError && error.status === 412) {
            if (attempt === 0) continue;
            throw new WorkspaceError(409, "conflict");
          }
          throw error;
        }
      }
      throw unavailable();
    },

    /** One page of directory entries, filtered by name and scoped by the caller's own token. */
    async listDirectory({ token, type = "units", q = null, unit = null, limit, cursor = null }) {
      const size = pageLimit(limit);
      if (!DIRECTORY_TYPES.has(type)) throw invalid();
      const targetUnit = type === "groups" || type === "members" ? unit : null;
      if (unit !== null && !isUnit(unit)) throw invalid();
      if ((type === "groups" || type === "members") && !targetUnit) throw invalid();
      const text = typeof q === "string" ? q.trim() : "";
      if (q !== null && !within(q, { min: 1, max: 120 })) throw invalid();
      const needle = text ? foldName(text) : null;
      const signature = { d: filterSignature([type, needle, targetUnit]) };
      let state = { ...signature, c: null, s: 0 };
      if (cursor !== null && cursor !== undefined) {
        const decoded = decodeCursor(cursor);
        if (decoded.d !== signature.d
          || (decoded.c !== null && (typeof decoded.c !== "string" || !CURSOR.test(decoded.c)))
          || !Number.isInteger(decoded.s) || decoded.s < 0 || decoded.s > UPSTREAM_PAGE) throw invalid();
        state = { ...signature, c: decoded.c, s: decoded.s };
      }
      const delegated = await delegate(token);
      const items = [];
      let pageCursor = state.c;
      let skip = state.s;
      let nextState = null;
      let done = false;
      for (let fetched = 0; fetched < MAX_UPSTREAM_PAGES; fetched++) {
        const body = await pageOf(delegated, directoryPath(type, targetUnit, pageCursor), pageCursor);
        const matches = body.items
          .map(item => directoryEntryOf(type, item, targetUnit))
          .filter(entry => entry !== null)
          .filter(entry => needle === null || foldName(directoryNameOf(entry)).includes(needle));
        const nextPage = body.nextCursor;
        if (skip >= matches.length) {
          skip -= matches.length;
          if (nextPage) { pageCursor = nextPage; continue; }
          done = true;
          break;
        }
        let index = skip;
        skip = 0;
        while (index < matches.length && items.length < size) {
          items.push(matches[index]);
          index += 1;
        }
        if (items.length >= size) {
          if (index < matches.length) {
            nextState = { ...signature, c: pageCursor, s: index };
            done = true;
            break;
          }
          if (nextPage) {
            // The requested page is complete at the end of this upstream page:
            // look ahead for the first page that still has a match, so
            // nextCursor is null exactly when no match remains.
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
      if (!done) nextState = { ...signature, c: pageCursor, s: skip };
      return { items, nextCursor: nextState ? encodeCursor(nextState) : null };
    },
  });
}
