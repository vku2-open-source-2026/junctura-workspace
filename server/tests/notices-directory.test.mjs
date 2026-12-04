// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Route tests of the Tier 3 notice board and directory API. The Workspace
// runs against the real HTTP handler with a mock DX-OS core: the backend SDK
// client answers schema registration and token exchange, and the injectable
// fetcher answers the delegated user calls. The HTTP handler runs in process.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { createWorkspace, WS_NOTICES_COLLECTION, WS_NOTICES_SCHEMA } from "../workspace-api.mjs";

const NOW = () => new Date("2026-11-29T01:02:03.000Z");
const STAMP = "2026-11-29T01:02:03.000Z";
const STAFF = { username: "nv-truong", displayName: "Nguyễn Văn A", facility: "truong", groups: ["/truong/hoc-vu"], canPublish: true };
const AUTH = { authorization: "Bearer good" };

const record = ({ id = randomUUID(), data: { createdAt, ...data }, version = 1, created_at = createdAt ?? STAMP }) => ({
  id,
  collection: WS_NOTICES_COLLECTION,
  data,
  created_at,
  etag: `"v${version}"`,
  version,
});

const noticeData = ({ title = "Tin", body = "Nội dung.", audienceKind = "all", audienceUnit, audienceGroup, pinned = false, createdAt = "2026-11-20T08:00:00Z", author = { displayName: "Phòng Điều phối", unit: "so-y-te" } } = {}) => ({
  title,
  body,
  author,
  pinned,
  audienceKey: audienceKind === "all" ? "all" : [audienceKind, audienceUnit, audienceGroup].filter(Boolean).join("/"),
  createdAt,
});

