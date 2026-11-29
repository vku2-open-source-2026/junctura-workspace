// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Route tests of the Tier 3 task API. Every test runs the real Workspace
// handler and the real user-bearer task core against a stateful mock of the
// pinned DX-OS wire surface on the HTTP loopback: the authorized task inbox,
// the ws_cases mirror join, claims, completion with the durable outbox and the
// live SSE feed. The mock checks the caller's own token on every call, so the
// tests also prove no app-scoped fallback ever replaces the staff bearer.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { readPackProjection } from "../pack-projection.mjs";
import { createTaskCore, createTaskReferences } from "../tasks.mjs";

const PACK_DIR = fileURLToPath(new URL("../../examples/packs/education", import.meta.url));
const PACK = await readPackProjection(PACK_DIR);
const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const CASE_ID_2 = "11111111-2222-4333-8444-555555555555";
const TASK_ID = "task-12-tiep-nhan-ho-so";
const TASK_ID_2 = "task-13-xet-duyet";
const HEADERS = { authorization: "Bearer good", "content-type": "application/json" };
const KEY = "a1b2c3d4-3333-4444-8555-666677778888";
const REFERENCES = createTaskReferences("shared-test-secret");
const SUBJECT = "login-42";

const taskOne = {
  taskId: TASK_ID,
  executionId: "chuyentruong:12:345",
  definitionKey: "chuyentruong",
  stepKey: "tiep-nhan-ho-so",
  name: "Tiếp nhận hồ sơ",
  unit: "phong-giao-duc",
  candidateGroups: ["van-thu"],
  dueAt: "2026-11-20T00:00:00Z",
  overdue: true,
  claimedBy: null,
  claimedUntil: null,
};

const taskTwo = {
  ...taskOne,
  taskId: TASK_ID_2,
  executionId: "chuyentruong:13:346",
  stepKey: "xet-duyet",
  name: "Xét duyệt chuyển trường",
  candidateGroups: ["lanh-dao"],
  dueAt: null,
  overdue: false,
};

const FILE_TASK = { ...taskTwo, definitionKey: "capbansaohocba", stepKey: "cap-ban-sao" };
const reference = (task = taskOne, caseId = CASE_ID, subject = SUBJECT) =>
  REFERENCES.issue({ ...task, caseId }, subject);

const staff = {
  username: "vanthu.truong",
  displayName: "Nguyễn Văn A",
  facility: "phong-giao-duc",
  groups: ["/phong-giao-duc/van-thu"],
  canPublish: false,
};

