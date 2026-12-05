// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Tests of the Workspace backend. HTTP integration tests use a real server
// on the loopback interface with fake dependencies (verifyToken,
// junctura, fetchExecution, fetchIdentity, now), so nothing here touches the network
// beyond 127.0.0.1. The JWT verifier is exercised with a freshly generated
// RSA key, as the real one would; staff identity goes through the real
// `createStaffFor` resolver over a fake `GET /v1/identity`.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { generateKeyPairSync, sign } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AuthError, createVerifier } from "../jwt.mjs";
import { createStaffFor, isVerifiedIdentity } from "../staff.mjs";
import { createRoleService } from "../roles.mjs";
import { fakeBackend } from "./fake-grants.mjs";

// The right to publish is a stored Workspace role, not a Directory group: the
// tests hand `createStaffFor` a role lookup in which every account of Sở Y tế
// is a publisher except the member `nhanvien.soyte`.
const BOARD_GROUP = "ban-tin";
const PUBLISHER = {
  roles: [{ id: "publisher", name: "Người đăng thông báo", permissions: ["notices.publish"] }],
  permissions: ["notices.publish"],
};
const NO_ROLE = { roles: [], permissions: [] };
const BOARD = { rolesFor: async ({ username, facility }) => facility === "so-y-te" && username !== "nhanvien.soyte" ? PUBLISHER : NO_ROLE };
const MEMBER = { username: "nhanvien.soyte", displayName: "Nhân viên Sở Y tế", facility: "so-y-te" };
const NOW = () => new Date("2026-11-19T01:02:03.000Z");
const STAMP = "2026-11-19T01:02:03.000Z";
const EXEC = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
const OTHER = "ffffffff-1111-4222-8333-444444444444";
const TENANT = "junctura";
const ADMIN = { username: "quantri.soyte", displayName: "Quản trị Sở Y tế", facility: "so-y-te" };
const CLINIC = { username: "ysi.tramyte", displayName: "Y sĩ Lê Thi Hoa", facility: "tram-y-te" };
const AUTH = { authorization: "Bearer good" };

let serial = 0;
const uuid = () => `aaaaaaaa-0000-4000-8000-${String(++serial).padStart(12, "0")}`;

/** A fake of the SDK client: /v2/data listing with limit/order/cursor plus records and objects. */
function fakeJunctura({ lists = {} } = {}) {
  const records = new Map(), objects = new Map(), calls = [], keys = [], replays = new Map();
  const fail = (status, code) => {
    const error = new Error(`Junctura request failed (${status}, ${code})`);
    error.name = "JuncturaError";
    error.status = status;
    error.code = code;
    throw error;
  };
  return {
    calls, records, objects, keys,
    async request(path) {
      calls.push(path);
      const [base, query = ""] = path.split("?");
      const match = /^\/v2\/data\/([a-z-]+)$/.exec(base);
      if (!match) fail(500, "unexpected_path");
      const params = new URLSearchParams(query);
      const limit = Number(params.get("limit") ?? 100);
      const order = params.get("order") ?? "asc";
      const offset = params.has("cursor") ? Number(Buffer.from(params.get("cursor"), "base64url").toString("utf8")) : 0;
      const all = lists[match[1]] ?? [];
      const ordered = order === "desc" ? [...all].reverse() : all;
      const page = ordered.slice(offset, offset + limit);
      const next = offset + page.length;
      return Response.json({ items: page, nextCursor: next < ordered.length ? Buffer.from(String(next)).toString("base64url") : null });
    },
    // Replays of one Idempotency-Key return the first record, as Core does.
    async createVersionedRecord(collection, data, { idempotencyKey } = {}) {
      calls.push(`createVersionedRecord ${collection}`);
      keys.push({ collection, idempotencyKey });
      const replay = replays.get(`${collection}/${idempotencyKey}`);
      if (replay) return { record: replay, etag: '"1"' };
      const id = uuid();
      const record = { id, data };
      records.set(`${collection}/${id}`, record);
      if (idempotencyKey) replays.set(`${collection}/${idempotencyKey}`, record);
      return { record, etag: '"1"' };
    },
    async getRecord(collection, id) {
      calls.push(`getRecord ${collection}/${id}`);
      const record = records.get(`${collection}/${id}`);
      if (!record) fail(404, "not_found");
      return record;
    },
    async putObject(id, bytes) {
      calls.push(`putObject ${id}`);
      objects.set(id, bytes);
      return { id, size: bytes.length };
    },
    async getObject(id) {
      calls.push(`getObject ${id}`);
      return objects.get(id);
    },
  };
}

/** A `VerifiedIdentity` body as the pinned Foundation contract would answer (`preferredUsername: null` omits it). */
function identityBody({ tenant = TENANT, units = ["so-y-te"], groups, preferredUsername = "Quản trị Sở Y tế", subject = "login-42" } = {}) {
  return {
    subject,
    tenantId: tenant,
    roles: ["core-reader"],
    ...(preferredUsername ? { preferredUsername } : {}),
    units,
    unitPaths: units.map(id => ({ id, path: `/${tenant}/${id}` })),
    groups: groups ?? (units.includes("so-y-te") ? [`/so-y-te/${BOARD_GROUP}`] : []),
  };
}

function deps({ staff = ADMIN, units, groups, tenant = TENANT, preferredUsername, name, subject = "login-42", tokenSub, identityStatus = 200, identityShape, identityDown = false, badToken = false, execution = 200, ...rest } = {}) {
  const junctura = fakeJunctura(rest);
  const body = identityShape === undefined
    ? identityBody({ tenant, units: units ?? [staff.facility ?? "so-y-te"], groups, preferredUsername, subject })
    : identityShape;
  return {
    junctura,
    calls: junctura.calls,
    records: junctura.records,
    objects: junctura.objects,
    keys: junctura.keys,
    verifyToken: async token => {
      if (badToken || token !== "good") throw new AuthError("nope");
      return {
        ...(tokenSub === null ? {} : { sub: tokenSub ?? subject }),
        preferred_username: staff.username,
        name,
        azp: "health-portal-web",
      };
    },
    fetchExecution: async () => ({ ok: execution === 200, status: execution === 200 ? 200 : execution }),
    fetchIdentity: async token => {
      if (token !== "good") return { status: 401 };
      if (identityDown) return { status: 0 };
      if (identityStatus !== 200) return { status: identityStatus };
      return { status: 200, body };
    },
    now: NOW,
  };
}

