// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Route tests of the exceptional-access post-audit review. The real HTTP
// handler runs against a stateful mock of the DX-OS
// `/v1/exceptional-accesses` surface; every call must carry the reviewer's own
// bearer, a caller outside the role or the selected unit is refused, and a
// saved conclusion keeps its access execution and its verified reviewer.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createAccessReviewService } from "../access-review.mjs";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { createStaffFor } from "../staff.mjs";

const TENANT = "tenant-a";
const UNIT = "phong-dieu-hanh";
const OTHER_UNIT = "don-vi-khac";
const STAMP = "2026-11-30T09:00:00.000Z";
const PENDING_ID = "55555555-5555-4555-8555-555555555555";
const REVIEWED_ID = "66666666-6666-4666-8666-666666666666";
const CAPABILITY = "urn:junctura:capability:33333333-3333-4333-8333-333333333333:lookup";
const REQUEST_ID = "8c7d6e5f-6666-4777-8888-9999aaaabbbb";

const AUTH = token => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

const claims = {
  good: { sub: "login-42", preferred_username: "nguyen-van-a", azp: "portal-web" },
  "role-outsider": { sub: "login-43", preferred_username: "le-van-c", azp: "portal-web" },
  unitless: { sub: "login-44", preferred_username: "tran-thi-b", azp: "portal-web" },
  other: { sub: "login-45", preferred_username: "pham-van-d", azp: "portal-web" },
};

const identities = {
  good: {
    subject: "login-42",
    tenantId: TENANT,
    roles: ["core-reader"],
    preferredUsername: "Nguyễn Văn A",
    units: [UNIT],
    unitPaths: [{ id: UNIT, path: `/${TENANT}/${UNIT}` }],
    groups: [`/${UNIT}/hau-kiem`],
  },
  "role-outsider": {
    subject: "login-43",
    tenantId: TENANT,
    roles: ["core-reader"],
    preferredUsername: "Lê Văn C",
    units: [UNIT],
    unitPaths: [{ id: UNIT, path: `/${TENANT}/${UNIT}` }],
    groups: [`/${UNIT}/van-thu`],
  },
  unitless: {
    subject: "login-44",
    tenantId: TENANT,
    roles: ["core-reader"],
    preferredUsername: "Trần Thị B",
    units: [UNIT],
    unitPaths: [{ id: UNIT, path: `/${TENANT}/${UNIT}` }],
    groups: [],
  },
  other: {
    subject: "login-45",
    tenantId: TENANT,
    roles: ["core-reader"],
    preferredUsername: "Phạm Văn D",
    units: [OTHER_UNIT],
    unitPaths: [{ id: OTHER_UNIT, path: `/${TENANT}/${OTHER_UNIT}` }],
    groups: [`/${OTHER_UNIT}/hau-kiem`],
  },
};

const pendingReview = () => ({
  taskId: PENDING_ID,
  executionId: PENDING_ID,
  state: "pending",
  actor: "nguyen-van-a",
  capabilityId: CAPABILITY,
  subjectId: "subject-7",
  accessedAt: "2026-11-29T08:00:00Z",
  justification: "Người bệnh không liên lạc được trong ca trực.",
  reviewedAt: null,
  reason: null,
});

const reviewedReview = () => ({
  taskId: REVIEWED_ID,
  executionId: REVIEWED_ID,
  state: "valid",
  actor: "tran-thi-b",
  capabilityId: CAPABILITY,
  subjectId: "subject-8",
  accessedAt: "2026-11-28T08:00:00Z",
  justification: "Cần đối chiếu hồ sơ ngoài giờ tiếp nhận.",
  reviewedAt: "2026-11-29T09:00:00Z",
  reason: "Đã đối chiếu với phiếu yêu cầu.",
});