/** A stateful mock of the DX-OS user-bearer surface the task core calls. */
async function startMockCore({ tasks = [taskOne], cases = { [taskOne.executionId]: CASE_ID, [taskTwo.executionId]: CASE_ID_2 }, claim = null, complete = null, listStatus = 0, completeStatus = 0, claimStatus = 0, streamStatus = 0 } = {}) {
  const state = { tasks, cases, claim, complete, listStatus, completeStatus, claimStatus, streamStatus, calls: [], receipts: new Map() };
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", chunk => chunks.push(chunk));
    request.on("end", async () => {
      const url = new URL(request.url, "http://loopback");
      const bytes = Buffer.concat(chunks);
      const header = request.headers["content-type"] ?? "";
      const body = header.startsWith("multipart/form-data")
        ? await new Response(bytes, { headers: { "content-type": header } }).formData()
        : bytes.length ? JSON.parse(bytes.toString("utf8")) : null;
      const call = { method: request.method, path: url.pathname, query: url.search, headers: request.headers, body };
      state.calls.push(call);
      const json = (status, payload, headers = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(JSON.stringify(payload));
      };
      // /v1 workflow and event routes answer to the caller's own login bearer;
      // the /v2 app-owned records and objects answer to the workspace app identity.
      const appCall = url.pathname.startsWith("/v2/");
      if (request.headers.authorization !== (appCall ? "Bearer app" : "Bearer good")) {
        return json(401, { error: "not_authenticated" });
      }

      if (request.method === "GET" && url.pathname === "/v1/workflows/tasks") {
        if (state.listStatus) return json(state.listStatus, { error: "unavailable" });
        const limit = Number(url.searchParams.get("limit") ?? 20);
        const offset = Number(url.searchParams.get("cursor") ?? 0);
        const all = url.searchParams.get("overdue") === "true" ? state.tasks.filter(task => task.overdue) : state.tasks;
        const items = all.slice(offset, offset + limit);
        const next = offset + items.length < all.length ? String(offset + items.length) : null;
        return json(200, { items, nextCursor: next });
      }

      if (request.method === "GET" && url.pathname === "/v2/data/ws_cases") {
        const where = url.searchParams.get("where[executionId]");
        if (!where?.startsWith('eq:"')) return json(400, { error: "invalid_query" });
        const executionId = JSON.parse(where.slice(3));
        const caseId = state.cases[executionId];
        return json(200, { items: caseId ? [{ id: caseId, data: { executionId } }] : [], nextCursor: null });
      }

      if (request.method === "GET" && url.pathname.startsWith("/v2/data/ws_cases/")) {
        const id = url.pathname.split("/").at(-1);
        const match = Object.entries(state.cases).find(([, caseId]) => caseId === id);
        if (!match) return json(404, { error: "not_found" });
        return json(200, { id, data: { executionId: match[0] } });
      }

      if (request.method === "PUT" && url.pathname.startsWith("/v2/objects/")) {
        const file = body.get("file");
        const ref = body.get("recordRef");
        if (file?.type !== "application/octet-stream" || ref?.type !== "application/json") {
          return json(415, { error: "invalid_multipart" });
        }
        return json(201, { id: url.pathname.split("/").at(-1), recordRef: JSON.parse(await ref.text()) });
      }

      if (request.method === "POST" && /^\/v1\/workflows\/tasks\/[^/]+\/claim$/.test(url.pathname)) {
        if (state.claimStatus) {
          return json(state.claimStatus, state.claim ?? { error: "task_claimed", claimedBy: "Trần Thị B", claimedUntil: "2026-11-27T09:30:00Z" }, { "x-request-id": "6f2e3d4c-5555-4666-8777-888899990000" });
        }
        return json(200, state.claim ?? { taskId: decodeURIComponent(url.pathname.split("/").at(-2)), claimedBy: staff.username, claimedUntil: "2026-11-29T00:30:00Z" });
      }

      if (request.method === "POST" && /^\/v1\/workflows\/executions\/.+\/complete$/.test(url.pathname)) {
        if (state.completeStatus) return json(state.completeStatus, state.complete ?? { error: "task_claimed" }, { "x-request-id": "6f2e3d4c-5555-4666-8777-888899990000" });
        const executionId = decodeURIComponent(url.pathname.split("/").at(-2));
        const key = request.headers["idempotency-key"];
        const receipt = state.receipts.get(`${executionId}:${key}`);
        if (receipt) {
          if (receipt.digest !== JSON.stringify(body)) return json(422, { error: "idempotency_key_reused" });
          return json(202, receipt.answer);
        }
        if (!state.tasks.some(task => task.taskId === body.taskId && task.executionId === executionId)) {
          return json(404, { error: "not_found" });
        }
        const answer = state.complete ?? { taskId: body.taskId, completionStatus: "pending", execution: { id: executionId, status: "running", input: {} } };
        state.receipts.set(`${executionId}:${key}`, { digest: JSON.stringify(body), answer });
        state.tasks = state.tasks.filter(task => task.taskId !== body.taskId);
        return json(202, answer);
      }

      if (request.method === "GET" && url.pathname === "/v1/events") {
        if (state.streamStatus) return json(state.streamStatus, { error: "unavailable" });
        response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
        response.write('event: record.status.changed\ndata: {"recordId":"other"}\n\n');
        response.write('event: workflow.task.created\ndata: {"taskId":"task-12-tiep-nhan-ho-so","executionId":"chuyentruong:12:345"}\n\n');
        setTimeout(() => response.end(), 20);
        return;
      }

      return json(404, { error: "not_found" });
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  return {
    state,
    base: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

async function withApp(options, run) {
  const core = await startMockCore(options);
  // The SDK app-identity client the Workspace uses for its own /v2 records and
  // objects, pointed at the same mock: a distinct bearer, never the user token.
  const recordClient = {
    request: (path, { method = "GET", body, idempotencyKey } = {}) => fetch(new URL(path, core.base), {
      method,
      headers: { authorization: "Bearer app", ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}) },
      ...(body === undefined ? {} : { body }),
    }),
  };
  async function openPortal() {
    const app = createServer(createApp({
      verifyToken: async token => {
        if (token === "other") return { sub: "login-43", preferred_username: staff.username };
        if (token !== "good") throw new AuthError("bad token");
        return { sub: SUBJECT, preferred_username: staff.username };
      },
      staffFor: async () => ({ ok: true, staff }),
      junctura: {},
      fetchExecution: async () => ({ ok: true, status: 200 }),
      packProjection: PACK,
      taskCore: createTaskCore({ baseUrl: core.base, timeoutMs: 2000, recordClient }),
      taskReferences: createTaskReferences("shared-test-secret"),
      now: () => new Date("2026-11-29T00:00:00Z"),
    }));
    await new Promise(resolve => app.listen(0, "127.0.0.1", resolve));
    return app;
  }
  let app = await openPortal();
  const origin = () => `http://127.0.0.1:${app.address().port}`;
  try {
    return await run(origin(), core, async () => {
      await new Promise(resolve => app.close(resolve));
      app = await openPortal();
      return origin();
    });
  } finally {
    await new Promise(resolve => app.close(resolve));
    await core.close();
  }
}

const get = (base, path, headers = HEADERS) => fetch(new URL(path, base), { headers });
const post = (base, path, body, headers = HEADERS) => fetch(new URL(path, base), {
  method: "POST",
  headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  body: body === undefined ? undefined : JSON.stringify(body),
});

test("GET /api/tasks lists the caller's inbox with cases, deadlines and claims joined", async () => {
  await withApp({ tasks: [taskOne, taskTwo] }, async (base, core) => {
    const response = await get(base, "/api/tasks?limit=50");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      items: [
        {
          taskId: TASK_ID,
          caseId: CASE_ID,
          taskRef: reference(),
          executionId: "chuyentruong:12:345",
          definitionKey: "chuyentruong",
          stepKey: "tiep-nhan-ho-so",
          name: "Tiếp nhận hồ sơ",
          unit: "phong-giao-duc",
          candidateGroups: ["van-thu"],
          dueAt: "2026-11-20T00:00:00Z",
          overdue: true,
          claimedBy: null,
          claimedUntil: null,
        },
        {
          taskId: TASK_ID_2,
          caseId: CASE_ID_2,
          taskRef: reference(taskTwo, CASE_ID_2),
          executionId: "chuyentruong:13:346",
          definitionKey: "chuyentruong",
          stepKey: "xet-duyet",
          name: "Xét duyệt chuyển trường",
          unit: "phong-giao-duc",
          candidateGroups: ["lanh-dao"],
          dueAt: null,
          overdue: false,
          claimedBy: null,
          claimedUntil: null,
        },
      ],
      nextCursor: null,
    });
    const listCall = core.state.calls.find(call => call.path === "/v1/workflows/tasks");
    assert.equal(listCall.headers.authorization, "Bearer good", "the caller's own token, never the app identity");
    const joinCall = core.state.calls.find(call => call.path === "/v2/data/ws_cases");
    assert.equal(joinCall.headers.authorization, "Bearer app", "the ws_cases join reads the workspace mirror with the app identity, never the user token");
    assert.equal(new URLSearchParams(listCall.query).get("limit"), "50");
    assert.equal(new URLSearchParams(listCall.query).get("overdue"), null);
  });
});

