// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Unified full-text search over the cases, coordination notices and unit
// documents visible to one caller. DX-OS indexes the searchable fields of the
// app-owned record collections and the text of clean objects; workflow
// executions are not indexed, so case metadata is matched over the
// participant-scoped execution list instead.
//
// The search index is read under the enrolled backend application identity:
// the app owns the `ws_*` collections, and DX-OS scopes user-bearer reads by
// the writer's unit, which would hide a record from another participant of the
// same case. Before any result is released, the caller's delegated identity is
// verified against the selected unit and the session subject, and every hit is
// read again under the caller's live scope: a notice with the caller's
// delegated bearer so the Core unit and audience checks still apply, the
// owning or shared unit of a document, and the participant-scoped execution
// list for a case. A cursor is bound to the query, the caller and the search
// type, so it never widens the scope it was issued for.
import { createHash } from "node:crypto";
import { isVerifiedIdentity } from "./staff.mjs";
import {
  WS_NOTICES_COLLECTION,
  WS_NOTICES_SCHEMA,
  audienceKeysFor,
  noticeOf,
} from "./workspace-api.mjs";
import {
  WS_UNIT_DOCUMENTS_COLLECTION,
  WS_UNIT_DOCUMENTS_SCHEMA,
  documentOf,
  visibleTo,
} from "./documents.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const CURSOR = /^[A-Za-z0-9_-]{1,1024}$/;
// DX-OS search cursors are signed payloads separated by a dot, so the
// upstream cursor accepts that separator while the Workspace cursor stays in
// the contract's base64url alphabet.
const UPSTREAM_CURSOR = /^[A-Za-z0-9_.-]{1,1024}$/;
const QUERY = { min: 1, max: 256 };
const SEARCH_TYPES = new Set(["all", "case", "notice", "document"]);
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
const MAX_UPSTREAM_PAGES = 20;
const UPSTREAM_SEARCH = 100;
const DELEGATED_TIMEOUT = 10_000;

/** Service failure with the HTTP status and Workspace error code to answer with. */
export class SearchServiceError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "SearchServiceError";
    this.status = status;
    this.code = code;
  }
}

const invalidInput = () => new SearchServiceError(400, "invalid_input");
const unavailable = () => new SearchServiceError(503, "junctura_unavailable");
const within = (value, { min, max }) => typeof value === "string" && [...value].length >= min && [...value].length <= max;
const isCursor = value => typeof value === "string" && CURSOR.test(value);
const isUpstreamCursor = value => typeof value === "string" && UPSTREAM_CURSOR.test(value);
const signatureOf = value => createHash("sha256").update(JSON.stringify(value)).digest("base64url");
const encodeCursor = value => Buffer.from(JSON.stringify(value)).toString("base64url");

/** A page size of 1..100, the contract default of 50 when absent. */
function pageLimit(value) {
  if (value === null || value === undefined) return DEFAULT_LIMIT;
  if (typeof value !== "string" || !/^[0-9]{1,3}$/u.test(value)) throw invalidInput();
  const limit = Number(value);
  if (limit < 1 || limit > MAX_LIMIT) throw invalidInput();
  return limit;
}

/** The search query: trimmed, well formed and bounded like the upstream parameter. */
function searchQuery(value) {
  if (typeof value !== "string" || !value.isWellFormed()) throw invalidInput();
  const query = value.trim();
  if (!within(query, QUERY)) throw invalidInput();
  return query;
}

function searchType(value) {
  if (value === null || value === undefined) return "all";
  if (!SEARCH_TYPES.has(value)) throw invalidInput();
  return value;
}

/** A Workspace search cursor, bound to the query, caller and search type. */
function decodeCursor(cursor, signature) {
  if (!isCursor(cursor)) throw invalidInput();
  let value;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    throw invalidInput();
  }
  if (value === null || typeof value !== "object" || Array.isArray(value) || value.f !== signature) throw invalidInput();
  return value;
}

/** The gateway base URL: validated once at startup, never from request input. */
function gatewayBase(juncturaUrl) {
  let url;
  try {
    url = new URL(juncturaUrl);
  } catch {
    throw unavailable();
  }
  if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw unavailable();
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) throw unavailable();
  return url.origin;
}