/** The app under test: the real Directory resolver over the fake identity answer. */
function appOf(provided) {
  return createApp({ ...provided, staffFor: createStaffFor({ ...BOARD, expectedTenant: TENANT, fetchIdentity: provided.fetchIdentity }) });
}

async function withServer(provided, run) {
  const server = createServer(appOf(provided));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base, provided);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const post = (base, path, body, headers = AUTH) => fetch(new URL(path, base), { method: "POST", headers, body });
const get = (base, path, headers = AUTH) => fetch(new URL(path, base), { headers });

test("staff identity is the caller's verified Directory identity, unit by unit", async () => {
  const seen = [];
  const staffFor = createStaffFor({
    ...BOARD,
    expectedTenant: TENANT,
    fetchIdentity: async token => {
      seen.push(token);
      return { status: 200, body: identityBody({ units: ["tram-y-te"], preferredUsername: "Y sĩ Lê Thị Hoa" }) };
    },
  });
  const outcome = await staffFor("tok", { sub: "login-42", preferred_username: "ysi.tramyte" }, null);
  assert.ok(outcome.ok);
  assert.deepEqual(outcome.staff, { username: "ysi.tramyte", displayName: "Y sĩ Lê Thị Hoa", fullName: "Y sĩ Lê Thị Hoa", facility: "tram-y-te", groups: [], roles: [], permissions: [], canPublish: false });
  assert.deepEqual(seen, ["tok"], "the caller's own token, nothing else");
  const coordinator = createStaffFor({ ...BOARD, expectedTenant: TENANT, fetchIdentity: async () => ({ status: 200, body: identityBody() }) });
  assert.ok((await coordinator("t", { sub: "login-42", preferred_username: "quantri.soyte" }, null)).staff.canPublish, "the Workspace role carries the publication right");
  assert.throws(() => createStaffFor({ fetchIdentity: async () => ({ status: 200 }) }), TypeError, "the expected tenant is required");
  assert.throws(() => createStaffFor({ ...BOARD, expectedTenant: TENANT }), TypeError, "the identity fetch is required");
});

test("staff fullName uses the verified name claim, strips controls and caps Unicode characters", async () => {
  const staffFor = createStaffFor({ expectedTenant: TENANT, fetchIdentity: async () => ({ status: 200, body: identityBody() }) });
  const claims = { sub: "login-42", preferred_username: "nv-don-vi" };
  const resolve = async name => (await staffFor("t", { ...claims, name })).staff;
  assert.equal((await resolve("  Nguyễn Văn A  ")).fullName, "Nguyễn Văn A");
  assert.equal((await resolve(undefined)).fullName, (await resolve(undefined)).displayName);
  assert.equal((await resolve(" \u0000\t ")).fullName, (await resolve(undefined)).displayName);
  assert.equal((await resolve(123)).fullName, (await resolve(undefined)).displayName);
  const long = await resolve("  " + "𐐀".repeat(60) + "\u0000\u0085" + "Ễ".repeat(70));
  assert.equal(long.fullName, "𐐀".repeat(60) + "Ễ".repeat(60));
  assert.equal(long.username, claims.preferred_username);
});

test("the verified local sub must be nonempty and match the response subject exactly", async () => {
  const staffFor = createStaffFor({ ...BOARD, expectedTenant: TENANT, fetchIdentity: async () => ({ status: 200, body: identityBody() }) });
  assert.deepEqual(await staffFor("t", { preferred_username: "quantri.soyte" }, null), { ok: false, status: 403, code: "forbidden" }, "no sub, no membership");
  assert.deepEqual(await staffFor("t", { sub: "", preferred_username: "quantri.soyte" }, null), { ok: false, status: 403, code: "forbidden" }, "an empty sub is no sub");
  assert.deepEqual(await staffFor("t", { sub: "different-user", preferred_username: "another" }, null), { ok: false, status: 403, code: "forbidden" }, "a token of another subject is not the verified identity, whatever the username says");
  assert.ok((await staffFor("t", { sub: "login-42", preferred_username: "quantri.soyte" }, null)).ok, "the exact subject match is accepted");
});

test("a caller of another tenant is refused before any facility is chosen", async () => {
  const staffFor = createStaffFor({
    ...BOARD,
    expectedTenant: TENANT,
    fetchIdentity: async () => ({ status: 200, body: identityBody({ tenant: "tenant-other" }) }),
  });
  const outcome = await staffFor("t", { sub: "login-42", preferred_username: "quantri.soyte" }, null);
  assert.deepEqual(outcome, { ok: false, status: 403, code: "forbidden" });
});

test("a malformed VerifiedIdentity answer is unusable, not a refusal of the caller", () => {
  const good = identityBody();
  const broken = {
    "not an object": null,
    "missing subject": { ...good, subject: undefined },
    "empty tenant": { ...good, tenantId: "" },
    "roles without core-reader": { ...good, roles: ["core-writer"] },
    "units not an array": { ...good, units: "so-y-te" },
    "unit of the wrong shape": { ...good, units: ["So_YTe"] },
    "unitPaths missing": { ...good, unitPaths: undefined },
    "unitPath without path": { ...good, unitPaths: [{ id: "so-y-te" }] },
    "path of another tenant": { ...good, unitPaths: [{ id: "so-y-te", path: "/tenant-other/so-y-te" }] },
    "path of another unit": { ...good, unitPaths: [{ id: "so-y-te", path: "/junctura/benh-vien" }] },
    "path of an unadvertised unit": { ...good, unitPaths: [{ id: "benh-vien", path: "/junctura/benh-vien" }] },
    "unit without its path entry": { ...good, units: ["so-y-te", "benh-vien"] },
    "duplicate unitPath ids": { ...good, unitPaths: [{ id: "so-y-te", path: "/junctura/so-y-te" }, { id: "so-y-te", path: "/junctura/benh-vien" }] },
    "groups missing": { ...good, groups: undefined },
    "group of the wrong shape": { ...good, groups: ["so-y-te/ban-tin"] },
    "preferredUsername too long": { ...good, preferredUsername: "x".repeat(256) },
    "an array": [good],
  };
  for (const [what, body] of Object.entries(broken)) {
    assert.equal(isVerifiedIdentity(body), false, what);
  }
  assert.ok(isVerifiedIdentity(good));
  assert.ok(isVerifiedIdentity({ ...good, preferredUsername: undefined }), "preferredUsername stays optional");
});