test("task pages use the opaque cursor unchanged and the overdue filter narrows the authorized set", async () => {
  await withApp({ tasks: [taskOne, taskTwo] }, async (base, core) => {
    const first = await (await get(base, "/api/tasks?limit=1")).json();
    assert.equal(first.items.length, 1);
    assert.equal(first.nextCursor, "1");
    const second = await (await get(base, `/api/tasks?limit=1&cursor=${first.nextCursor}`)).json();
    assert.equal(second.items.length, 1);
    assert.equal(second.items[0].taskId, TASK_ID_2);
    assert.equal(second.nextCursor, null);
    const overdue = await (await get(base, "/api/tasks?limit=1&overdue=true")).json();
    assert.deepEqual(overdue.items.map(task => task.taskId), [TASK_ID]);
    assert.equal(overdue.nextCursor, null, "the one overdue task is the only page");
    const listCalls = core.state.calls.filter(call => call.path === "/v1/workflows/tasks");
    assert.equal(listCalls.length, 3);
    assert.equal(new URLSearchParams(listCalls[1].query).get("cursor"), "1");
    assert.equal(new URLSearchParams(listCalls[2].query).get("overdue"), "true");
  });
});

test("list query validation rejects bad limits, cursors and overdue values before any upstream call", async () => {
  await withApp({}, async (base, core) => {
    for (const path of ["/api/tasks?limit=0", "/api/tasks?limit=101", "/api/tasks?limit=x", "/api/tasks?cursor=bad%20cursor", "/api/tasks?overdue=yes"]) {
      const response = await get(base, path);
      assert.equal(response.status, 400, path);
      assert.equal((await response.json()).error, "invalid_input");
    }
    assert.equal(core.state.calls.length, 0);
  });
});