/** The public search item of one visible notice. */
const noticeItemOf = notice => ({
  type: "notice",
  id: notice.id,
  title: notice.title,
  subtitle: [...notice.body].slice(0, 180).join(""),
  target: { kind: "notice", noticeId: notice.id },
});

/** The public search item of one visible unit document. */
const documentItemOf = document => ({
  type: "document",
  id: document.id,
  title: document.name,
  subtitle: document.labels.length > 0 ? document.labels.join(", ") : document.unit,
  target: { kind: "document", documentId: document.id },
});

/** The search item of one case summary. */
const caseItemOf = (summary, pack) => {
  const recordType = pack?.manifest?.recordTypes?.find(type => type.id === summary.recordType)?.name ?? summary.recordType;
  return {
    type: "case",
    id: summary.caseId,
    title: summary.subject,
    subtitle: recordType,
    target: {
      kind: "case",
      caseId: summary.caseId,
      executionId: summary.executionId,
    },
  };
};

const audienceKeyOf = notice => notice.audience.kind === "all" ? "all"
  : notice.audience.kind === "unit" ? `unit/${notice.audience.unit}`
    : `group/${notice.audience.unit}/${notice.audience.group}`;

/**
 * The unified search service. `junctura` is the enrolled backend SDK client
 * (app-owned collections, schema registration and token exchange); `cases` is
 * the same-client case service used for participant-scoped case metadata;
 * `pack` supplies the record-type labels.
 */
