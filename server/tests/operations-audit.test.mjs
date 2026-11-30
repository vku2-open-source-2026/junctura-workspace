// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Tests of the operations report and audit inspection routes. The real HTTP
// server runs on loopback with fake DX-OS transports: the operations report is
// checked for an exchange followed by aggregate calls carrying the delegated
// bearer (never the login or application bearer), while audit inspection keeps
// the caller's own bearer.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { createCaseService } from "../cases.mjs";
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

function appOf(core, cases = null) {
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
    ...(cases ? { cases } : {}),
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

const GENERATED = "2026-11-20T10:00:00.000Z";
const APP_ID = "22222222-2222-4222-8222-222222222222";

const ROWS = {
  "": [{ count: 9 }],
  status: [{ status: "running", count: 5 }, { status: "completed", count: 4 }],
  definitionKey: [{ definitionKey: "chuyentruong", count: 6 }, { definitionKey: "capbansaohocba", count: 3 }],
  senderUnit: [{ senderUnit: "truong-a", count: 5 }, { senderUnit: "truong-b", count: 4 }],
  receiverUnit: [{ receiverUnit: "phong-dieu-hanh", count: 9 }],
  startDay: [{ startDay: "2026-11-19", count: 4 }, { startDay: "2026-11-20", count: 5 }],
};

function aggregateAnswer(path) {
  const url = new URL(path, "http://core");
  assert.equal(url.pathname, "/v1/workflows/executions:aggregate");
  const groupBy = url.searchParams.getAll("groupBy");
  assert.ok(groupBy.length <= 1);
  const key = groupBy[0] ?? "";
  const rows = ROWS[key];
  assert.ok(rows, `unexpected groupBy ${key}`);
  return Response.json({
    rows,
    total: rows.reduce((sum, row) => sum + row.count, 0),
    source: {
      resource: "workflow_executions",
      scope: "delegated-participant",
      tenantId: TENANT,
      appId: APP_ID,
      groupBy,
      from: null,
      to: null,
      status: null,
      definitionKey: null,
    },
    generatedAt: GENERATED,
  });
}

const MINIMAL_PACK = {
  manifest: { id: "protocol-pack", version: "1.0.0" },
  units: { units: [] },
  workflows: [],
};

const juncturaError = (status, code) =>
  Object.assign(new Error(`Junctura request failed (${status}, ${code})`), { name: "JuncturaError", status, code });

/**
 * The same-client case service over a fake app credential and a delegated
 * transport. Only POST /v1/token-exchange reaches the SDK; every aggregate read
 * must carry the delegated bearer.
 */
function operationsSetup({ exchange = "ok", aggregate = aggregateAnswer } = {}) {
  const requests = [];
  const exchanges = [];
  const junctura = {
    async request(path, options = {}) {
      requests.push({ path, method: options.method ?? "GET" });
      assert.equal(path, "/v1/token-exchange");
      assert.equal(options.method, "POST");
      exchanges.push(options.json);
      if (exchange === "rejected") throw juncturaError(403, "not_assigned_to_app");
      if (exchange === "unauthorized") throw juncturaError(401, "not_authenticated");
      if (exchange === "down") throw juncturaError(503, "gateway_unavailable");
      if (exchange === "malformed") return Response.json({});
      return Response.json({ access_token: "delegated-good", token_type: "Bearer", expires_in: 30 });
    },
  };
  const delegatedCalls = [];
  const fetcher = async (url, init) => {
    assert.equal(url.origin, "https://core.example.test");
    delegatedCalls.push({ path: `${url.pathname}${url.search}`, authorization: init.headers.authorization });
    return aggregate(url, init);
  };
  const cases = createCaseService({
    junctura,
    juncturaUrl: "https://core.example.test",
    expectedTenant: TENANT,
    pack: MINIMAL_PACK,
    fetcher,
    now: NOW,
  });
  return { cases, requests, exchanges, delegatedCalls };
}

/** The portal over the case service; the user-bearer `core` transport records any fallback attempt. */
async function withOperationsServer(options, run) {
  const setup = operationsSetup(options);
  const coreCalls = [];
  const core = async (token, path, init) => {
    coreCalls.push({ token, path, init });
    return Response.json({});
  };
  const server = createServer(appOf(core, setup.cases));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base, setup, coreCalls);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test("the operations report exchanges the caller token and reads every aggregate with the delegated bearer", async () => {
  await withOperationsServer({}, async (base, setup, coreCalls) => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.resource, "workflow_executions");
    assert.equal(body.generatedAt, GENERATED);
    assert.equal(body.total.count, 9);
    assert.deepEqual(body.total.source, {
      resource: "workflow_executions", scope: "delegated-participant", tenantId: TENANT, appId: APP_ID,
      groupBy: [], from: null, to: null, status: null, definitionKey: null,
    });
    assert.deepEqual(body.dimensions.map(item => item.id), ["status", "recordType", "senderUnit", "receiverUnit", "day"]);
    assert.deepEqual(body.dimensions[0].items, [{ key: ["running"], count: 5 }, { key: ["completed"], count: 4 }]);
    assert.deepEqual(body.dimensions[1].items, [{ key: ["chuyentruong"], count: 6 }, { key: ["capbansaohocba"], count: 3 }]);
    assert.deepEqual(body.dimensions[4].items, [{ key: ["2026-11-19"], count: 4 }, { key: ["2026-11-20"], count: 5 }]);
    assert.equal(body.dimensions[0].query, "/v1/workflows/executions:aggregate?groupBy=status");
    assert.equal(body.dimensions[1].groupBy, "definitionKey");
    assert.equal(body.dimensions[1].query, "/v1/workflows/executions:aggregate?groupBy=definitionKey");
    assert.deepEqual(body.dimensions[4].source.groupBy, ["startDay"]);
    assert.deepEqual(setup.exchanges, [{ subjectToken: "good" }]);
    assert.deepEqual(setup.requests.map(call => call.path), ["/v1/token-exchange"]);
    assert.ok(setup.delegatedCalls.every(call => call.authorization === "Bearer delegated-good"),
      "every aggregate read uses the delegated bearer");
    assert.deepEqual(setup.delegatedCalls.map(call => call.path), [
      "/v1/workflows/executions:aggregate",
      "/v1/workflows/executions:aggregate?groupBy=status",
      "/v1/workflows/executions:aggregate?groupBy=definitionKey",
      "/v1/workflows/executions:aggregate?groupBy=senderUnit",
      "/v1/workflows/executions:aggregate?groupBy=receiverUnit",
      "/v1/workflows/executions:aggregate?groupBy=startDay",
    ]);
    assert.deepEqual(coreCalls, [], "neither the login bearer nor the application identity is a fallback");
  });
});