test("an unavailable task core answers 503 junctura_unavailable", async () => {
  await withApp({ listStatus: 503 }, async base => {
    const response = await get(base, "/api/tasks");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, "junctura_unavailable");
  });
});

test("POST /api/tasks/{id}/complete sends decision, reason, the pack form and records with the same key", async () => {
  await withApp({}, async (base, core) => {
    const response = await post(base, `/api/tasks/${TASK_ID}/complete`, {
      taskRef: reference(),
      decision: "tiep-nhan",
      form: { "ghi-chu-tiep-nhan": "Đã nhận hồ sơ" },
      records: [{ collection: "ws_case_notes", data: { caseId: CASE_ID, text: "Đã nhận hồ sơ" } }],
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { taskId: TASK_ID, caseId: CASE_ID, completionStatus: "pending" });
    const completeCall = core.state.calls.find(call => call.path.endsWith("/complete"));
    assert.equal(completeCall.path, `/v1/workflows/executions/${encodeURIComponent("chuyentruong:12:345")}/complete`);
    assert.equal(completeCall.headers["idempotency-key"], KEY);
    assert.equal(completeCall.headers.authorization, "Bearer good");
    assert.deepEqual(completeCall.body, {
      taskId: TASK_ID,
      output: { decision: "tiep-nhan", form: { "ghi-chu-tiep-nhan": "Đã nhận hồ sơ" } },
      records: [{ collection: "ws_case_notes", data: { caseId: CASE_ID, text: "Đã nhận hồ sơ" } }],
    });
  });
});

test("an accepted completion with a lost response replays via Core on another Workspace instance", async () => {
  await withApp({}, async (base, core, restart) => {
    const headers = { ...HEADERS, "idempotency-key": KEY };
    const list = await (await get(base, "/api/tasks")).json();
    const body = { taskRef: list.items[0].taskRef, decision: "tiep-nhan" };
    const path = `/api/tasks/${TASK_ID}/complete`;
    const first = await post(base, path, body, headers);
    assert.equal(first.status, 202);
    const firstBody = await first.json();
    assert.equal(core.state.tasks.length, 0);

    base = await restart();
    const replay = await post(base, path, body, headers);
    assert.equal(replay.status, 202);
    assert.deepEqual(await replay.json(), firstBody);
    assert.equal(core.state.receipts.size, 1);
    assert.equal(core.state.calls.filter(call => call.path.endsWith("/complete")).length, 2);

    const changed = await post(base, path, { ...body, reason: "Thay đổi" }, headers);
    assert.equal(changed.status, 422);
    assert.equal((await changed.json()).error, "idempotency_key_reused");

    core.state.completeStatus = 403;
    core.state.complete = { error: "task_group_required" };
    const revoked = await post(base, path, body, headers);
    assert.equal(revoked.status, 403);
  });
});

test("completion validates the Idempotency-Key, pack decision and reason before touching DX-OS", async () => {
  await withApp({}, async (base, core) => {
    const missingKey = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" });
    assert.equal(missingKey.status, 400);
    const upperKey = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY.toUpperCase() });
    assert.equal(upperKey.status, 400);
    const unknownDecision = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "khong-co" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(unknownDecision.status, 400);
    const reasonRequired = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tu-choi-tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(reasonRequired.status, 400);
    const badCollection = await post(base, `/api/tasks/${TASK_ID}/complete`, {
      taskRef: reference(),
      decision: "tiep-nhan",
      records: [{ collection: "registry_records", data: { text: "x" } }],
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(badCollection.status, 400);
    const callerIdentity = await post(base, `/api/tasks/${TASK_ID}/complete`, {
      taskRef: reference(),
      decision: "tiep-nhan",
      records: [{ collection: "ws_case_notes", data: { text: "x", author: { displayName: "Giả mạo" } } }],
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(callerIdentity.status, 400);
    assert.equal(core.state.calls.filter(call => call.path.endsWith("/complete")).length, 0, "nothing reached the core");
  });
});

test("task routing references are bound to the verified subject and task ID", async () => {
  await withApp({}, async (base, core) => {
    const response = await post(base, "/api/tasks/task-khac/complete", { taskRef: reference(), decision: "tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(response.status, 400);
    const otherUser = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" }, {
      ...HEADERS, authorization: "Bearer other", "idempotency-key": KEY,
    });
    assert.equal(otherUser.status, 400);
    assert.equal(core.state.calls.length, 0);
  });
});

test("DX-OS task refusals are preserved: group refusal, claim conflict and completion conflict", async () => {
  await withApp({ completeStatus: 403, complete: { error: "task_group_required" } }, async base => {
    const response = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).error, "task_group_required");
  });
  await withApp({ completeStatus: 409, complete: { error: "task_claimed", claimedBy: "Trần Thị B", claimedUntil: "2026-11-27T09:30:00Z" } }, async base => {
    const response = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error, "task_claimed");
    assert.equal(body.claimedBy, "Trần Thị B");
    assert.equal(body.claimedUntil, "2026-11-27T09:30:00Z");
  });
  await withApp({ completeStatus: 409, complete: { error: "task_already_completed" } }, async base => {
    const response = await post(base, `/api/tasks/${TASK_ID}/complete`, { taskRef: reference(), decision: "tiep-nhan" }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(response.status, 409);
    assert.equal((await response.json()).error, "task_already_completed");
  });
});

test("percent-encoded task ids are decoded before validation", async () => {
  const task = { ...taskOne, taskId: "task:12" };
  await withApp({ tasks: [task], cases: { [task.executionId]: CASE_ID } }, async (base, core) => {
    const response = await post(base, `/api/tasks/${encodeURIComponent(task.taskId)}/claim`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).taskId, "task:12");
    assert.ok(core.state.calls.some(call => call.path.endsWith("/claim")));
  });
});

