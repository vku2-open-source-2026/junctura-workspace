// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Workspace #23: unified search over cases, coordination notices and unit
// documents. Cases are matched over the participant-scoped execution list
// (DX-OS does not index executions); notices and documents come from the
// DX-OS search index and are rechecked against the caller's audience and
// unit/share scope before they are returned. Cursors bind the query, the
// caller and the search type.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { createCaseService } from "../cases.mjs";
import { AuthError } from "../jwt.mjs";
import { WS_UNIT_DOCUMENTS_COLLECTION } from "../documents.mjs";
import { createSearchService } from "../search.mjs";
import { WS_NOTICES_COLLECTION } from "../workspace-api.mjs";

const TENANT = "junctura";
const UNIT = "truong";
const OTHER = "phong-giao-duc";
const SUBJECT = "login-42";
const STAMP = "2026-11-30T09:00:00.000Z";
const NOTICE_ID = "aa0b1c2d-3333-4444-8555-666677778899";
const DOCUMENT_ID = "6f7a8b9c-1111-4222-8333-444455556677";
const OBJECT_ID = "7f7a8b9c-1111-4222-8333-444455556677";
const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const EXECUTION_ID = "chuyentruong:12:1";

const staff = {
  username: "nv-truong",
  displayName: "Nguyễn Văn A",
  facility: UNIT,
  groups: [`/${UNIT}/hoc-vu`],
  canPublish: false,
};
const caller = { token: "good", staff, subject: SUBJECT };

const identity = (overrides = {}) => ({
  subject: SUBJECT,
  tenantId: TENANT,
  roles: ["core-reader"],
  preferredUsername: "Nguyễn Văn A",
  units: [UNIT],
  unitPaths: [{ id: UNIT, path: `/${TENANT}/${UNIT}` }],
  groups: [`/${UNIT}/hoc-vu`],
  ...overrides,
});

const noticeRecord = ({ id = NOTICE_ID, title = "Chuẩn bị số liệu", body = "Nội dung.", audienceKey = "all" } = {}) => ({
  id,
  collection: WS_NOTICES_COLLECTION,
  created_at: STAMP,
  data: {
    title,
    body,
    author: { displayName: "Phòng Điều phối", unit: OTHER },
    pinned: false,
    audienceKey,
  },
});

const documentRecord = ({ id = DOCUMENT_ID, name = "ke-hoach.pdf", unit = UNIT, sharedUnit, objectId = OBJECT_ID } = {}) => ({
  id,
  collection: WS_UNIT_DOCUMENTS_COLLECTION,
  created_at: STAMP,
  data: {
    unit,
    state: "available",
    name,
    mediaType: "application/pdf",
    size: 1024,
    objectId,
    labels: ["ke-hoach"],
    ...(sharedUnit ? { sharedUnit } : {}),
    uploadedBy: { displayName: "Nguyễn Văn A", unit },
  },
});