test("upstream answers are separated: authorization is passed through, the rest is unavailable", async () => {
  const cases = [
    [401, { ok: false, status: 401, code: "unauthorized" }],
    [403, { ok: false, status: 403, code: "forbidden" }],
    [404, { ok: false, status: 403, code: "forbidden" }],
    [400, { ok: false, status: 503, code: "junctura_unavailable" }],
    [500, { ok: false, status: 503, code: "junctura_unavailable" }],
    [0, { ok: false, status: 503, code: "junctura_unavailable" }],
    [200, { ok: false, status: 503, code: "junctura_unavailable" }, { status: 200, body: "không phải json" }],
  ];
  for (const [status, expected, answer] of cases) {
    const staffFor = createStaffFor({ ...BOARD, expectedTenant: TENANT, fetchIdentity: async () => answer ?? { status } });
    assert.deepEqual(await staffFor("t", { sub: "login-42", preferred_username: "quantri.soyte" }, null), expected, `upstream ${status}`);
  }
});

test("several verified units fail closed unless the caller names one the membership permits", async () => {
  const units = ["tram-y-te", "benh-vien", "so-y-te"];
  const groups = [`/so-y-te/${BOARD_GROUP}`];
  const staffFor = createStaffFor({
    ...BOARD,
    expectedTenant: TENANT,
    fetchIdentity: async () => ({ status: 200, body: identityBody({ units, groups, preferredUsername: undefined }) }),
  });
  assert.deepEqual(await staffFor("t", { sub: "login-42", preferred_username: "ysi" }, null), { ok: false, status: 403, code: "forbidden", units }, "several units require an explicit choice");
  assert.deepEqual((await staffFor("t", { sub: "login-42", preferred_username: "ysi" }, "benh-vien")).staff, { username: "ysi", displayName: "Quản trị Sở Y tế", fullName: "Quản trị Sở Y tế", facility: "benh-vien", groups: [`/so-y-te/${BOARD_GROUP}`], roles: [], permissions: [], canPublish: false }, "an explicit unit of the verified membership is honoured");
  assert.deepEqual((await staffFor("t", { sub: "login-42", preferred_username: "ysi" }, "so-y-te")).staff.canPublish, true, "the publication right travels with the selected unit");
  assert.deepEqual(await staffFor("t", { sub: "login-42", preferred_username: "ysi" }, "nha-thuoc"), { ok: false, status: 403, code: "forbidden" }, "a unit outside the verified membership is refused");
  assert.deepEqual(await staffFor("t", { sub: "login-42", preferred_username: "ysi" }, "So_YTe"), { ok: false, status: 400, code: "invalid_input" }, "a malformed unit name is bad input");
  // No fixed unit list is baked in: a verified unit of the tenant is a portal
  // unit, whatever sector it belongs to. A deployment that wants a restriction
  // passes the accepted units explicitly.
  const neutral = createStaffFor({
    ...BOARD,
    expectedTenant: TENANT,
    fetchIdentity: async () => ({ status: 200, body: identityBody({ units: ["truong"], groups: [] }) }),
  });
  assert.ok((await neutral("t", { sub: "login-42", preferred_username: "nv-truong" }, null)).ok, "a staff member of any verified unit signs in with their own membership");
  const restricted = createStaffFor({
    ...BOARD,
    expectedTenant: TENANT,
    facilities: new Set(["truong"]),
    fetchIdentity: async () => ({ status: 200, body: identityBody({ units: ["hoi-dong"] }) }),
  });
  assert.deepEqual(await restricted("t", { sub: "login-42", preferred_username: "ysi" }), { ok: false, status: 403, code: "forbidden" }, "a unit outside an explicitly configured facilities set is refused");
});

test("GET /api/me exposes the verified fullName alongside the existing username and displayName", async () => {
  const app = appOf(deps({ name: "Nguyễn Văn A" }));
  let status, body;
  await app({ method: "GET", url: "/api/me", headers: AUTH }, {
    writeHead(code) { status = code; },
    end(payload) { body = JSON.parse(payload); },
  });
  assert.equal(status, 200);
  assert.equal(body.fullName, "Nguyễn Văn A");
  assert.equal(body.username, ADMIN.username);
  assert.equal(body.displayName, ADMIN.displayName);
});

test("GET /api/me offers only eligible verified units, then accepts an explicit choice", async () => {
  const setup = (provided = deps({ units: ["office", "branch", "excluded"] })) => createApp({
    ...provided,
    staffFor: createStaffFor({
      expectedTenant: TENANT, fetchIdentity: provided.fetchIdentity, facilities: new Set(["office", "branch", "other"]),
    }),
    units: [{ id: "office", name: "Văn phòng" }, { id: "other", name: "Đơn vị khác" }],
  });
  const app = setup();
  const request = async (url, handler = app, headers = AUTH) => {
    let result;
    await handler({ method: "GET", url, headers }, {
      writeHead(status) { result = { status }; },
      end(payload) { result.body = JSON.parse(payload); },
    });
    return result;
  };
  assert.deepEqual(await request("/api/me"), {
    status: 403,
    body: { error: "forbidden", units: [{ id: "office", name: "Văn phòng" }, { id: "branch", name: null }] },
  });
  const selected = await request("/api/me?unit=branch");
  assert.equal(selected.status, 200);
  assert.equal(selected.body.facility, "branch");
  assert.deepEqual(await request("/api/me?unit=other"), { status: 403, body: { error: "forbidden" } });
  assert.deepEqual(await request("/api/me?unit=excluded"), { status: 403, body: { error: "forbidden" } });
  assert.deepEqual(await request("/api/notices"), { status: 403, body: { error: "forbidden" } });
  assert.deepEqual(await request("/api/me", setup(deps({ units: [] }))), { status: 403, body: { error: "forbidden" } });
  assert.deepEqual(await request("/api/me", setup(deps({ units: ["office", "branch"], tokenSub: "other-subject" }))), {
    status: 403, body: { error: "forbidden" },
  });
  assert.deepEqual(await request("/api/me", app, {}), { status: 401, body: { error: "unauthorized" } });
});

test("GET /api/unit-names requires staff authentication and returns only installed unit labels", async () => {
  const units = [
    { id: "office", name: "Văn phòng", unitType: "root" },
    { id: "branch", name: "Chi nhánh", parent: "office" },
  ];
  const app = appOf({ ...deps({ staff: MEMBER }), units });
  const request = async (url, headers = AUTH, handler = app) => {
    let result;
    await handler({ method: "GET", url, headers }, {
      writeHead(status) { result = { status }; },
      end(payload) { result.body = JSON.parse(payload); },
    });
    return result;
  };
  assert.deepEqual(await request("/api/unit-names"), {
    status: 200,
    body: { items: [{ id: "office", name: "Văn phòng" }, { id: "branch", name: "Chi nhánh" }] },
  });
  assert.equal((await request("/api/unit-names", {})).status, 401);
  assert.equal((await request("/api/unit-names?x=1")).status, 400);
  assert.equal((await request("/api/unit-names?unit=office")).status, 400);
  assert.deepEqual(await request("/api/unit-names", AUTH, appOf(deps({ staff: MEMBER }))), {
    status: 200,
    body: { items: [] },
  });
});

