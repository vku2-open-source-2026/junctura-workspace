// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Tests of the operations report and audit inspection routes. The real HTTP
// server runs on loopback with a fake DX-OS transport: every assertion checks
// the exact Gateway path and the caller's bearer, so no application identity,
// tenant or app selector can leak into either route.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { createStaffFor } from "../staff.mjs";

const NOW = () => new Date("2026-11-20T10:00:00.000Z");
const TENANT = "junctura";
const AUTH = { authorization: "Bearer good" };
const STAFF = { username: "nguoi.dieu.hanh", displayName: "Người điều hành", facility: "phong-dieu-hanh" };

const identityBody = () => ({
  subject: "login-42",
  tenantId: TENANT,
  roles: ["core-reader"],
  preferredUsername: STAFF.displayName,
  units: [STAFF.facility],
  unitPaths: [{ id: STAFF.facility, path: `/${TENANT}/${STAFF.facility}` }],
  groups: [],
});

function appOf(core) {
  const fetchIdentity = async token => token === "good" ? { status: 200, body: identityBody() } : { status: 401 };
  return createApp({
    verifyToken: async token => {
      if (token !== "good") throw new AuthError("nope");
      return { sub: "login-42", preferred_username: STAFF.username, azp: "portal-web" };
    },
    junctura: {},
    fetchExecution: async () => ({ ok: true, status: 200 }),
    fetchIdentity,
    staffFor: createStaffFor({ expectedTenant: TENANT, fetchIdentity }),
    packProjection: {},
    core,
    now: NOW,
  });
}

async function withServer(core, run) {
  const calls = [];
  const recording = async (token, path, init) => {
    calls.push({ token, path, init });
    return core(path, init);
  };
  const server = createServer(appOf(recording));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base, calls);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const get = (base, path, headers = AUTH) => fetch(new URL(path, base), { headers });

const COUNTS = {
  "": { count: 9, groups: [] },
  status: { count: 9, groups: [{ key: ["running"], count: 5 }, { key: ["completed"], count: 4 }] },
  recordType: { count: 9, groups: [{ key: ["chuyen-truong"], count: 6 }, { key: ["cap-ban-sao-hoc-ba"], count: 3 }] },
  senderUnit: { count: 9, groups: [{ key: ["truong-a"], count: 5 }, { key: ["truong-b"], count: 4 }] },
  receiverUnit: { count: 9, groups: [{ key: ["phong-dieu-hanh"], count: 9 }] },
  "day(createdAt)": { count: 9, groups: [{ key: ["2026-11-19"], count: 4 }, { key: ["2026-11-20"], count: 5 }] },
};

function aggregateAnswer(path) {
  const url = new URL(path, "http://core");
  assert.match(url.pathname, /^\/v2\/data\/ws_cases\/aggregate$/);
  assert.equal(url.searchParams.get("count"), "");
  const groupBy = url.searchParams.get("groupBy") ?? "";
  const answer = COUNTS[groupBy];
  assert.ok(answer, `unexpected groupBy ${groupBy}`);
  return Response.json({
    ...answer,
    source: {
      collection: "ws_cases",
      ownerAppId: "22222222-2222-4222-8222-222222222222",
      measure: "count",
      field: null,
      filters: [],
      groupBy: groupBy ? [{ field: groupBy.startsWith("day(") ? "createdAt" : groupBy, day: groupBy.startsWith("day(") }] : [],
      createdFrom: null,
      createdTo: null,
    },
  });
}