function fakeAppCore({ hits = [], notices = [], hiddenNotices = [], documents = [], objectDocuments = {}, down = false } = {}) {
  const state = { calls: [], searchQuery: null };
  const b64 = value => Buffer.from(String(value)).toString("base64url");
  const signed = value => `${b64(value)}.${b64("signature")}`;
  const offsetOf = cursor => Number(Buffer.from((cursor ?? "").split(".")[0], "base64url").toString("utf8") || 0);
  const request = async path => {
    state.calls.push(path);
    if (down) throw Object.assign(new Error("core down"), { status: 503 });
    if (path === "/v1/token-exchange") return Response.json({ access_token: "delegated-good", token_type: "Bearer", expires_in: 30 });
    if (path.startsWith("/v2/data-schemas/")) return Response.json({});
    if (path.startsWith("/v1/search?")) {
      const url = new URL(path, "http://core.invalid");
      state.searchQuery = url.searchParams.get("q");
      const offset = offsetOf(url.searchParams.get("cursor"));
      const size = Number(url.searchParams.get("limit"));
      const page = hits.slice(offset, offset + size);
      return Response.json({ items: page, nextCursor: offset + page.length < hits.length ? signed(offset + page.length) : null });
    }
    const noticePath = new RegExp(`^/v2/data/${WS_NOTICES_COLLECTION}/([0-9a-f-]{36})$`, "u").exec(path);
    if (noticePath) {
      const found = notices.find(item => item.id === noticePath[1]);
      return found ? Response.json(found) : Response.json({ error: "not_found" }, { status: 404 });
    }
    const documentPath = new RegExp(`^/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}/([0-9a-f-]{36})$`, "u").exec(path);
    if (documentPath) {
      const found = documents.find(item => item.id === documentPath[1]);
      return found ? Response.json(found) : Response.json({ error: "not_found" }, { status: 404 });
    }
    if (path.startsWith(`/v2/data/${WS_UNIT_DOCUMENTS_COLLECTION}?`)) {
      const url = new URL(path, "http://core.invalid");
      const where = url.searchParams.get("where[objectId]");
      const objectId = where ? JSON.parse(where.slice(3)) : null;
      const found = objectDocuments[objectId] ?? documents.find(item => item.data.objectId === objectId);
      return Response.json({ items: found ? [found] : [], nextCursor: null });
    }
    throw Object.assign(new Error(`unexpected ${path}`), { status: 500 });
  };
  return { state, junctura: { request }, fetcher: delegatedFetcher({ notices, hiddenNotices, search: request }) };
}