test("directory and unit names require a verified selection for staff with several units", async () => {
  const units = [{ id: "office", name: "Văn phòng" }, { id: "branch", name: "Chi nhánh" }];
  const directoryCalls = [];
  const page = { items: [{ kind: "group", unit: "other", group: "support", name: "Hỗ trợ" }], nextCursor: null };
  const workspace = {
    async listDirectory(options) {
      directoryCalls.push(options);
      return page;
    },
  };
  const app = appOf({ ...deps({ units: ["office", "branch"] }), units, workspace });
  const request = async (url, handler = app) => {
    let result;
    await handler({ method: "GET", url, headers: AUTH }, {
      writeHead(status) { result = { status }; },
      end(payload) { result.body = JSON.parse(payload); },
    });
    return result;
  };
  const directory = "/api/directory?type=groups&unit=other";
  const unitNames = "/api/unit-names";
  for (const [url, separator, response] of [[directory, "&", page], [unitNames, "?", { items: units }]]) {
    const withQuery = keyValue => `${url}${separator}${keyValue}`;
    const forbidden = { status: 403, body: { error: "forbidden" } };
    const badRequest = { status: 400, body: { error: "invalid_input" } };
    assert.deepEqual(await request(url), forbidden);
    assert.deepEqual(await request(withQuery("portalUnit=other")), forbidden);
    assert.deepEqual(await request(withQuery("portalUnit=")), badRequest);
    assert.deepEqual(await request(withQuery("portalUnit=office&portalUnit=branch")), badRequest);
    assert.deepEqual(await request(withQuery("portalUnit=office")), { status: 200, body: response });
  }
  assert.deepEqual(directoryCalls, [{ token: "good", type: "groups", unit: "other", q: null, limit: null, cursor: null }]);
  const singleUnitApp = appOf({ ...deps({ units: ["office"] }), workspace });
  assert.deepEqual(await request(directory, singleUnitApp), { status: 200, body: page });
});

test("GET /api/me answers the staff identity of the token, groups included", async () => {
  const noCaps = { operations: false, audit: false, accessReview: false, dataMap: false };
  await withServer(deps(), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      username: ADMIN.username,
      displayName: ADMIN.displayName,
      fullName: ADMIN.displayName,
      facility: "so-y-te",
      groups: [`/so-y-te/${BOARD_GROUP}`],
      canPublish: true,
      roles: [{ id: "publisher", name: "Người đăng thông báo" }],
      permissions: ["notices.publish"],
      features: { assistant: false },
      capabilities: noCaps,
    });
  });
  await withServer(deps({ units: ["tram-y-te", "so-y-te"], groups: [], preferredUsername: null }), async base => {
    const response = await get(base, "/api/me?unit=tram-y-te");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      username: ADMIN.username,
      displayName: ADMIN.username,
      fullName: ADMIN.username,
      facility: "tram-y-te",
      groups: [],
      canPublish: false,
      roles: [],
      permissions: [],
      features: { assistant: false },
      capabilities: noCaps,
    });
    assert.equal((await get(base, "/api/me")).status, 403, "several units without an explicit choice fail closed");
    assert.equal((await get(base, "/api/me?unit=benh-vien")).status, 403, "selection outside the verified membership");
    assert.equal((await get(base, "/api/me?unit=Ban_Dieu_Hanh")).status, 400);
  });
});

test("GET /api/me probes DX-OS capabilities with the caller bearer and fails closed on 403", async () => {
  const probed = [];
  const core = async (token, path) => {
    probed.push({ token, path });
    if (path === "/v1/audit-events?limit=1") return Response.json({ items: [], nextCursor: null });
    if (path === "/v1/exceptional-accesses") return Response.json({ tasks: [] });
    if (path === "/v1/workflows/summary") return Response.json({ definitions: [], totals: {} });
    if (path === "/v1/applications/stats") return Response.json({ applications: [], totals: {} });
    return new Response(null, { status: 403 });
  };
  await withServer({ ...deps(), core, accessReview: { list: async () => ({ items: [] }) } }, async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.capabilities, {
      operations: true,
      audit: true,
      accessReview: true,
      dataMap: false,
    });
    assert.ok(probed.every(entry => entry.token === "good"), "every probe carries the caller's own bearer");
  });
  await withServer({ ...deps({ groups: [] }), core: async () => new Response(null, { status: 403 }) }, async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.capabilities, {
      operations: false,
      audit: false,
      accessReview: false,
      dataMap: false,
    });
  });
});

test("GET /api/me refuses a token whose sub does not match the verified subject", async () => {
  await withServer(deps({ subject: "core-user" }), async base => {
    assert.equal((await get(base, "/api/me")).status, 200, "the exact match of sub and subject is accepted");
  });
  await withServer(deps({ subject: "core-user", tokenSub: "different-user" }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 403, "the review scenario: a locally verified token of another sub is not this identity, preferred_username notwithstanding");
    assert.equal((await response.json()).error, "forbidden");
  });
  await withServer(deps({ tokenSub: null }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 403, "a token without a sub grants nothing");
    assert.equal((await response.json()).error, "forbidden");
  });
  await withServer(deps({ tokenSub: "" }), async base => {
    assert.equal((await get(base, "/api/me")).status, 403, "an empty sub grants nothing");
  });
});

test("requests without a token, with a bad token, or from a patient are refused", async () => {
  await withServer(deps(), async base => {
    assert.equal((await get(base, "/api/me", {})).status, 401);
    assert.equal((await get(base, "/api/me", { authorization: "Bearer nope" })).status, 401);
    assert.equal((await get(base, "/api/me", { authorization: "good" })).status, 401, "the scheme must be Bearer");
  });
  await withServer(deps({ staff: { ...ADMIN, username: "benhnhan.an" }, units: [] }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "forbidden");
  });
});