test("the operations report asks DX-OS for the overall count and each stated dimension with the user bearer", async () => {
  await withServer(aggregateAnswer, async (base, calls) => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.collection, "ws_cases");
    assert.equal(body.generatedAt, NOW().toISOString());
    assert.equal(body.total.count, 9);
    assert.deepEqual(body.dimensions.map(item => item.id), ["status", "recordType", "senderUnit", "receiverUnit", "day"]);
    assert.deepEqual(body.dimensions[0].items, [{ key: ["running"], count: 5 }, { key: ["completed"], count: 4 }]);
    assert.deepEqual(body.dimensions[4].items, [{ key: ["2026-11-19"], count: 4 }, { key: ["2026-11-20"], count: 5 }]);
    assert.equal(body.dimensions[0].query, "/v2/data/ws_cases/aggregate?count&groupBy=status");
    assert.deepEqual(body.dimensions[4].source.groupBy, [{ field: "createdAt", day: true }]);
    assert.ok(calls.every(call => call.token === "good"), "every read uses the caller's own bearer");
    assert.deepEqual(calls.map(call => call.path), [
      "/v2/data/ws_cases/aggregate?count",
      "/v2/data/ws_cases/aggregate?count&groupBy=status",
      "/v2/data/ws_cases/aggregate?count&groupBy=recordType",
      "/v2/data/ws_cases/aggregate?count&groupBy=senderUnit",
      "/v2/data/ws_cases/aggregate?count&groupBy=receiverUnit",
      "/v2/data/ws_cases/aggregate?count&groupBy=day(createdAt)",
    ]);
  });
});

test("the operations report keeps a 403, an outage and a malformed aggregate answer apart", async () => {
  await withServer(async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }), async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "forbidden" });
  });
  await withServer(async () => { throw new Error("down"); }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
  });
  await withServer(async () => Response.json({ count: 1, groups: [] }), async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503, "an aggregate without its source is unusable");
  });
});

test("the operations report accepts only the portal's unit selector and nothing else", async () => {
  await withServer(aggregateAnswer, async (base, calls) => {
    assert.equal((await get(base, "/api/operations/summary?ownerAppId=other")).status, 400);
    assert.equal(calls.length, 0, "nothing reaches DX-OS");
    assert.equal((await get(base, "/api/operations/summary?unit=phong-dieu-hanh")).status, 200);
  });
});

const EVENTS = {
  items: [
    { eventId: "11111111-1111-4111-8111-111111111111", occurredAt: "2026-11-20T09:00:00.000Z", event: "execution.accepted", outcome: "success" },
    { eventId: "22222222-2222-4222-8222-222222222222", occurredAt: "2026-11-20T09:01:00.000Z", action: "case.opened", outcome: "success", unit: "truong-a" },
  ],
  nextCursor: "next-page",
};

test("audit inspection forwards only the documented filters and keeps paging", async () => {
  await withServer(async path => Response.json(EVENTS), async (base, calls) => {
    const response = await get(base, "/api/audit/events?unit=truong-a&action=case.opened&subjectId=subject-7&from=2026-11-19T00%3A00%3A00Z&to=2026-11-20T00%3A00%3A00Z&limit=20");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), EVENTS);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].token, "good");
    const url = new URL(calls[0].path, "http://core");
    assert.equal(url.pathname, "/v1/audit-events");
    assert.equal(url.searchParams.get("unit"), "truong-a");
    assert.equal(url.searchParams.get("action"), "case.opened");
    assert.equal(url.searchParams.get("subjectId"), "subject-7");
    assert.equal(url.searchParams.get("from"), "2026-11-19T00:00:00Z");
    assert.equal(url.searchParams.get("to"), "2026-11-20T00:00:00Z");
    assert.equal(url.searchParams.get("limit"), "20");
  });
  await withServer(async path => Response.json(EVENTS), async (base, calls) => {
    const response = await get(base, "/api/audit/events?portalUnit=phong-dieu-hanh&unit=truong-a");
    assert.equal(response.status, 200);
    const url = new URL(calls[0].path, "http://core");
    assert.equal(url.searchParams.get("unit"), "truong-a");
    assert.equal(url.searchParams.has("portalUnit"), false, "the portal selector never reaches DX-OS");
  });
});

test("audit inspection rejects unknown, repeated, malformed and unauthorized filters before DX-OS", async () => {
  await withServer(async () => Response.json(EVENTS), async (base, calls) => {
    const bad = [
      "?unit=Truong-A",
      "?unit=truong-a&auditUnit=truong-b",
      "?unit=a&unit=b",
      "?action=Case.Opened",
      "?limit=0",
      "?limit=101",
      "?limit=abc",
      "?from=2026-11-20T00:00:00Z&to=2026-11-19T00:00:00Z",
      "?cursor=bad cursor",
      "?app=self",
    ];
    for (const query of bad) {
      assert.equal((await get(base, `/api/audit/events${query}`)).status, 400, query);
    }
    assert.equal((await fetch(new URL("/api/audit/verify?app=self", base), { method: "POST", headers: AUTH })).status, 400,
      "verify rejects stray parameters");
    assert.equal(calls.length, 0, "nothing reaches DX-OS");
  });
});