export function createSearchService({ junctura, juncturaUrl, expectedTenant, cases = null, pack = null, fetcher = fetch }) {
  if (typeof junctura?.request !== "function") throw new TypeError("junctura is required");
  if (typeof juncturaUrl !== "string" || !juncturaUrl) throw unavailable();
  if (typeof expectedTenant !== "string" || !expectedTenant) throw unavailable();
  if (typeof fetcher !== "function") throw new TypeError("fetcher must be a function");
  const base = gatewayBase(juncturaUrl);

  let schemasReady = null;
  const ensureSchemas = () => {
    schemasReady ??= (async () => {
      for (const [collection, schema] of [
        [WS_NOTICES_COLLECTION, WS_NOTICES_SCHEMA],
        [WS_UNIT_DOCUMENTS_COLLECTION, WS_UNIT_DOCUMENTS_SCHEMA],
      ]) {
        try {
          const response = await junctura.request(`/v2/data-schemas/${collection}`, { method: "PUT", json: schema });
          await response.body?.cancel();
        } catch {
          throw unavailable();
        }
      }
    })().catch(error => {
      schemasReady = null;
      throw error;
    });
    return schemasReady;
  };

  /** Exchange the caller's bearer and verify the delegated subject and selected unit. */
  async function authorize(caller) {
    let exchange;
    try {
      exchange = await junctura.request("/v1/token-exchange", { method: "POST", json: { subjectToken: caller.token } });
    } catch (error) {
      if (error?.status === 401) throw new SearchServiceError(401, "unauthorized");
      if (error?.status === 403) throw new SearchServiceError(403, "forbidden");
      throw unavailable();
    }
    let token;
    try {
      token = (await exchange.json())?.access_token;
    } catch {
      throw unavailable();
    }
    if (typeof token !== "string" || !token) throw unavailable();
    let response;
    try {
      response = await fetcher(new URL("/v1/identity", base), {
        headers: { accept: "application/json", authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
      });
    } catch {
      throw unavailable();
    }
    if (response.status === 401) throw new SearchServiceError(401, "unauthorized");
    if (response.status === 403) throw new SearchServiceError(403, "forbidden");
    let identity;
    try {
      identity = await response.json();
    } catch {
      throw unavailable();
    }
    if (response.status !== 200 || !isVerifiedIdentity(identity)) throw unavailable();
    if (identity.tenantId !== expectedTenant || identity.subject !== caller.subject
      || identity.units.length !== 1 || identity.units[0] !== caller.staff.facility) {
      throw new SearchServiceError(403, "forbidden");
    }
    return {
      bearer: token,
      unit: caller.staff.facility,
      keys: audienceKeysFor({
        facility: caller.staff.facility,
        groups: caller.staff.groups.filter(group => identity.groups.includes(group)),
      }),
    };
  }

  async function appJson(path) {
    let response;
    try {
      response = await junctura.request(path);
    } catch (error) {
      if (error?.status === 404) return null;
      throw error?.status === 400 ? invalidInput() : unavailable();
    }
    try {
      return await response.json();
    } catch {
      throw unavailable();
    }
  }

  /**
   * One record read under the caller's delegated bearer; null when Core hides
   * it from that caller. A notice is never served from the app credential,
   * because the Core unit isolation must keep applying on the way to the
   * record the board itself would show.
   */
  async function delegatedRecord(path, bearer) {
    let response;
    try {
      response = await fetcher(new URL(path, base), {
        headers: { accept: "application/json", authorization: `Bearer ${bearer}` },
        redirect: "error",
        signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
      });
    } catch {
      throw unavailable();
    }
    if (response.status === 401) throw new SearchServiceError(401, "unauthorized");
    if (response.status === 403 || response.status === 404) return null;
    if (response.status !== 200) throw unavailable();
    try {
      return await response.json();
    } catch {
      throw unavailable();
    }
  }

  /** One notice record rechecked under the caller's bearer and audience keys. */
  async function noticeById(id, scope) {
    const record = await delegatedRecord(`/v2/data/${WS_NOTICES_COLLECTION}/${id}`, scope.bearer);
    if (record === null) return null;
    const notice = noticeOf(record);
    if (!notice || notice.id !== id || !scope.keys.includes(audienceKeyOf(notice))) return null;
    return noticeItemOf(notice);
  }

  /** One available document record visible to the caller's unit, or null. */
  async function documentById(id, scope) {
    const record = await appJson(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}/${id}`);
    if (record === null) return null;
    const document = documentOf(record);
    if (!document || document.id !== id || document.state !== "available" || !visibleTo(document, scope.unit)) return null;
    return documentItemOf(document);
  }

  /** The document metadata record of one clean object, when the object belongs to the caller's visible documents. */
  async function documentByObject(objectId, scope) {
    const params = new URLSearchParams({
      limit: "1",
      "where[objectId]": `eq:${JSON.stringify(objectId)}`,
    });
    const page = await appJson(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}?${params}`);
    if (!page || !Array.isArray(page.items) || page.items.length === 0) return null;
    const document = documentOf(page.items[0]);
    if (!document || document.state !== "available" || !visibleTo(document, scope.unit)) return null;
    return documentItemOf(document);
  }

  /** One search hit resolved to a visible notice or document, or null. */
  async function itemOf(hit, type, scope) {
    if (hit?.type === "record") {
      const ref = hit.recordRef;
      if (!ref || typeof ref.collection !== "string" || !UUID.test(ref.id ?? "")) return null;
      if (ref.collection === WS_NOTICES_COLLECTION && (type === "all" || type === "notice")) {
        return noticeById(ref.id, scope);
      }
      if (ref.collection === WS_UNIT_DOCUMENTS_COLLECTION && (type === "all" || type === "document")) {
        return documentById(ref.id, scope);
      }
      return null;
    }
    if (hit?.type === "object" && (type === "all" || type === "document")) {
      if (!UUID.test(hit.objectId ?? "")) return null;
      return documentByObject(hit.objectId, scope);
    }
    return null;
  }

  /**
   * One page of the DX-OS search index, filtered to the requested source and
   * rechecked item by item. Filtered hits do not consume the page size, so the
   * cursor advances only over upstream pages that were fully read.
   */
  async function indexPage(caller, { query, type, limit, cursor }) {
    const scope = await authorize(caller);
    await ensureSchemas();
    const signature = signatureOf({ v: 1, kind: "index", q: query, type, unit: scope.unit, subject: caller.subject });
    let state = { f: signature, c: null };
    if (cursor !== null) {
      const decoded = decodeCursor(cursor, signature);
      if (!(decoded.c === null || isUpstreamCursor(decoded.c))) throw invalidInput();
      state = decoded;
    }
    const items = [];
    const seen = new Set();
    let pageCursor = state.c;
    let pages = 0;
    while (items.length < limit && pages < MAX_UPSTREAM_PAGES) {
      const remaining = Math.min(limit - items.length, UPSTREAM_SEARCH);
      const params = new URLSearchParams({ q: query, limit: String(remaining) });
      if (pageCursor) params.set("cursor", pageCursor);
      let page;
      try {
        page = await (async () => {
          // Notices are unit records written under the caller's delegated
          // bearer, so only that bearer's unit-scoped index can find them;
          // unit documents are app-global records found by the app credential.
          if (type === "notice") {
            const response = await fetcher(new URL(`/v1/search?${params}`, base), {
              headers: { accept: "application/json", authorization: `Bearer ${scope.bearer}` },
              redirect: "error",
              signal: AbortSignal.timeout(DELEGATED_TIMEOUT),
            });
            if (response.status === 400) throw Object.assign(new Error("invalid"), { status: 400 });
            if (response.status !== 200) throw new Error("unavailable");
            return await response.json();
          }
          const response = await junctura.request(`/v1/search?${params}`);
          return await response.json();
        })();
      } catch (error) {
        throw error?.status === 400 ? invalidInput() : unavailable();
      }
      if (!page || !Array.isArray(page.items) || page.items.length > remaining
        || !(page.nextCursor === null || isUpstreamCursor(page.nextCursor))) {
        throw unavailable();
      }
      for (const hit of page.items) {
        const item = await itemOf(hit, type, scope);
        if (!item) continue;
        const key = `${item.type}:${item.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push(item);
        if (items.length >= limit) break;
      }
      const next = page.nextCursor;
      if (items.length >= limit) {
        pageCursor = next;
        break;
      }
      pages += 1;
      if (!next) { pageCursor = null; break; }
      pageCursor = next;
    }
    return { items, nextCursor: pageCursor ? encodeCursor({ f: signature, c: pageCursor }) : null };
  }

  return Object.freeze({
    /** One page of the unified search: cases, notices and unit documents. */
    async search(caller, { q, type, limit, cursor = null }) {
      const query = searchQuery(q);
      const kind = searchType(type);
      const size = pageLimit(limit);
      const unit = caller?.staff?.facility;
      if (!UNIT.test(unit ?? "")) throw invalidInput();
      if (kind === "case") {
        if (!cases) throw unavailable();
        const page = await cases.search(caller, { query, limit: size, cursor });
        return {
          items: page.items.map(summary => caseItemOf(summary, pack)),
          nextCursor: page.nextCursor,
        };
      }
      if (kind === "notice" || kind === "document") {
        return indexPage(caller, { query, type: kind, limit: size, cursor });
      }

      const signature = signatureOf({ v: 2, kind: "unified", q: query, type: kind, unit, subject: caller.subject });
      let state = { f: signature, c: null, i: null, n: null };
      if (cursor !== null) {
        const decoded = decodeCursor(cursor, signature);
        const usable = value => value === null || value === false || isCursor(value);
        if (!usable(decoded.c) || !usable(decoded.i) || !usable(decoded.n)) throw invalidInput();
        state = decoded;
      }
      const caseItems = [];
      let caseCursor = state.c;
      if (cases && caseCursor !== false) {
        const casePage = await cases.search(caller, { query, limit: Math.ceil(size / 2), cursor: caseCursor });
        caseItems.push(...casePage.items.map(summary => caseItemOf(summary, pack)));
        caseCursor = casePage.nextCursor ?? false;
      } else {
        caseCursor = false;
      }
      // Documents come from the app-global index, notices from the caller's
      // unit-scoped index; each source keeps its own cursor.
      const indexItems = [];
      let indexCursor = state.i;
      let noticeCursor = state.n;
      if (noticeCursor !== false && size - caseItems.length > 0) {
        const page = await indexPage(caller, { query, type: "notice", limit: size - caseItems.length, cursor: noticeCursor });
        indexItems.push(...page.items);
        noticeCursor = page.nextCursor ?? false;
      }
      const left = size - caseItems.length - indexItems.length;
      if (indexCursor !== false && left > 0) {
        const page = await indexPage(caller, { query, type: "document", limit: left, cursor: indexCursor });
        indexItems.push(...page.items);
        indexCursor = page.nextCursor ?? false;
      }
      const items = [...caseItems, ...indexItems];
      const more = caseCursor !== false || indexCursor !== false || noticeCursor !== false;
      return {
        items,
        nextCursor: more ? encodeCursor({ f: signature, c: caseCursor, i: indexCursor, n: noticeCursor }) : null,
      };
    },
  });
}