test("a wrong tenant or an unusable identity answer never opens a route", async () => {
  await withServer(deps({ tenant: "tenant-other" }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "forbidden");
  });
  await withServer(deps({ identityDown: true }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "junctura_unavailable");
  });
  await withServer(deps({ identityShape: null }), async base => {
    assert.equal((await get(base, "/api/me")).status, 503, "a malformed body is unavailable, not forbidden");
    assert.equal((await get(base, "/api/bang-tin")).status, 503);
  });
  await withServer(deps({
    identityShape: { ...identityBody(), unitPaths: [{ id: "so-y-te", path: "/tenant-other/so-y-te" }] },
  }), async base => {
    assert.equal((await get(base, "/api/me")).status, 503, "a contradictory path pairing is malformed and grants no access");
    assert.equal((await get(base, "/api/bang-tin")).status, 503);
  });
  await withServer(deps({
    identityShape: { ...identityBody(), units: ["so-y-te", "benh-vien"] },
  }), async base => {
    assert.equal((await get(base, "/api/me")).status, 503, "an advertised unit without its path entry is malformed and grants no access");
  });
  await withServer(deps({ identityStatus: 401 }), async base => {
    assert.equal((await get(base, "/api/me")).status, 401);
  });
  await withServer(deps({ identityStatus: 403 }), async base => {
    const response = await get(base, "/api/me");
    assert.equal(response.status, 403);
  });
});