test("a reader without audit.read gets a clear 403 from audit events, verify and export", async () => {
  await withServer(async () => new Response(JSON.stringify({ error: "audit_permission_required" }), { status: 403 }), async base => {
    for (const [method, path] of [["GET", "/api/audit/events"], ["POST", "/api/audit/verify"], ["GET", "/api/audit/export"]]) {
      const response = await fetch(new URL(path, base), { method, headers: { ...AUTH, "content-type": "application/json" }, body: method === "POST" ? "{}" : undefined });
      assert.equal(response.status, 403, path);
      assert.deepEqual(await response.json(), { error: "forbidden" }, path);
    }
  });
});

test("chain verification returns the DX-OS verdict, the head hash and the first break", async () => {
  const broken = {
    verified: false,
    entries: 12,
    newlySealed: 2,
    headHash: null,
    firstBreak: { chainSeq: 9, eventId: "33333333-3333-4333-8333-333333333333", reason: "content_modified" },
    verifiedAt: "2026-11-20T09:59:00.000Z",
  };
  await withServer(async path => {
    assert.equal(path, "/v1/audit-events/verify");
    return Response.json(broken);
  }, async (base, calls) => {
    const response = await fetch(new URL("/api/audit/verify", base), { method: "POST", headers: AUTH });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), broken);
    assert.equal(calls[0].token, "good");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.body, "{}");
  });
  await withServer(async () => Response.json({ verified: true }), async base => {
    const response = await fetch(new URL("/api/audit/verify", base), { method: "POST", headers: AUTH });
    assert.equal(response.status, 503, "a verdict without its required fields is unusable");
  });
});

test("the NDJSON export keeps the authorized snapshot and its chain head line", async () => {
  const head = { type: "chainHead", sequence: 7, hash: `sha256:${"a".repeat(64)}`, generatedAt: "2026-11-20T09:59:00.000Z" };
  const event = { type: "event", sequence: 7, hash: `sha256:${"b".repeat(64)}`, event: { eventId: "44444444-4444-4444-8444-444444444444" } };
  const ndjson = `${JSON.stringify(head)}\n${JSON.stringify(event)}\n`;
  await withServer(async path => {
    assert.match(path, /^\/v1\/audit-events:export\?/);
    const url = new URL(path, "http://core");
    assert.equal(url.searchParams.get("unit"), "truong-a");
    return new Response(ndjson, { headers: { "content-type": "application/x-ndjson" } });
  }, async (base, calls) => {
    const response = await get(base, "/api/audit/export?unit=truong-a");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^application\/x-ndjson/);
    assert.match(response.headers.get("content-disposition"), /^attachment; filename="audit-.*\.ndjson"$/);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-audit-chain-sequence"), "7");
    assert.equal(response.headers.get("x-audit-chain-hash"), head.hash);
    assert.equal(await response.text(), ndjson);
    assert.equal(calls[0].token, "good");
  });
  await withServer(async () => new Response("not a chain head\n", { headers: { "content-type": "application/x-ndjson" } }), async base => {
    assert.equal((await get(base, "/api/audit/export")).status, 503);
  });
  await withServer(async () => { throw new Error("down"); }, async base => {
    assert.equal((await get(base, "/api/audit/export")).status, 503);
  });
});

test("both inspection routes still require a verified staff token", async () => {
  await withServer(async () => Response.json(EVENTS), async base => {
    for (const path of ["/api/operations/summary", "/api/audit/events", "/api/audit/export"]) {
      assert.equal((await get(base, path, {})).status, 401, path);
      assert.equal((await get(base, path, { authorization: "Bearer nope" })).status, 401, path);
    }
    assert.equal((await fetch(new URL("/api/audit/verify", base), { method: "POST" })).status, 401);
  });
});