test("POST /api/tasks/{id}/claim returns the active claim and preserves a held claim", async () => {
  await withApp({}, async (base, core) => {
    const response = await post(base, `/api/tasks/${TASK_ID}/claim`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { taskId: TASK_ID, claimedBy: staff.username, claimedUntil: "2026-11-29T00:30:00Z" });
    assert.equal(core.state.calls.find(call => call.path.endsWith("/claim")).headers.authorization, "Bearer good");
  });
  await withApp({ claimStatus: 409 }, async base => {
    const response = await post(base, `/api/tasks/${TASK_ID}/claim`);
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.error, "task_claimed");
    assert.equal(body.claimedBy, "Trần Thị B");
  });
});

test("GET /api/tasks/events proxies the DX-OS SSE stream with the caller's token", async () => {
  await withApp({}, async (base, core) => {
    const response = await get(base, "/api/tasks/events");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/event-stream/);
    const body = await response.text();
    assert.match(body, /^: connected/);
    assert.match(body, /event: workflow\.task\.created/);
    assert.match(body, /"taskId":"task-12-tiep-nhan-ho-so"/);
    assert.doesNotMatch(body, /record.status.changed|recordId/);
    assert.equal(core.state.calls.find(call => call.path === "/v1/events").headers.authorization, "Bearer good");
  });
});

test("an unavailable event feed is 503 JSON before any stream header", async () => {
  await withApp({ streamStatus: 503 }, async base => {
    const response = await get(base, "/api/tasks/events");
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal((await response.json()).error, "junctura_unavailable");
  });
});


test("a case-bound file is scanned by Core before its object ID is sent in the step output", async () => {
  await withApp({ tasks: [FILE_TASK] }, async (base, core) => {
    const taskRef = reference(FILE_TASK, CASE_ID_2);
    const upload = await fetch(`${base}/api/tasks/${FILE_TASK.taskId}/files`, {
      method: "POST",
      headers: { ...HEADERS, "content-type": "application/pdf", "x-task-ref": taskRef,
        "x-file-name": "document.pdf", "idempotency-key": KEY },
      body: Buffer.from("%PDF-1.5"),
    });
    assert.equal(upload.status, 200);
    const { fileRef } = await upload.json();
    const call = core.state.calls.find(item => item.method === "PUT");
    assert.equal(call.headers.authorization, "Bearer app", "the case-bound object is written with the workspace app identity");
    assert.equal(await call.body.get("file").text(), "%PDF-1.5");
    assert.deepEqual(JSON.parse(await call.body.get("recordRef").text()), { collection: "ws_cases", id: CASE_ID_2 });
    const complete = await post(base, `/api/tasks/${FILE_TASK.taskId}/complete`, {
      taskRef, decision: "dong-y-cap", form: { "ban-sao-hoc-ba": fileRef },
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(complete.status, 202);
    assert.deepEqual(core.state.calls.at(-1).body.output.form, { "ban-sao-hoc-ba": call.path.split("/").at(-1) });
  });
});