test("the operations report renders an empty execution set instead of failing", async () => {
  await withOperationsServer({
    aggregate: async path => {
      const body = await aggregateAnswer(path).json();
      return Response.json({ ...body, rows: [], total: 0 });
    },
  }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.total.count, 0);
    assert.deepEqual(body.dimensions.map(item => item.items), [[], [], [], [], []]);
  });
});

test("the operations report accepts only the delegated-participant source scope", async () => {
  await withOperationsServer({
    aggregate: async path => {
      const body = await aggregateAnswer(path).json();
      return Response.json({ ...body, source: { ...body.source, scope: "tenant-management", appId: null } });
    },
  }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
  });
});

test("the operations report keeps a 403, an outage and a malformed aggregate answer apart", async () => {
  await withOperationsServer({ aggregate: async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }) }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "forbidden" });
  });
  await withOperationsServer({ aggregate: async () => { throw new Error("down"); } }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
  });
  await withOperationsServer({ aggregate: async () => Response.json({ count: 1, groups: [] }) }, async base => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503, "an aggregate without its source is unusable");
  });
});

test("the operations report refuses a rejected exchange and fails closed when the exchange is unusable", async () => {
  for (const [exchange, status, code] of [
    ["rejected", 403, "forbidden"],
    ["unauthorized", 403, "forbidden"],
    ["down", 503, "junctura_unavailable"],
    ["malformed", 503, "junctura_unavailable"],
  ]) {
    await withOperationsServer({ exchange }, async (base, setup, coreCalls) => {
      const response = await get(base, "/api/operations/summary");
      assert.equal(response.status, status, exchange);
      assert.deepEqual(await response.json(), { error: code }, exchange);
      assert.equal(setup.delegatedCalls.length, 0, `${exchange}: no aggregate is read without a usable delegated bearer`);
      assert.deepEqual(coreCalls, [], `${exchange}: no fallback to the login or backend bearer`);
    });
  }
});

test("the operations report refuses a mixed, incomplete or inconsistent aggregate", async () => {
  const answer = path => {
    const body = aggregateAnswer(path);
    return body;
  };
  const variants = [
    async path => Response.json({ ...(await answer(path).json()), total: 10 }),
    async path => Response.json({ ...(await answer(path).json()), rows: [{ status: "running", count: 5 }, { status: "running", count: 4 }] }),
    async path => {
      const body = await answer(path).json();
      return Response.json({ ...body, source: { ...body.source, groupBy: ["status"] } });
    },
    async path => {
      const body = await answer(path).json();
      return Response.json({ ...body, rows: [{ status: "running", senderUnit: "truong-a", count: 9 }] });
    },
    async path => {
      const body = await answer(path).json();
      return Response.json({ ...body, generatedAt: "yesterday" });
    },
    async path => {
      const body = await answer(path).json();
      if (path.endsWith("groupBy=status")) return Response.json({ ...body, source: { ...body.source, tenantId: "other" } });
      return Response.json(body);
    },
  ];
  for (const aggregate of variants) {
    await withOperationsServer({ aggregate }, async base => {
      assert.equal((await get(base, "/api/operations/summary")).status, 503);
    });
  }
});

test("the operations report accepts only the portal's unit selector and nothing else", async () => {
  await withOperationsServer({}, async (base, setup) => {
    assert.equal((await get(base, "/api/operations/summary?ownerAppId=other")).status, 400);
    assert.equal(setup.requests.length, 0, "nothing reaches DX-OS");
    assert.equal(setup.delegatedCalls.length, 0, "nothing reaches the aggregate transport");
    assert.equal((await get(base, "/api/operations/summary?unit=phong-dieu-hanh")).status, 200);
    assert.equal(setup.requests.length, 1);
  });
});

test("without the delegated case service the operations report fails closed instead of using the login bearer", async () => {
  await withServer(aggregateAnswer, async (base, calls) => {
    const response = await get(base, "/api/operations/summary");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
    assert.equal(calls.length, 0, "the login bearer is never used as a fallback");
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