/** A stateful mock of the DX-OS review queue and its reviewer-group check. */
function createCore({ down = false, malformed = false } = {}) {
  const state = {
    calls: [],
    tasks: new Map([[PENDING_ID, pendingReview()], [REVIEWED_ID, reviewedReview()]]),
    decisions: new Map(),
  };
  const core = async (token, path, init = {}) => {
    state.calls.push({ token, path, init });
    if (down) throw new TypeError("core down");
    if (token !== "good") return Response.json({ error: "exceptional_review_required", requestId: REQUEST_ID }, { status: 403 });
    const url = new URL(path, "http://core.invalid");
    const method = init.method ?? "GET";
    if (url.pathname === "/v1/exceptional-accesses" && method === "GET") {
      if (malformed) return Response.json({ tasks: "no" });
      return Response.json({ tasks: [...state.tasks.values()] });
    }
    const review = /^\/v1\/exceptional-accesses\/([0-9a-f-]{36})\/review$/u.exec(url.pathname);
    if (review && method === "POST") {
      const task = state.tasks.get(review[1]);
      if (!task) return Response.json({ error: "not_found" }, { status: 404 });
      const body = JSON.parse(init.body);
      const previous = state.decisions.get(review[1]);
      if (previous) {
        return previous.body === init.body
          ? Response.json(previous.receipt)
          : Response.json({ error: "already_reviewed" }, { status: 409 });
      }
      Object.assign(task, {
        state: body.decision,
        reviewedAt: STAMP,
        reason: body.reason,
      });
      const receipt = { taskId: task.taskId, executionId: task.executionId, state: body.decision, reviewedAt: STAMP };
      state.decisions.set(review[1], { body: init.body, receipt });
      return Response.json(receipt);
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };
  return { core, state };
}

function appOf(core) {
  const fetchIdentity = async token => identities[token] ? { status: 200, body: identities[token] } : { status: 401 };
  return createApp({
    verifyToken: async token => {
      if (!claims[token]) throw new AuthError("nope");
      return claims[token];
    },
    junctura: {},
    fetchExecution: async () => ({ ok: true, status: 200 }),
    fetchIdentity,
    staffFor: createStaffFor({ expectedTenant: TENANT, fetchIdentity }),
    packProjection: {},
    accessReview: createAccessReviewService({ core }),
    now: () => new Date(STAMP),
  });
}

async function withServer({ coreOptions, run }) {
  const fake = createCore(coreOptions);
  const server = createServer(appOf(fake.core));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base, fake.state);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const get = (base, path, token = "good") => fetch(new URL(path, base), { headers: { authorization: `Bearer ${token}` } });

const post = (base, path, body, token = "good") => fetch(new URL(path, base), {
  method: "POST",
  headers: AUTH(token),
  body: JSON.stringify(body),
});

test("the managing unit lists the review queue with the reviewer's own bearer", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    const response = await get(base, "/api/exceptional-accesses");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      unit: UNIT,
      items: [pendingReview(), reviewedReview()],
    });
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].token, "good", "the core sees the reviewer, never the application identity");
    assert.equal(state.calls[0].path, "/v1/exceptional-accesses");
    assert.equal(state.calls[0].init.method ?? "GET", "GET");

    await get(base, "/api/exceptional-accesses");
    assert.equal(state.calls.length, 2, "every read is a fresh core read, never a cache");
  } });
});

test("a caller outside the review role is refused by the core and keeps its request id", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    const list = await get(base, "/api/exceptional-accesses", "role-outsider");
    assert.equal(list.status, 403);
    assert.deepEqual(await list.json(), { error: "forbidden", requestId: REQUEST_ID });
    assert.equal(state.calls[0].token, "role-outsider");

    const review = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, {
      decision: "valid",
      reason: "Đã kiểm tra.",
    }, "role-outsider");
    assert.equal(review.status, 403);
    assert.deepEqual(await review.json(), { error: "forbidden", requestId: REQUEST_ID });
    assert.equal(state.calls[1].token, "role-outsider");
  } });
});