/** The delegated user calls: identity and the per-notice read that must stay in the caller's Core scope. */
function delegatedFetcher({ notices = [], hiddenNotices = [], search = null } = {}) {
  const hidden = new Set(hiddenNotices);
  return async (input, init = {}) => {
    const url = new URL(String(input));
    const authorization = new Headers(init.headers).get("authorization");
    if (url.pathname === "/v1/identity") {
      if (authorization !== "Bearer delegated-good") return Response.json({ error: "unauthorized" }, { status: 401 });
      return Response.json(identity());
    }
    if (url.pathname === "/v1/search" && search) {
      if (authorization !== "Bearer delegated-good") return Response.json({ error: "unauthorized" }, { status: 401 });
      try {
        return await search(`${url.pathname}${url.search}`);
      } catch (error) {
        return Response.json({ error: "unavailable" }, { status: error.status ?? 503 });
      }
    }
    const noticePath = new RegExp(`^/v2/data/${WS_NOTICES_COLLECTION}/([0-9a-f-]{36})$`, "u").exec(url.pathname);
    if (noticePath) {
      if (authorization !== "Bearer delegated-good") return Response.json({ error: "unauthorized" }, { status: 401 });
      const found = notices.find(item => item.id === noticePath[1]);
      if (!found || hidden.has(found.id)) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json(found);
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
}

function serviceOf(core, { cases = null, fetcher: fetchImpl = core.fetcher, expectedTenant = TENANT } = {}) {
  return createSearchService({
    junctura: core.junctura,
    juncturaUrl: "http://127.0.0.1:5190",
    expectedTenant,
    cases,
    fetcher: fetchImpl,
  });
}

const noticeHit = id => ({ type: "record", recordRef: { collection: WS_NOTICES_COLLECTION, id } });
const documentHit = id => ({ type: "record", recordRef: { collection: WS_UNIT_DOCUMENTS_COLLECTION, id } });
const objectHit = id => ({ type: "object", objectId: id });

test("an empty index and no cases answer an empty page", async () => {
  const core = fakeAppCore();
  const search = serviceOf(core);
  assert.deepEqual(await search.search(caller, { q: "không có gì", limit: "20" }), { items: [], nextCursor: null });
});

test("the Vietnamese query reaches DX-OS unchanged and every hit points at its source record", async () => {
  const core = fakeAppCore({
    hits: [noticeHit(NOTICE_ID), objectHit(OBJECT_ID)],
    notices: [noticeRecord()],
    documents: [documentRecord()],
  });
  const cases = {
    async search() {
      return {
        items: [{
          caseId: CASE_ID, executionId: EXECUTION_ID, recordType: "chuyen-truong", status: "running",
          senderUnit: UNIT, receiverUnit: OTHER, dueAt: null, overdue: false,
          createdAt: STAMP, updatedAt: STAMP, subject: "Chuyển trường cho em An",
        }],
        nextCursor: null,
      };
    },
  };
  const search = serviceOf(core, { cases });
  const page = await search.search(caller, { q: "  chuyển trường  ", limit: "10" });
  assert.equal(core.state.searchQuery, "chuyển trường");
  assert.deepEqual(page.items.map(item => item.type), ["case", "notice", "document"]);
  assert.deepEqual(page.items[0].target, { kind: "case", caseId: CASE_ID, executionId: EXECUTION_ID });
  assert.deepEqual(page.items[1].target, { kind: "notice", noticeId: NOTICE_ID });
  assert.deepEqual(page.items[2].target, { kind: "document", documentId: DOCUMENT_ID });
  assert.equal(page.items[0].title, "Chuyển trường cho em An");
  assert.equal(page.nextCursor, null);
});

test("a notice for another audience and a document of another unit never leave the permission check", async () => {
  const otherNotice = noticeRecord({ id: "bb0b1c2d-3333-4444-8555-666677778899", audienceKey: `unit/${OTHER}` });
  const otherDocument = documentRecord({ id: "8f7a8b9c-1111-4222-8333-444455556677", unit: OTHER, objectId: "9f7a8b9c-1111-4222-8333-444455556677" });
  const sharedDocument = documentRecord({
    id: "af7a8b9c-1111-4222-8333-444455556677",
    unit: OTHER,
    sharedUnit: UNIT,
    objectId: "bf7a8b9c-1111-4222-8333-444455556677",
  });
  const core = fakeAppCore({
    hits: [noticeHit(NOTICE_ID), noticeHit(otherNotice.id), documentHit(otherDocument.id), documentHit(sharedDocument.id)],
    notices: [noticeRecord(), otherNotice],
    documents: [otherDocument, sharedDocument],
  });
  const search = serviceOf(core);
  const page = await search.search(caller, { q: "so-lieu", type: "all", limit: "20" });
  assert.deepEqual(page.items.map(item => item.id), [NOTICE_ID, sharedDocument.id]);
  assert.ok(page.items.every(item => item.type !== "case"));
});

test("a notice the caller's delegated bearer cannot read is dropped instead of served from the app identity", async () => {
  const core = fakeAppCore({ hits: [noticeHit(NOTICE_ID)], notices: [noticeRecord()], hiddenNotices: [NOTICE_ID] });
  const search = serviceOf(core);
  assert.deepEqual(await search.search(caller, { q: "so-lieu", type: "notice" }), { items: [], nextCursor: null });
});

test("a caller whose delegated identity names another unit is refused before any result", async () => {
  const core = fakeAppCore({ notices: [noticeRecord()], hits: [noticeHit(NOTICE_ID)] });
  const search = serviceOf(core);
  const outsider = { ...caller, staff: { ...staff, facility: OTHER } };
  await assert.rejects(search.search(outsider, { q: "so-lieu" }), error => error.status === 403 && error.code === "forbidden");
});

test("index pagination resumes without repeating a result and the cursor is bound to the query", async () => {
  const first = noticeRecord({ id: "aa0b1c2d-3333-4444-8555-666677778801", title: "Tin một" });
  const second = noticeRecord({ id: "aa0b1c2d-3333-4444-8555-666677778802", title: "Tin hai" });
  const third = noticeRecord({ id: "aa0b1c2d-3333-4444-8555-666677778803", title: "Tin ba" });
  const core = fakeAppCore({ hits: [noticeHit(first.id), noticeHit(second.id), noticeHit(third.id)], notices: [first, second, third] });
  const search = serviceOf(core);
  const page1 = await search.search(caller, { q: "tin", type: "notice", limit: "2" });
  assert.deepEqual(page1.items.map(item => item.id), [first.id, second.id]);
  assert.ok(page1.nextCursor);
  const page2 = await search.search(caller, { q: "tin", type: "notice", limit: "2", cursor: page1.nextCursor });
  assert.deepEqual(page2.items.map(item => item.id), [third.id]);
  assert.equal(page2.nextCursor, null);
  await assert.rejects(
    search.search(caller, { q: "khac", type: "notice", limit: "2", cursor: page1.nextCursor }),
    error => error.status === 400 && error.code === "invalid_input",
  );
});

// ---------------------------------------------------------------- case search

const PACK = {
  manifest: {
    id: "edu",
    version: "0.1.0",
    workflows: [{
      id: "chuyentruong",
      name: "Chuyển trường",
      recordType: "chuyen-truong",
      senderUnitTypes: ["phong-giao-duc"],
      receiverUnitTypes: ["phong-giao-duc"],
      senderGroups: ["hoc-vu"],
      receiverGroups: ["van-thu"],
      open: { role: "hoc-vu", form: { fields: [] } },
      steps: [],
    }],
    recordTypes: [{ id: "chuyen-truong", name: "Chuyển trường" }],
    unitTypes: [{ id: "phong-giao-duc", name: "Phòng giáo dục" }],
    groups: [{ id: "hoc-vu", name: "Học vụ" }],
  },
  units: { units: [{ id: UNIT, unitType: "phong-giao-duc", name: "Trường học" }, { id: OTHER, unitType: "phong-giao-duc", name: "Phòng Giáo dục" }] },
  workflows: [],
};

const execution = (caseId, executionId, subject, senderUnit = UNIT, receiverUnit = OTHER) => ({
  caseId,
  id: executionId,
  definition: { id: "chuyentruong:1:1027", key: "chuyentruong", name: "Chuyển trường", version: 1 },
  status: "running",
  dueAt: "2026-12-01T09:00:00.000Z",
  startedAt: STAMP,
  updatedAt: STAMP,
  senderUnit,
  receiverUnit,
});

function caseCore(executions) {
  const calls = [];
  const b64 = value => Buffer.from(String(value)).toString("base64url");
  const offsetOf = cursor => Number(Buffer.from(cursor ?? "", "base64url").toString("utf8") || 0);
  const fetcher = async (input, init = {}) => {
    const url = new URL(String(input));
    const authorization = new Headers(init.headers).get("authorization");
    if (authorization !== "Bearer delegated-good") return Response.json({ error: "unauthorized" }, { status: 401 });
    calls.push(`${url.pathname}${url.search}`);
    if (url.pathname === "/v1/identity") return Response.json(identity());
    if (url.pathname === "/v1/workflows/executions") {
      const offset = offsetOf(url.searchParams.get("cursor"));
      const size = Number(url.searchParams.get("limit"));
      const page = executions.slice(offset, offset + size);
      return Response.json({
        items: page,
        nextCursor: offset + page.length < executions.length ? b64(offset + page.length) : null,
      });
    }
    const detail = /^\/v1\/workflows\/executions\/(.+)$/u.exec(url.pathname);
    if (detail) {
      const found = executions.find(item => item.id === decodeURIComponent(detail[1]));
      if (!found) return Response.json({ error: "not_found" }, { status: 404 });
      return Response.json({
        ...found,
        definitionId: found.definition.id,
        input: {
          subject: found.subject,
          openedBy: { displayName: "Nguyễn Văn A", unit: found.senderUnit },
          form: {},
        },
      });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  const junctura = {
    async request(path) {
      if (path === "/v1/token-exchange") return Response.json({ access_token: "delegated-good", token_type: "Bearer", expires_in: 30 });
      throw Object.assign(new Error(`unexpected ${path}`), { status: 500 });
    },
  };
  return { calls, fetcher, junctura };
}

test("case search matches Vietnamese with or without diacritics across execution pages", async () => {
  const first = execution(CASE_ID, EXECUTION_ID, "Chuyển trường cho em An");
  const second = execution("9f1d2c3a-1111-4222-8333-444455556667", "chuyentruong:13:1", "Thanh toán học phí");
  const third = execution("9f1d2c3a-1111-4222-8333-444455556668", "chuyentruong:14:1", "Chuyển trường cho em Bình");
  const core = caseCore([{ ...first, subject: "Chuyển trường cho em An" }, { ...second, subject: "Thanh toán học phí" }, { ...third, subject: "Chuyển trường cho em Bình" }]);
  const cases = createCaseService({
    junctura: core.junctura,
    juncturaUrl: "http://127.0.0.1:5190",
    expectedTenant: TENANT,
    pack: PACK,
    fetcher: core.fetcher,
  });
  const page = await cases.search(caller, { query: "chuyen truong cho em", limit: 2 });
  assert.deepEqual(page.items.map(item => item.caseId), [first.caseId, third.caseId]);
  assert.ok(page.nextCursor === null || typeof page.nextCursor === "string");
  assert.ok(core.calls.some(path => path.startsWith("/v1/workflows/executions?")));
});

test("GET /api/search accepts the documented query and refuses unknown or repeated parameters", async () => {
  const seen = [];
  const handler = createApp({
    verifyToken: async token => {
      if (token !== "good") throw new AuthError("bad token");
      return { sub: SUBJECT, preferred_username: staff.username };
    },
    staffFor: async () => ({ ok: true, staff }),
    fetchExecution: async () => ({ ok: true, status: 200 }),
    search: {
      async search(caller, input) {
        assert.equal(caller.token, "good");
        assert.equal(caller.subject, SUBJECT);
        seen.push(input);
        return { items: [], nextCursor: null };
      },
    },
  });
  const request = async (path, method = "GET") => {
    const req = Object.assign(Readable.from([]), { method, url: path, headers: { authorization: "Bearer good" } });
    let status, body;
    await handler(req, {
      writeHead(code) { status = code; },
      end(payload) { body = payload; },
    });
    return new Response(body, { status });
  };
  const response = await request(`/api/search?q=${encodeURIComponent("chuyển trường")}&type=case&limit=10`);
  assert.equal(response.status, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].q, "chuyển trường");
  assert.equal(seen[0].type, "case");
  assert.equal(seen[0].limit, "10");
  assert.equal((await request("/api/search?q=a&q=b")).status, 400);
  assert.equal((await request("/api/search?q=a&extra=1")).status, 400);
  assert.equal((await request("/api/search?q=a", "POST")).status, 404);
});

test("case search keeps the participant scope and rejects a cursor from another query", async () => {
  const only = execution(CASE_ID, EXECUTION_ID, "Chuyển trường cho em An");
  const core = caseCore([{ ...only, subject: "Chuyển trường cho em An" }]);
  const cases = createCaseService({
    junctura: core.junctura,
    juncturaUrl: "http://127.0.0.1:5190",
    expectedTenant: TENANT,
    pack: PACK,
    fetcher: core.fetcher,
  });
  const page = await cases.search(caller, { query: "chuyen", limit: 1 });
  assert.equal(page.items.length, 1);
  assert.equal(page.nextCursor, null);
  const firstPage = await cases.search(caller, { query: "chuyen", limit: 1, cursor: undefined });
  assert.equal(firstPage.items.length, 1);
  const cursor = Buffer.from(JSON.stringify({ f: "wrong", c: null })).toString("base64url");
  await assert.rejects(
    cases.search(caller, { query: "chuyen", limit: 1, cursor }),
    error => error.status === 400 && error.code === "invalid_input",
  );
});