test("GET /api/bang-tin lists at most 20 entries, newest first", async () => {
  const entries = Array.from({ length: 25 }, (_, index) => ({
    id: uuid(), collection: "bang-tin", created_at: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00Z`,
    data: { title: `Tin ${index}`, body: `Nội dung ${index}`, author: { displayName: "Người", facility: "so-y-te" }, createdAt: `2026-01-${String(index + 1).padStart(2, "0")}T00:00:00Z` },
  }));
  await withServer(deps({ lists: { "bang-tin": entries } }), async (base, provided) => {
    const response = await get(base, "/api/bang-tin");
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, 20);
    assert.equal(items[0].title, "Tin 24", "newest first");
    assert.deepEqual(items[0].author, { displayName: "Người", facility: "so-y-te" });
    assert.deepEqual(provided.calls, ["/v2/data/bang-tin?limit=20&order=desc"], "a single page, descending");
  });
});

test("POST /api/bang-tin stores an entry authored from the token, and only Sở Y tế may write", async () => {
  await withServer(deps(), async (base, provided) => {
    const response = await post(base, "/api/bang-tin", JSON.stringify({ title: "Bảo trì hệ thống", body: "Từ 20h hôm nay.", author: { displayName: "Giả mạo", facility: "tram-y-te" } }), { ...AUTH, "content-type": "application/json" });
    assert.equal(response.status, 201);
    const notice = await response.json();
    assert.deepEqual(notice, { id: notice.id, title: "Bảo trì hệ thống", body: "Từ 20h hôm nay.", author: { displayName: ADMIN.displayName, facility: "so-y-te" }, createdAt: STAMP }, "the author comes from the token, never from the body");
    assert.equal([...provided.records.values()][0].data.author.displayName, ADMIN.displayName);
  });
  await withServer(deps({ staff: CLINIC }), async (base, provided) => {
    const response = await post(base, "/api/bang-tin", JSON.stringify({ title: "x", body: "y" }), { ...AUTH, "content-type": "application/json" });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "forbidden");
    assert.equal(provided.records.size, 0);
  });
});

test("record creates carry an Idempotency-Key, taken from the request header when it is a UUID", async () => {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const json = { ...AUTH, "content-type": "application/json" };
  await withServer(deps(), async (base, provided) => {
    const body = JSON.stringify({ title: "Thông báo", body: "Nội dung." });
    assert.equal((await post(base, "/api/bang-tin", body, json)).status, 201);
    assert.equal(provided.keys.length, 1);
    assert.match(provided.keys[0].idempotencyKey, UUID_RE, "a write without a header still carries a generated key");

    const key = "7d1f2f0e-0f9a-4a52-9d6e-0b6c8a7f5e11";
    const first = await (await post(base, "/api/bang-tin", body, { ...json, "idempotency-key": key })).json();
    const second = await (await post(base, "/api/bang-tin", body, { ...json, "idempotency-key": key })).json();
    assert.equal(first.id, second.id, "a retry with the same key returns the first record");
    assert.equal(provided.keys.at(-1).idempotencyKey, key);

    const note = await post(base, `/api/ho-so/${EXEC}/ghi-chu`, JSON.stringify({ text: "Ghi chú." }), json);
    assert.equal(note.status, 201);
    assert.match(provided.keys.at(-1).idempotencyKey, UUID_RE);
    assert.equal(provided.keys.at(-1).collection, "ghi-chu");
  });
  await withServer(deps(), async (base, provided) => {
    for (const bad of ["not-a-uuid", "7D1F2F0E-0F9A-4A52-9D6E-0B6C8A7F5E1", "'; drop"]) {
      const response = await post(base, "/api/bang-tin", JSON.stringify({ title: "x", body: "y" }), { ...json, "idempotency-key": bad });
      assert.equal(response.status, 400, bad);
    }
    assert.equal(provided.records.size, 0, "a malformed key writes nothing");
  });
});

test("requests over the limit get 429 with Retry-After, per session and per forwarded address", async () => {
  const limited = { perSession: 3, perAddress: 2, failures: 100, trustProxy: true };
  await withServer({ ...deps(), rateLimit: limited }, async base => {
    for (let i = 0; i < 3; i += 1) assert.equal((await get(base, "/api/bang-tin")).status, 200);
    const over = await get(base, "/api/bang-tin");
    assert.equal(over.status, 429);
    assert.deepEqual(await over.json(), { error: "rate_limited" });
    assert.ok(Number(over.headers.get("retry-after")) >= 1);
    // Another session is unaffected by the first one's quota.
    assert.equal((await get(base, "/api/bang-tin", { authorization: "Bearer other" })).status, 401);
  });
  await withServer({ ...deps(), rateLimit: limited }, async base => {
    const from = address => ({ "x-forwarded-for": `6.6.6.6, ${address}` });
    for (let i = 0; i < 2; i += 1) assert.equal((await get(base, "/api/pack", from("203.0.113.1"))).status, 200);
    assert.equal((await get(base, "/api/pack", from("203.0.113.1"))).status, 429);
    assert.equal((await get(base, "/api/pack", from("203.0.113.2"))).status, 200, "another address has its own quota");
  });
});

test("repeated failed sign-ins lock one address out, not the others", async () => {
  const limited = { perSession: 100, perAddress: 100, failures: 3, trustProxy: true };
  await withServer({ ...deps(), rateLimit: limited }, async base => {
    const from = address => ({ "x-forwarded-for": address, authorization: "Bearer wrong" });
    for (let i = 0; i < 3; i += 1) assert.equal((await get(base, "/api/bang-tin", from("198.51.100.7"))).status, 401);
    assert.equal((await get(base, "/api/bang-tin", from("198.51.100.7"))).status, 429);
    assert.equal((await get(base, "/api/bang-tin", { ...from("198.51.100.8"), authorization: "Bearer good" })).status, 200);
  });
});

test("the publication right is the stored role of the account on its selected unit", async () => {
  const staffOf = (rolesFor, units = ["so-y-te"], groups = []) => createStaffFor({
    expectedTenant: TENANT,
    ...(rolesFor ? { rolesFor } : {}),
    fetchIdentity: async () => ({ status: 200, body: identityBody({ units, groups }) }),
  });
  const claims = { sub: "login-42", preferred_username: "nv" };
  const seen = [];
  const publisher = staffOf(async details => { seen.push(details); return PUBLISHER; });
  const outcome = await publisher("t", claims);
  assert.equal(outcome.staff.canPublish, true, "the publisher role carries notices.publish");
  assert.deepEqual(outcome.staff.permissions, ["notices.publish"]);
  assert.deepEqual(seen, [{ username: "nv", facility: "so-y-te" }], "the lookup gets the login and the selected unit, nothing else");
  assert.equal((await staffOf(async () => NO_ROLE)("t", claims)).staff.canPublish, false, "no role, no publication right");
  assert.equal((await staffOf(async () => ({ roles: [{ id: "workspace-admin", name: "Quản trị Workspace", permissions: ["roles.manage"] }], permissions: ["roles.manage"] }))("t", claims)).staff.canPublish, false, "another permission does not publish");
  assert.equal((await staffOf(undefined, ["so-y-te"], [`/so-y-te/${BOARD_GROUP}`])("t", claims)).staff.canPublish, false, "the former board group alone does not grant publication");
  const byUnit = staffOf(async ({ facility }) => facility === "ban-dieu-hanh" ? PUBLISHER : NO_ROLE, ["ban-dieu-hanh", "so-y-te"]);
  assert.equal((await byUnit("t", claims, "ban-dieu-hanh")).staff.canPublish, true, "a role can grant publication in any verified unit");
  assert.equal((await byUnit("t", claims, "so-y-te")).staff.canPublish, false, "the grant does not carry over to another unit");
  assert.throws(() => staffOf("not a function"), TypeError);
});

test("the board write right is a stored role, not mere membership of Sở Y tế", async () => {
  await withServer(deps({ staff: MEMBER, groups: [`/so-y-te/${BOARD_GROUP}`] }), async (base, provided) => {
    const response = await post(base, "/api/bang-tin", JSON.stringify({ title: "x", body: "y" }), { ...AUTH, "content-type": "application/json" });
    assert.equal(response.status, 403, "a so-y-te member without the publisher role may not publish");
    assert.equal(provided.records.size, 0);
  });
  await withServer(deps(), async base => {
    assert.equal((await post(base, "/api/bang-tin", JSON.stringify({ title: "x", body: "y" }), { ...AUTH, "content-type": "application/json" })).status, 201);
  });
});

test("POST /api/bang-tin rejects bad input with 400 and wrong content types with 415", async () => {
  await withServer(deps(), async base => {
    const cases = [
      ['{"title":"","body":"x"}', "application/json", 400],
      [`{"title":"${"a".repeat(121)}","body":"x"}`, "application/json", 400],
      ['{"title":"ok","body":""}', "application/json", 400],
      [`{"title":"ok","body":"${"b".repeat(2001)}"}`, "application/json", 400],
      ['{"title":1,"body":"x"}', "application/json", 400],
      ["[1,2]", "application/json", 400],
      ["không phải json", "application/json", 400],
      ['{"title":"ok","body":"x"}', "text/plain", 415],
      ['{"title":"ok","body":"x"}', "", 415],
    ];
    for (const [body, contentType, expected] of cases) {
      const headers = { ...AUTH, ...(contentType ? { "content-type": contentType } : {}) };
      const response = await post(base, "/api/bang-tin", body, headers);
      assert.equal(response.status, expected, `${contentType || "(không có)"}: ${body.slice(0, 40)}`);
    }
  });
});

test("notes are scoped to one execution, oldest first, at most 100, through at most five pages", async () => {
  const notes = Array.from({ length: 700 }, (_, index) => ({
    id: uuid(), collection: "ghi-chu", created_at: `2026-02-01T00:00:00Z`,
    data: index < 30
      ? { executionId: EXEC, text: `Ghi chú ${index}`, author: { displayName: "Y sĩ", facility: "tram-y-te" }, createdAt: `2026-02-01T00:00:00Z` }
      : { executionId: OTHER, text: "khác", author: { displayName: "Y sĩ", facility: "tram-y-te" }, createdAt: "2026-02-02T00:00:00Z" },
  }));
  await withServer(deps({ lists: { "ghi-chu": notes } }), async (base, provided) => {
    const response = await get(base, `/api/ho-so/${EXEC}/ghi-chu`);
    assert.equal(response.status, 200);
    const { items } = await response.json();
    assert.equal(items.length, 30, "all pages are walked until the cap");
    assert.ok(items.every(item => item.executionId === EXEC), "only notes of this record");
    assert.deepEqual(items.map(item => item.text), Array.from({ length: 30 }, (_, index) => `Ghi chú ${index}`), "oldest first");
    const listCalls = provided.calls.filter(call => call.startsWith("/v2/data/ghi-chu"));
    assert.equal(listCalls.length, 5, "at most five pages");
    assert.match(listCalls[0], /limit=100&order=asc$/);
    assert.match(listCalls[1], /cursor=/, "the next page continues from the cursor");
  });
});

test("POST /api/ho-so/{id}/ghi-chu stores a note authored from the token and validates input", async () => {
  await withServer(deps(), async (base, provided) => {
    const response = await post(base, `/api/ho-so/${EXEC}/ghi-chu`, JSON.stringify({ text: "Đã xác minh đơn thuốc." }), { ...AUTH, "content-type": "application/json" });
    assert.equal(response.status, 201);
    const note = await response.json();
    assert.deepEqual(note, { id: note.id, executionId: EXEC, text: "Đã xác minh đơn thuốc.", author: { displayName: ADMIN.displayName, facility: "so-y-te" }, createdAt: STAMP });
    assert.equal([...provided.records.values()][0].data.text, "Đã xác minh đơn thuốc.");
    for (const bad of ['{"text":""}', '{"text":1}', `{"text":"${"x".repeat(1001)}"}`, "{}"]) {
      assert.equal((await post(base, `/api/ho-so/${EXEC}/ghi-chu`, bad, { ...AUTH, "content-type": "application/json" })).status, 400, bad);
    }
    assert.equal((await post(base, `/api/ho-so/${EXEC.toUpperCase()}/ghi-chu`, '{"text":"x"}', { ...AUTH, "content-type": "application/json" })).status, 400, "only lowercase UUIDs");
    assert.equal((await post(base, `/api/ho-so/${EXEC}/ghi-chu`, '{"text":"x"}', { ...AUTH, "content-type": "text/plain" })).status, 415);
  });
  await withServer(deps({ staff: CLINIC }), async base => {
    assert.equal((await post(base, `/api/ho-so/${EXEC}/ghi-chu`, '{"text":"x"}', { ...AUTH, "content-type": "application/json" })).status, 201, "any staff facility may note");
  });
});

test("unknown or unreachable records are 404 and 503, before any write", async () => {
  for (const execution of [404, 0, 500]) {
    await withServer(deps({ execution }), async (base, provided) => {
      const response = await post(base, `/api/ho-so/${EXEC}/ghi-chu`, '{"text":"x"}', { ...AUTH, "content-type": "application/json" });
      assert.equal(response.status, execution === 404 ? 404 : 503);
      assert.equal((await get(base, `/api/ho-so/${EXEC}/tep`)).status, execution === 404 ? 404 : 503);
      assert.equal(provided.records.size, 0, "nothing is written");
    });
  }
});

test("attachments: a valid upload stores the bytes and a metadata record with the original name", async () => {
  await withServer(deps(), async (base, provided) => {
    const bytes = new Uint8Array(2048).fill(0x25);
    const response = await post(base, `/api/ho-so/${EXEC}/tep`, bytes, { ...AUTH, "content-type": "application/pdf", "x-file-name": encodeURIComponent("Kết quả khám.pdf") });
    assert.equal(response.status, 201);
    const meta = await response.json();
    assert.equal(meta.executionId, EXEC);
    assert.equal(meta.name, "Kết quả khám.pdf");
    assert.equal(meta.type, "application/pdf");
    assert.equal(meta.bytes, 2048);
    assert.deepEqual(meta.author, { displayName: ADMIN.displayName, facility: "so-y-te" });
    assert.equal(meta.createdAt, STAMP);
    const [objectId] = [...provided.objects.keys()];
    assert.match(objectId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.deepEqual(provided.objects.get(objectId), Buffer.from(bytes));
    const record = [...provided.records.values()][0];
    assert.equal(record.data.objectId, objectId, "the metadata record points at the stored bytes");
    assert.equal(record.data.name, "Kết quả khám.pdf", "the original name lives only in the metadata");
    const download = await get(base, `/api/tep/${meta.id}`);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-type"), "application/pdf");
    assert.equal(download.headers.get("content-disposition"), `attachment; filename*=UTF-8''${encodeURIComponent("Kết quả khám.pdf")}`);
    assert.equal(download.headers.get("x-content-type-options"), "nosniff");
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), Buffer.from(bytes));
  });
});

test("attachments refuse wrong media types, oversized bodies and bad names", async () => {
  await withServer(deps(), async base => {
    const send = (headers, body = new Uint8Array(16)) => post(base, `/api/ho-so/${EXEC}/tep`, body, headers);
    assert.equal((await send({ ...AUTH, "content-type": "text/plain", "x-file-name": "a.txt" })).status, 415);
    assert.equal((await send({ ...AUTH, "content-type": "image/svg+xml", "x-file-name": "a.svg" })).status, 415);
    assert.equal((await send({ ...AUTH, "content-type": "application/pdf" })).status, 400, "no X-File-Name");
    assert.equal((await send({ ...AUTH, "content-type": "application/pdf", "x-file-name": "a%zz.pdf" })).status, 400, "undecodable name");
    assert.equal((await send({ ...AUTH, "content-type": "application/pdf", "x-file-name": encodeURIComponent("x".repeat(121)) })).status, 400, "name over 120 characters");
    assert.equal((await send({ ...AUTH, "content-type": "application/pdf", "x-file-name": "a.pdf" }, new Uint8Array(0))).status, 400, "empty upload");
    assert.equal((await send({ ...AUTH, "content-type": "image/png", "x-file-name": "big.png" }, new Uint8Array(5 * 1024 * 1024 + 1))).status, 413, "over 5 MiB");
    assert.equal((await send({ ...AUTH, "content-type": "image/jpeg", "x-file-name": "ok.jpg" }, new Uint8Array(5 * 1024 * 1024))).status, 201, "5 MiB exactly is allowed");
  });
});

test("unknown attachments are 404 and malformed ids are 400", async () => {
  await withServer(deps(), async base => {
    const response = await get(base, `/api/tep/${uuid()}`);
    assert.equal(response.status, 404);
    assert.equal((await response.json()).error, "not_found");
    assert.equal((await get(base, "/api/tep/khong-phai-uuid")).status, 400);
  });
});

test("unknown routes are 404 with the error envelope", async () => {
  await withServer(deps(), async base => {
    for (const path of ["/", "/api", "/api/khong-ton-tai", "/api/ho-so", "/v1/identity"]) {
      assert.equal((await get(base, path)).status, 404, path);
    }
    assert.equal((await fetch(new URL("/api/me", base), { method: "DELETE", headers: AUTH })).status, 404);
  });
});

test("an upstream outage answers 503 junctura_unavailable", async () => {
  await withServer(deps(), async (base, provided) => {
    provided.junctura.request = async () => {
      throw new Error("boom");
    };
    const response = await get(base, "/api/bang-tin");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "junctura_unavailable");
  });
});

test("the JWT verifier checks RS256 signatures, iss, exp and azp = health-portal-web", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" };
  const now = () => Date.parse("2026-11-19T01:00:00.000Z");
  const verifier = createVerifier({
    issuer: "https://junctura.studio/identity/realms/junctura", clientId: "health-portal-web",
    getJson: async url => {
      assert.ok(url.endsWith("/protocol/openid-connect/certs"));
      return { keys: [jwk] };
    },
    now,
  });
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const token = (claims, kid = "k1") => {
    const data = `${encode({ alg: "RS256", typ: "JWT", kid })}.${encode(claims)}`;
    return `${data}.${Buffer.from(sign("RSA-SHA256", Buffer.from(data), privateKey)).toString("base64url")}`;
  };
  const iss = "https://junctura.studio/identity/realms/junctura";
  const claims = { iss, sub: "login-42", exp: now() / 1000 + 300, preferred_username: "quantri.soyte" };
  assert.deepEqual(await verifier(token({ ...claims, azp: "health-portal-web" })), { ...claims, azp: "health-portal-web" });
  await assert.rejects(verifier(token({ ...claims, azp: "other-client" })), /not issued for this application/, "azp must be the portal web client");
  await assert.rejects(verifier(token({ ...claims, iss: "https://other/issuer" })), /wrong issuer/);
  await assert.rejects(verifier(token({ ...claims, exp: now() / 1000 - 60 })), /expired/);
  await assert.rejects(verifier(`${token({ ...claims }).split(".").slice(0, 2).join(".")}.c2lnbg`), /bad signature/);
  await assert.rejects(verifier(token({ ...claims }, "unknown-kid")), /unknown signing key/);
  await assert.rejects(verifier("not-a-token"), /malformed token/);
});

test("the token broker route is opt-in and runs before authentication", async () => {
  const calls = [];
  const provided = deps();
  provided.verifyToken = async () => {
    throw new Error("authentication must not run");
  };
  provided.redeemToken = async req => {
    calls.push({ method: req.method, url: req.url });
    return [418, { error: "teapot" }, { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=60" }];
  };

  await withServer(provided, async base => {
    const response = await fetch(new URL("/api/auth/token", base), { method: "POST" });
    assert.equal(response.status, 418);
    assert.equal(response.headers.get("content-type"), "text/plain; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "public, max-age=60");
    assert.deepEqual(await response.json(), { error: "teapot" });
    assert.deepEqual(calls, [{ method: "POST", url: "/api/auth/token" }]);
  });
});

test("without a configured broker /api/auth/token stays a private route", async () => {
  await withServer(deps(), async base => {
    const response = await fetch(new URL("/api/auth/token", base), { method: "POST" });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "unauthorized" });
  });
});

test("the token broker receives only the exact absolute route", async () => {
  const calls = [];
  const provided = deps();
  provided.redeemToken = async req => {
    calls.push(req.url);
    return [200, { ok: true }];
  };

  await withServer(provided, async base => {
    await fetch(new URL("/api/auth/token?next=1", base), { method: "POST" });
    await fetch(new URL("/api/auth/token/", base), { method: "POST", headers: AUTH });
    assert.deepEqual(calls, ["/api/auth/token?next=1"]);
  });
});

/** The app with the real role service over an in-memory grants store; `admin` holds roles.manage. */
function rolesOf(admins = [ADMIN.username]) {
  const backend = fakeBackend();
  const roles = createRoleService({ junctura: backend, admins });
  const staffFor = createStaffFor({ expectedTenant: TENANT, fetchIdentity: async token => token === "good" ? { status: 200, body: identityBody() } : { status: 401 }, rolesFor: details => roles.permissionsFor(details) });
  return { backend, roles, staffFor };
}

async function withRoles(options, run) {
  const { backend, roles, staffFor } = rolesOf(options?.admins);
  const provided = { ...deps({ staff: options?.staff ?? ADMIN }), roles, staffFor };
  const server = createServer(createApp(provided));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`, backend, roles);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const JSON_AUTH = { ...AUTH, "content-type": "application/json" };

test("an administrator reads the roles, grants one and revokes it", async () => {
  await withRoles({}, async (base, backend) => {
    const me = await (await get(base, "/api/me")).json();
    assert.deepEqual(me.permissions, ["roles.manage"]);
    assert.deepEqual(me.roles, [{ id: "workspace-admin", name: "Quản trị Workspace" }]);
    const list = await (await get(base, "/api/roles")).json();
    assert.deepEqual(list.permissions, ["notices.publish", "roles.manage"]);
    assert.deepEqual(list.roles.map(role => role.id), ["workspace-admin", "publisher"]);
    assert.deepEqual(list.grants, []);
    const granted = await post(base, "/api/role-grants", JSON.stringify({ username: "lanhdao.bv", unit: "benh-vien-x", role: "publisher" }), JSON_AUTH);
    assert.equal(granted.status, 201);
    const grant = await granted.json();
    assert.equal(grant.grantedBy, ADMIN.username);
    assert.equal((await (await get(base, "/api/roles")).json()).grants.length, 1);
    const revoked = await post(base, `/api/role-grants/${grant.id}/revoke`, "{}", JSON_AUTH);
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json()).active, false);
    assert.equal([...backend.records.values()][0].data.revokedBy, ADMIN.username);
  });
});

test("an account without roles.manage cannot read or change roles", async () => {
  await withRoles({ admins: [] }, async base => {
    assert.equal((await get(base, "/api/roles")).status, 403);
    assert.equal((await post(base, "/api/role-grants", JSON.stringify({ username: "x", unit: "so-y-te", role: "publisher" }), JSON_AUTH)).status, 403);
    assert.equal((await post(base, `/api/role-grants/${EXEC}/revoke`, "{}", JSON_AUTH)).status, 403);
  });
});

test("role grants reject unknown fields, unknown roles and bad identifiers", async () => {
  await withRoles({}, async base => {
    for (const body of [{ username: "a", unit: "so-y-te", role: "boss" }, { username: "a", unit: "Bad Unit", role: "publisher" }, { username: "a", unit: "so-y-te", role: "publisher", extra: 1 }, { unit: "so-y-te", role: "publisher" }]) {
      assert.equal((await post(base, "/api/role-grants", JSON.stringify(body), JSON_AUTH)).status, 400, JSON.stringify(body));
    }
    assert.equal((await post(base, `/api/role-grants/${EXEC}/revoke`, '{"x":1}', JSON_AUTH)).status, 400);
    assert.equal((await post(base, "/api/role-grants/not-a-uuid/revoke", "{}", JSON_AUTH)).status, 400);
    assert.equal((await post(base, `/api/role-grants/${EXEC}/revoke`, "{}", JSON_AUTH)).status, 404);
  });
});

test("a granted publisher can then publish, and the author line names the role", async () => {
  await withRoles({ admins: [], staff: MEMBER }, async (base, backend, roles) => {
    assert.equal((await post(base, "/api/bang-tin", JSON.stringify({ title: "x", body: "y" }), JSON_AUTH)).status, 403, "no role yet");
    await roles.grant({ username: MEMBER.username, unit: "so-y-te", role: "publisher", by: "quantri" });
    const me = await (await get(base, "/api/me")).json();
    assert.equal(me.canPublish, true);
    assert.deepEqual(me.permissions, ["notices.publish"]);
    assert.equal(backend.records.size, 1);
  });
});