test("a caller outside the managing unit is refused before or by the core", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    const selection = await get(base, `/api/exceptional-accesses?unit=${OTHER_UNIT}`, "good");
    assert.equal(selection.status, 403, "the verified membership does not contain the selected unit");
    assert.equal(state.calls.length, 0, "nothing reaches DX-OS");

    const noGroup = await get(base, "/api/exceptional-accesses", "unitless");
    assert.equal(noGroup.status, 403, "a unit member without a verified role group is not a reviewer");
    assert.equal(state.calls.length, 0);

    const otherUnit = await get(base, `/api/exceptional-accesses`, "other");
    assert.equal(otherUnit.status, 403, "the core rejects the unit whose reviewer group is not configured");
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].token, "other");
  } });
});

test("saving a conclusion keeps the access execution and the verified reviewer", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    const body = { decision: "invalid", reason: "Không có phiếu yêu cầu tương ứng." };
    const response = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, body);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      taskId: PENDING_ID,
      executionId: PENDING_ID,
      state: "invalid",
      reviewedAt: STAMP,
      reason: body.reason,
      reviewer: { subject: "login-42", displayName: "Nguyễn Văn A", unit: UNIT },
    });
    assert.equal(state.calls.length, 1);
    assert.equal(state.calls[0].token, "good");
    assert.equal(state.calls[0].path, `/v1/exceptional-accesses/${PENDING_ID}/review`);
    assert.equal(state.calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(state.calls[0].init.body), body);

    const list = await get(base, "/api/exceptional-accesses");
    const page = await list.json();
    const saved = page.items.find(item => item.executionId === PENDING_ID);
    assert.equal(saved.state, "invalid");
    assert.equal(saved.reason, body.reason);
    assert.equal(saved.reviewedAt, STAMP);
  } });
});

test("an identical decision replays the saved receipt and a different one conflicts", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    const body = { decision: "valid", reason: "Đã đối chiếu." };
    const first = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, body);
    assert.equal(first.status, 200);
    const receipt = await first.json();
    const replay = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, body);
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), receipt);
    const conflict = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, {
      decision: "invalid",
      reason: "Kết luận khác.",
    });
    assert.equal(conflict.status, 409);
    assert.deepEqual(await conflict.json(), { error: "conflict" });
    assert.equal(state.tasks.get(PENDING_ID).state, "valid");
  } });
});

test("bad paths, bodies and queries are refused before DX-OS", async () => {
  await withServer({ coreOptions: {}, run: async (base, state) => {
    for (const path of ["/api/exceptional-accesses?limit=10", "/api/exceptional-accesses?unit=a&unit=b"]) {
      assert.equal((await get(base, path)).status, 400, path);
    }
    for (const path of [
      "/api/exceptional-accesses/not-a-uuid/review",
      `/api/exceptional-accesses/${PENDING_ID}/review?extra=1`,
    ]) {
      const response = await post(base, path, { decision: "valid", reason: "Đã kiểm tra." });
      assert.equal(response.status, 400, path);
    }
    for (const body of [
      {},
      { decision: "maybe", reason: "Đã kiểm tra." },
      { decision: "valid", reason: "" },
      { decision: "valid", reason: "   " },
      { decision: "valid", reason: "x".repeat(501) },
      { decision: "valid", reason: "Đã kiểm tra.", extra: true },
    ]) {
      const response = await post(base, `/api/exceptional-accesses/${PENDING_ID}/review`, body);
      assert.equal(response.status, 400, JSON.stringify(body));
    }
    const missingType = await fetch(new URL(`/api/exceptional-accesses/${PENDING_ID}/review`, base), {
      method: "POST",
      headers: { authorization: "Bearer good" },
      body: JSON.stringify({ decision: "valid", reason: "Đã kiểm tra." }),
    });
    assert.equal(missingType.status, 415);
    assert.equal(state.calls.length, 0, "no invalid request reaches the core");
  } });
});

test("an unavailable or malformed core is a 503, not an empty review queue", async () => {
  await withServer({ coreOptions: { down: true }, run: async base => {
    const response = await get(base, "/api/exceptional-accesses");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
  } });
  await withServer({ coreOptions: { malformed: true }, run: async base => {
    const response = await get(base, "/api/exceptional-accesses");
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "junctura_unavailable" });
  } });
});