/** A stateful mock of the DX-OS endpoints the Workspace composes. */
function createCore({
  notices = [],
  unitTypes = [
    { unitType: "benh-vien", name: "Bệnh viện" },
    { unitType: "phong-giao-duc", name: "Phòng giáo dục" },
  ],
  units = [
    { unit: "benh-vien-a", unitType: "benh-vien", name: "Bệnh viện A" },
    { unit: "benh-vien-b", unitType: "benh-vien", name: "Bệnh viện B" },
    { unit: "truong", unitType: "phong-giao-duc", name: "Trường học" },
  ],
  groups = { truong: [{ unit: "truong", group: "hoc-vu", name: "Học vụ" }, { unit: "truong", group: "van-thu", name: "Văn thư" }] },
  members = { truong: [{ unit: "truong", subject: "nguyen-van-a", groups: ["hoc-vu"] }, { unit: "truong", subject: "tran-thi-b", groups: ["van-thu"] }] },
  directoryPageSize = 2,
  noticePageSize = 100,
  denyDirectory = false,
  denyExchange = false,
  down = false,
  failFirstPatch = false,
  malformedList = false,
  missingEtag = false,
  ignoreAudienceFilter = false,
  delegatedIdentity = { subject: "login-42", units: ["truong"], groups: ["/truong/hoc-vu"] },
} = {}) {
  const state = {
    notices: notices.map(record),
    schemas: [],
    calls: [],
    delegated: [],
    exchanges: 0,
    patches: 0,
    page: directoryPageSize,
    noticePage: noticePageSize,
  };
  const receipts = new Map();
  const decode = value => Number(Buffer.from(value ?? "", "base64url").toString("utf8") || 0);
  const encode = value => Buffer.from(String(value)).toString("base64url");

  const junctura = {
    async request(path, options = {}) {
      state.calls.push(`${options.method ?? "GET"} ${path}`);
      if (down) throw Object.assign(new Error("core down"), { status: 0 });
      if (path === `/v2/data-schemas/${WS_NOTICES_COLLECTION}`) {
        state.schemas.push(options.json);
        return Response.json({ collection: WS_NOTICES_COLLECTION, ...options.json });
      }
      if (path === "/v1/token-exchange") {
        state.exchanges += 1;
        if (denyExchange) throw Object.assign(new Error("not assigned"), { status: 403, code: "forbidden" });
        return Response.json({ access_token: `delegated:${options.json.subjectToken}`, token_type: "Bearer", expires_in: 30 });
      }
      throw new Error(`unexpected backend path ${path}`);
    },
  };

  const pageOf = (items, url, size) => {
    const offset = decode(url.searchParams.get("cursor"));
    const page = items.slice(offset, offset + Math.min(size, Number(url.searchParams.get("limit"))));
    const next = offset + page.length < items.length ? encode(offset + page.length) : null;
    return { items: page, nextCursor: next };
  };

  const whereOf = url => {
    const conditions = {};
    for (const [key, value] of url.searchParams) {
      const field = /^where\[([A-Za-z_][A-Za-z0-9_]{0,63})\]$/u.exec(key)?.[1];
      if (!field) continue;
      const [, operator, operand] = /^(eq|in):(.+)$/.exec(value);
      conditions[field] = { operator, operand: JSON.parse(operand) };
    }
    return conditions;
  };

  const fetcher = async (input, init = {}) => {
    const url = input instanceof URL ? input : new URL(String(input));
    const method = init.method ?? "GET";
    state.delegated.push(`${method} ${url.pathname}${url.search}`);
    if (down) throw new TypeError("network unreachable");
    const authorization = new Headers(init.headers).get("authorization");
    if (authorization !== "Bearer delegated:good") return Response.json({ error: "unauthorized" }, { status: 401 });
    if (url.pathname === "/v1/identity") return Response.json(delegatedIdentity);

    if (url.pathname === `/v2/data/${WS_NOTICES_COLLECTION}`) {
      if (method === "POST") {
        const key = new Headers(init.headers).get("idempotency-key");
        assert.ok(key, "strict DX-OS mode requires a create key");
        const previous = receipts.get(key);
        if (previous) {
          if (previous.body !== init.body) return Response.json({ error: "idempotency_key_reused" }, { status: 422 });
          return Response.json(previous.created, { status: 201 });
        }
        const body = JSON.parse(init.body);
        const created = record({ data: body.data });
        state.notices.push(created);
        receipts.set(key, { body: init.body, created: structuredClone(created) });
        return Response.json(created, { status: 201 });
      }
      const conditions = whereOf(url);
      const matching = state.notices.filter(item => Object.entries(conditions).every(([field, { operator, operand }]) => {
        if (field === "audienceKey" && ignoreAudienceFilter) return true;
        return operator === "in" ? operand.includes(item.data[field]) : item.data[field] === operand;
      }));
      assert.equal(url.searchParams.get("order"), "desc");
      matching.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      if (malformedList) return Response.json({ nope: true });
      return Response.json(pageOf(matching, url, state.noticePage));
    }

    const idPath = new RegExp(`^/v2/data/${WS_NOTICES_COLLECTION}/([0-9a-f-]{36})$`, "u").exec(url.pathname);
    if (idPath) {
      const found = state.notices.find(item => item.id === idPath[1]);
      if (!found) return Response.json({ error: "not_found" }, { status: 404 });
      if (method === "GET") return Response.json(found, { headers: missingEtag ? {} : { etag: found.etag } });
      if (method === "PATCH") {
        state.patches += 1;
        if (failFirstPatch && state.patches === 1) return Response.json({ error: "precondition_failed" }, { status: 412 });
        if (new Headers(init.headers).get("if-match") !== found.etag) return Response.json({ error: "precondition_failed" }, { status: 412 });
        found.data = JSON.parse(init.body).data;
        found.version += 1;
        found.etag = `"v${found.version}"`;
        return Response.json(found, { headers: { etag: found.etag } });
      }
    }

    if (url.pathname.startsWith("/v1/directory/")) {
      if (denyDirectory) return Response.json({ error: "forbidden" }, { status: 403 });
      if (url.pathname === "/v1/directory/unit-types") return Response.json(pageOf(unitTypes, url, state.page));
      if (url.pathname === "/v1/directory/units") return Response.json(pageOf(units, url, state.page));
      const match = /^\/v1\/directory\/units\/([a-z][a-z0-9-]{1,63})\/(groups|members)$/u.exec(url.pathname);
      if (match) {
        const source = match[2] === "groups" ? groups[match[1]] ?? [] : members[match[1]] ?? [];
        return Response.json(pageOf(source, url, state.page));
      }
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };

  return { state, junctura, fetcher };
}

function deps(core, { staff = STAFF } = {}) {
  return {
    junctura: core.junctura,
    verifyToken: async token => {
      if (token !== "good") throw new AuthError("bad token");
      return { sub: "login-42", preferred_username: staff.username };
    },
    staffFor: async (_token, _claims, unit) => unit && unit !== staff.facility
      ? { ok: false, status: 403, code: "forbidden" }
      : { ok: true, staff },
    fetchExecution: async () => ({ ok: true, status: 200 }),
    workspace: createWorkspace({ junctura: core.junctura, baseUrl: "http://core.test", fetcher: core.fetcher }),
    now: NOW,
  };
}

function withHandler(core, run, options) {
  const handler = createApp(deps(core, options));
  return run(async (url, { headers, method = "GET", body }) => {
    const req = Object.assign(Readable.from(body ? [Buffer.from(body)] : []), { method, url, headers });
    let status, responseHeaders, responseBody;
    await handler(req, {
      writeHead(code, headers) { status = code; responseHeaders = headers; },
      end(body) { responseBody = body; },
    });
    return new Response(responseBody, { status, headers: responseHeaders });
  });
}

const get = (request, path, headers = AUTH) => request(path, { headers });
const post = (request, path, body, headers = AUTH) => request(path, {
  method: "POST",
  headers: { ...headers, "content-type": "application/json" },
  body: JSON.stringify(body),
});

test("GET /api/notices registers the indexed schema and returns only the caller's recipients, pinned first", async () => {
  const core = createCore({
    notices: [
      { data: noticeData({ title: "Mọi đơn vị cũ", pinned: true, createdAt: "2026-11-20T08:00:00Z" }) },
      { data: noticeData({ title: "Tin của trường", audienceKind: "unit", audienceUnit: "truong", createdAt: "2026-11-25T08:00:00Z" }) },
      { data: noticeData({ title: "Tin nhóm học vụ", audienceKind: "group", audienceUnit: "truong", audienceGroup: "hoc-vu", createdAt: "2026-11-24T08:00:00Z" }) },
      { data: noticeData({ title: "Tin đơn vị khác", audienceKind: "unit", audienceUnit: "benh-vien-a", createdAt: "2026-11-26T08:00:00Z" }) },
      { data: noticeData({ title: "Tin nhóm khác", audienceKind: "group", audienceUnit: "truong", audienceGroup: "van-thu", createdAt: "2026-11-27T08:00:00Z" }) },
    ],
  });
  await withHandler(core, async request => {
    const response = await get(request, "/api/notices?limit=2");
    assert.equal(response.status, 200);
    const first = await response.json();
    assert.deepEqual(first.items.map(item => item.title), ["Mọi đơn vị cũ", "Tin của trường"], "pinned first, then newest visible");
    assert.ok(first.nextCursor, "a second page remains");
    const second = await get(request, `/api/notices?limit=2&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(second.status, 200);
    const rest = await second.json();
    assert.deepEqual(rest.items.map(item => item.title), ["Tin nhóm học vụ"]);
    assert.equal(rest.nextCursor, null);
    assert.ok(core.state.schemas.length >= 1, "the collection schema is registered desired-state");
    assert.deepEqual(core.state.schemas[0], WS_NOTICES_SCHEMA);
    assert.deepEqual(core.state.schemas[0].indexed, ["audienceKey", "pinned"]);
    assert.ok(core.state.calls.includes(`PUT /v2/data-schemas/${WS_NOTICES_COLLECTION}`));
  });
});

test("read and pin routes hide notices for a group the caller does not belong to", async () => {
  const restricted = record({ data: noticeData({ audienceKind: "group", audienceUnit: "truong", audienceGroup: "van-thu" }) });
  const malformed = record({ data: { ...noticeData(), audienceKey: "group/truong" } });
  const core = createCore({ notices: [restricted, malformed], ignoreAudienceFilter: true });
  await withHandler(core, async request => {
    const response = await get(request, "/api/notices");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { items: [], nextCursor: null });
    const pin = await post(request, `/api/notices/${restricted.id}/pin`, { pinned: true });
    assert.equal(pin.status, 404);
    assert.equal(core.state.patches, 0);
  });
});

test("notice access refuses an exchange bound to a different user or unit", async () => {
  for (const identity of [{ subject: "other", units: ["truong"] }, { subject: "login-42", units: ["other"] }]) {
    const core = createCore({ delegatedIdentity: { ...identity, groups: [] } });
    await withHandler(core, async request => {
      assert.equal((await get(request, "/api/notices")).status, 403);
      assert.equal((await post(request, "/api/notices", { title: "x", body: "y", audience: { kind: "all" } })).status, 403);
      assert.equal(core.state.notices.length, 0);
      assert.ok(core.state.delegated.every(call => call === "GET /v1/identity"));
    });
  }
});

test("notice listing follows Core cursors without rescanning earlier pages", async () => {
  const core = createCore({
    noticePageSize: 1,
    notices: [
      { data: noticeData({ title: "Một", createdAt: "2026-11-21T08:00:00Z" }) },
      { data: noticeData({ title: "Hai", audienceKind: "unit", audienceUnit: "truong", createdAt: "2026-11-22T08:00:00Z" }) },
      { data: noticeData({ title: "Ba", createdAt: "2026-11-23T08:00:00Z" }) },
      { data: noticeData({ title: "Bốn", audienceKind: "unit", audienceUnit: "truong", createdAt: "2026-11-24T08:00:00Z" }) },
    ],
  });
  await withHandler(core, async request => {
    const response = await get(request, "/api/notices?limit=10");
    assert.equal(response.status, 200);
    let page = await response.json();
    const titles = page.items.map(item => item.title);
    for (let i = 0; page.nextCursor && i < 4; i++) {
      const next = await get(request, `/api/notices?limit=10&cursor=${page.nextCursor}`);
      assert.equal(next.status, 200);
      page = await next.json();
      titles.push(...page.items.map(item => item.title));
    }
    assert.deepEqual(titles, ["Bốn", "Ba", "Hai", "Một"], "newest first across upstream pages");
    assert.equal(page.nextCursor, null);
    const noticeCalls = core.state.delegated.filter(call => call.startsWith("GET /v2/data/ws_notices?"));
    assert.equal(noticeCalls.filter(call => call.includes("cursor=")).length, 3);
  });
});

test("POST /api/notices publishes with the author from the token and enforces the publication right", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const response = await post(request, "/api/notices", {
      title: "Chuẩn bị số liệu quý 4",
      body: "Các đơn vị gửi số liệu trước ngày 30/11.",
      audience: { kind: "group", unit: "truong", group: "hoc-vu" },
      pinned: false,
    });
    assert.equal(response.status, 201);
    const published = await response.json();
    assert.equal(published.author.displayName, STAFF.displayName, "the author comes from the verified token");
    assert.equal(published.author.unit, STAFF.facility);
    assert.deepEqual(published.audience, { kind: "group", unit: "truong", group: "hoc-vu" });
    assert.equal(published.pinned, false);
    assert.equal(published.createdAt, STAMP);
    const stored = core.state.notices.at(-1).data;
    assert.deepEqual(stored.author, { displayName: STAFF.displayName, unit: STAFF.facility });
    assert.equal(stored.audienceKey, "group/truong/hoc-vu");
  });
  await withHandler(core, async request => {
    const before = core.state.notices.length;
    const response = await post(request, "/api/notices", { title: "x", body: "y", audience: { kind: "all" } });
    assert.equal(response.status, 403);
    assert.equal(core.state.notices.length, before, "nothing is written");
  }, { staff: { ...STAFF, canPublish: false } });
});

test("the author line of a notice names the role that lets the account publish", async () => {
  const core = createCore();
  const staff = { ...STAFF, roles: [{ id: "publisher", name: "Người đăng thông báo", permissions: ["notices.publish"] }], permissions: ["notices.publish"] };
  await withHandler(core, async request => {
    const response = await post(request, "/api/notices", { title: "Tin", body: "Nội dung", audience: { kind: "all" } });
    assert.equal(response.status, 201);
    assert.equal((await response.json()).author.displayName, `${STAFF.displayName} · Người đăng thông báo`);
  }, { staff });
});

test("POST /api/notices rejects invalid input before any write", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const cases = [
      { title: "", body: "x", audience: { kind: "all" } },
      { title: "x", body: "", audience: { kind: "all" } },
      { title: "x", body: "y" },
      { title: "x", body: "y", audience: { kind: "unit", unit: "Not_A_Unit" } },
      { title: "x", body: "y", audience: { kind: "unit", unit: ["truong"] } },
      { title: "x", body: "y", audience: { kind: "all", unit: "truong" } },
      { title: "x", body: "y", audience: "all" },
      { title: "x", body: "y", audience: { kind: "all" }, author: { displayName: "Giả mạo" } },
      { title: "x", body: "y", audience: { kind: "all" }, pinned: "yes" },
    ];
    for (const body of cases) {
      const response = await post(request, "/api/notices", body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal((await response.json()).error, "invalid_input");
    }
    assert.equal(core.state.notices.length, 0, "invalid notices create nothing");
  });
});

test("replaying a create key returns the stored record and detects a changed request", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const headers = { ...AUTH, "idempotency-key": randomUUID() };
    const input = { title: "Tin", body: "Nội dung", audience: { kind: "all" } };
    const first = await post(request, "/api/notices", input, headers);
    const replay = await post(request, "/api/notices", input, headers);
    assert.equal(first.status, 201);
    assert.equal(replay.status, 201);
    assert.deepEqual(await replay.json(), await first.json());
    assert.equal(core.state.notices.length, 1);
    const changed = await post(request, "/api/notices", { ...input, pinned: true }, headers);
    assert.equal(changed.status, 422);
    assert.equal((await changed.json()).error, "idempotency_key_reused");
  });
});

test("GET /api/notices/{id} returns a readable notice and hides another audience", async () => {
  const visible = record({ data: noticeData({ title: "Tin đọc được" }) });
  const hidden = record({ data: noticeData({ title: "Tin nhóm khác", audienceKind: "group", audienceUnit: "truong", audienceGroup: "van-thu" }) });
  const core = createCore({ notices: [visible, hidden], ignoreAudienceFilter: true });
  await withHandler(core, async request => {
    const response = await get(request, `/api/notices/${visible.id}`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).title, "Tin đọc được");
    const refused = await get(request, `/api/notices/${hidden.id}`);
    assert.equal(refused.status, 404);
    assert.equal((await refused.json()).error, "not_found");
    assert.equal((await get(request, "/api/notices/not-a-uuid")).status, 400);
  });
});

test("POST /api/notices/{id}/pin sets the flag under the record ETag", async () => {
  const seeded = record({ data: noticeData({ title: "Tin cần ghim" }) });
  const core = createCore({ notices: [seeded] });
  await withHandler(core, async request => {
    const response = await post(request, `/api/notices/${seeded.id}/pin`, { pinned: true });
    assert.equal(response.status, 200);
    const pinned = await response.json();
    assert.equal(pinned.pinned, true);
    assert.equal(pinned.title, "Tin cần ghim");
    assert.equal(core.state.notices[0].data.pinned, true);
    assert.equal((await post(request, `/api/notices/${seeded.id}/pin`, { pinned: true })).status, 200);
    assert.equal(core.state.patches, 1, "the same state does not need another write");
    assert.ok(core.state.delegated.some(call => call === `GET /v2/data/${WS_NOTICES_COLLECTION}/${seeded.id}`));
    assert.ok(core.state.delegated.some(call => call === `PATCH /v2/data/${WS_NOTICES_COLLECTION}/${seeded.id}`));
  });
});

test("pinning refuses to replace a record without a strong ETag", async () => {
  const seeded = record({ data: noticeData() });
  const core = createCore({ notices: [seeded], missingEtag: true });
  await withHandler(core, async request => {
    assert.equal((await post(request, `/api/notices/${seeded.id}/pin`, { pinned: true })).status, 503);
    assert.equal(core.state.patches, 0);
  });
});

test("pinning retries once under a fresh ETag and refuses unknown records", async () => {
  const seeded = record({ data: noticeData({ title: "Tin cần ghim" }) });
  const core = createCore({ notices: [seeded], failFirstPatch: true });
  await withHandler(core, async request => {
    const response = await post(request, `/api/notices/${seeded.id}/pin`, { pinned: true });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).pinned, true);
    assert.equal(core.state.patches, 2, "a stale precondition is retried with the re-read ETag");
    const missing = await post(request, `/api/notices/${randomUUID()}/pin`, { pinned: true });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error, "not_found");
  });
  await withHandler(core, async request => {
    assert.equal((await post(request, "/api/notices/not-a-uuid/pin", { pinned: true })).status, 400);
    assert.equal((await post(request, `/api/notices/${seeded.id}/pin`, { pinned: "yes" })).status, 400);
  });
});

test("pinning requires the publication right", async () => {
  const seeded = record({ data: noticeData({ title: "Tin" }) });
  const core = createCore({ notices: [seeded] });
  await withHandler(core, async request => {
    const response = await post(request, `/api/notices/${seeded.id}/pin`, { pinned: true });
    assert.equal(response.status, 403);
    assert.equal(core.state.patches, 0);
  }, { staff: { ...STAFF, canPublish: false } });
});

test("GET /api/directory searches names with pagination and keeps the caller's scope", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const response = await get(request, "/api/directory?type=units&q=benh&limit=1");
    assert.equal(response.status, 200);
    const first = await response.json();
    assert.equal(first.items.length, 1);
    assert.deepEqual(first.items[0], { kind: "unit", unit: "benh-vien-a", unitType: "benh-vien", name: "Bệnh viện A" }, "the diacritic-insensitive q=benh matches Bệnh viện");
    assert.ok(first.nextCursor);
    const second = await get(request, `/api/directory?type=units&q=benh&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`);
    const rest = await second.json();
    assert.deepEqual(rest.items.map(item => item.unit), ["benh-vien-b"]);
    assert.equal(rest.nextCursor, null);
    const mismatch = await get(request, `/api/directory?type=units&q=truong&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`);
    assert.equal(mismatch.status, 400, "a cursor is only valid with the same filters");
  });
});

test("a bounded directory search can resume after an empty page", async () => {
  const units = Array.from({ length: 21 }, (_, index) => ({
    unit: `don-vi-${index}`, unitType: "truong", name: index === 20 ? "Tìm thấy" : "Bỏ qua",
  }));
  await withHandler(createCore({ units, directoryPageSize: 1 }), async request => {
    const path = "/api/directory?type=units&q=tim";
    const first = await (await get(request, path)).json();
    assert.deepEqual(first.items, []);
    assert.ok(first.nextCursor);
    const second = await (await get(request, `${path}&cursor=${first.nextCursor}`)).json();
    assert.deepEqual(second.items.map(item => item.name), ["Tìm thấy"]);
    assert.equal(second.nextCursor, null);
  });
});

test("directory pages groups and members of the named unit and filters people by subject", async () => {
  const core = createCore({
    groups: {
      truong: [{ unit: "truong", group: "hoc-vu", name: "Học vụ" }, { unit: "truong", group: "van-thu", name: "Văn thư" }],
      "other-unit": [{ unit: "other-unit", group: "hoc-vu", name: "Học vụ" }, { unit: "truong", group: "van-thu", name: "Văn thư" }],
    },
  });
  await withHandler(core, async request => {
    const groups = await (await get(request, "/api/directory?type=groups&unit=truong")).json();
    assert.deepEqual(groups.items.map(item => item.group), ["hoc-vu", "van-thu"]);
    const search = await (await get(request, "/api/directory?type=members&unit=truong&q=nguyen")).json();
    assert.deepEqual(search.items, [{ kind: "member", unit: "truong", subject: "nguyen-van-a", groups: ["hoc-vu"] }]);
    assert.equal((await get(request, "/api/directory?type=groups")).status, 400, "groups need a unit");
    const other = await get(request, "/api/directory?type=groups&unit=other-unit");
    assert.equal(other.status, 200, "DX-OS decides which directory units the caller may browse");
    assert.deepEqual((await other.json()).items.map(item => item.unit), ["other-unit"]);
    assert.equal((await get(request, "/api/directory?type=unknown")).status, 400);
    const unitTypes = await (await get(request, "/api/directory?type=unit-types&q=benh")).json();
    assert.deepEqual(unitTypes.items, [{ kind: "unit-type", unitType: "benh-vien", name: "Bệnh viện" }]);
  });
});

test("directory permission and upstream failures map to 403 and 503", async () => {
  const denied = createCore({ denyDirectory: true });
  await withHandler(denied, async request => {
    const response = await get(request, "/api/directory");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "forbidden");
    assert.deepEqual(denied.state.calls, ["POST /v1/token-exchange"], "a refused directory read never retries as the app");
  });
  await withHandler(createCore({ denyExchange: true }), async request => {
    assert.equal((await get(request, "/api/notices")).status, 403, "a caller the app may not act for is refused");
    assert.equal((await get(request, "/api/directory")).status, 403);
  });
  await withHandler(createCore({ down: true }), async request => {
    assert.equal((await get(request, "/api/notices")).status, 503);
    assert.equal((await get(request, "/api/directory")).status, 503);
  });
  await withHandler(createCore({ malformedList: true }), async request => {
    assert.equal((await get(request, "/api/notices")).status, 503, "a malformed upstream list is unavailable, not empty");
  });
});

test("the new routes require a valid user token", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    assert.equal((await get(request, "/api/notices", {})).status, 401);
    assert.equal((await get(request, "/api/directory", { authorization: "Bearer nope" })).status, 401);
  });
});
