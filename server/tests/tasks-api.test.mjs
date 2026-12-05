// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Route tests of the Tier 3 task API. Every test runs the real Workspace
// handler and the real user-bearer transport against a stateful in-process
// DX-OS fixture: the authorized task inbox,
// the delegated execution lookup, claims, completion with the durable outbox and the
// live SSE feed. The mock checks the caller's own token on every call, so the
// tests also prove no app-scoped fallback ever replaces the staff bearer.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.mjs";
import { createUserCore } from "../core-user.mjs";
import { AuthError } from "../jwt.mjs";
import { projectPack } from "../pack-projection.mjs";
import { readPack } from "../packs.mjs";
import { createTaskCore, createTaskReferences } from "../tasks.mjs";

const PACK_DIR = fileURLToPath(new URL("../../examples/packs/education", import.meta.url));
const { pack } = await readPack(PACK_DIR);
const PACK = projectPack(pack);
const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const CASE_ID_2 = "11111111-2222-4333-8444-555555555555";
const OPENED_AT = "2026-11-19T10:00:00Z";
const SENDER_UNIT = "truong-tieu-hoc-a1";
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
  groups: ["/phong-giao-duc/van-thu", "/phong-giao-duc/lanh-dao"],
  canPublish: false,
};

const caseLabels = caseId => ({
  subject: caseId === CASE_ID ? "Hồ sơ thứ nhất" : "Hồ sơ thứ hai",
  senderUnit: SENDER_UNIT,
  createdAt: OPENED_AT,
});

/** A stateful mock of the DX-OS user-bearer surface the task core calls. */
function mockCore({ tasks = [taskOne], cases = { [taskOne.executionId]: CASE_ID, [taskTwo.executionId]: CASE_ID_2 }, caseLookupStatus, claim = null, complete = null, listStatus = 0, completeStatus = 0, claimStatus = 0, streamStatus = 0 } = {}) {
  const state = { tasks, cases, claim, complete, listStatus, completeStatus, claimStatus, streamStatus, calls: [], receipts: new Map() };
  const base = "https://core.example.test";
  const fetcher = async (url, request) => {
    const headers = Object.fromEntries(new Headers(request.headers));
    const header = headers["content-type"] ?? "";
    const bytes = request.body ?? Buffer.alloc(0);
    const body = header === "application/octet-stream" ? bytes : bytes.length ? JSON.parse(bytes) : null;
    state.calls.push({ method: request.method, path: url.pathname, query: url.search, headers, body });
    const json = (status, payload, headers) => Response.json(payload, { status, headers });

    if (url.pathname === "/v1/token-exchange") {
      if (headers.authorization !== "Bearer app" || body?.subjectToken !== "good") {
        return json(403, { error: "forbidden" });
      }
      return json(200, { access_token: "delegated", token_type: "Bearer" });
    }
    if (request.method === "GET" && url.pathname === "/v1/identity") {
      if (headers.authorization !== "Bearer delegated") return json(403, { error: "forbidden" });
      return json(200, {
        subject: SUBJECT, tenantId: "example", roles: ["core-reader"], groups: staff.groups,
        units: [staff.facility], unitPaths: [{ id: staff.facility, path: `/example/${staff.facility}` }],
      });
    }
    if (request.method === "GET" && url.pathname === "/v1/workflows/executions") {
      if (headers.authorization !== "Bearer delegated") return json(403, { error: "forbidden" });
      if (caseLookupStatus) return json(caseLookupStatus, { error: "unavailable" });
      const caseId = url.searchParams.get("caseId");
      const link = Object.entries(state.cases).find(([, candidate]) => candidate === caseId);
      if (!link) return json(200, { items: [], nextCursor: null });
      return json(200, {
        items: [{
          caseId, id: link[0], definition: { id: "chuyentruong:1:1", key: "chuyentruong" },
          status: "running", senderUnit: SENDER_UNIT, receiverUnit: staff.facility,
          dueAt: null, startedAt: OPENED_AT, updatedAt: OPENED_AT,
        }],
        nextCursor: null,
      });
    }
    if (request.method === "GET" && url.pathname.startsWith("/v1/workflows/executions/")) {
      if (headers.authorization !== "Bearer delegated") return json(403, { error: "forbidden" });
      const id = decodeURIComponent(url.pathname.split("/").at(-1));
      if (!state.cases[id]) return json(404, { error: "not_found" });
      return json(200, {
        id, caseId: state.cases[id], definitionId: "chuyentruong:1:1",
        input: {
          subject: caseLabels(state.cases[id]).subject,
          openedBy: { displayName: "Người gửi", unit: SENDER_UNIT },
          form: { "noi-dung": "Nội dung riêng của hồ sơ" },
        },
      });
    }
    if (headers.authorization !== "Bearer good") return json(401, { error: "not_authenticated" });

    if (request.method === "GET" && url.pathname === "/v1/workflows/tasks") {
      if (state.listStatus) return json(state.listStatus, { error: "unavailable" });
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const offset = Number(url.searchParams.get("cursor") ?? 0);
      const all = url.searchParams.get("overdue") === "true" ? state.tasks.filter(task => task.overdue) : state.tasks;
      const items = all.slice(offset, offset + limit);
      const next = offset + items.length < all.length ? String(offset + items.length) : null;
      return json(200, { items, nextCursor: next });
    }

    if (request.method === "PUT" && url.pathname.startsWith("/v2/objects/")) {
      if (header !== "application/octet-stream" || !bytes.length || !headers["idempotency-key"]) {
        return json(400, { error: "invalid_request" });
      }
      return json(201, { id: url.pathname.split("/").at(-1), size: bytes.length });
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
      const key = headers["idempotency-key"];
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
      const encoder = new TextEncoder();
      const body = new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('event: record.status.changed\ndata: {"recordId":"other"}\n\n'));
          controller.enqueue(encoder.encode('event: workflow.task.created\r'));
          controller.enqueue(encoder.encode('\ndata: {"taskId":"task-12-tiep-nhan-ho-so","executionId":"chuyentruong:12:345"}\r\n\r\n'));
          controller.close();
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }

    return json(404, { error: "not_found" });
  };
  return { state, base, fetcher };
}

async function withApp(options, run) {
  const core = mockCore(options);
  const junctura = {
    request: (path, { method, json }) => core.fetcher(new URL(path, core.base), {
      method,
      headers: { authorization: "Bearer app", "content-type": "application/json" },
      body: JSON.stringify(json),
    }),
  };
  const userCore = createUserCore({ baseUrl: core.base, fetcher: core.fetcher });
  const openPortal = () => createApp({
    verifyToken: async token => {
      if (token === "other") return { sub: "login-43", preferred_username: staff.username };
      if (token !== "good") throw new AuthError("bad token");
      return { sub: SUBJECT, preferred_username: staff.username };
    },
    staffFor: async () => ({ ok: true, staff }),
    junctura,
    fetchExecution: async () => ({ ok: true, status: 200 }),
    packProjection: PACK,
    taskCore: createTaskCore(userCore),
    sameClient: options.legacy ? null : { juncturaUrl: core.base, expectedTenant: "example", pack, fetcher: core.fetcher },
    taskReferences: createTaskReferences("shared-test-secret"),
    now: () => new Date("2026-11-29T00:00:00Z"),
  });
  let app = openPortal();
  const request = async (url, { method = "GET", headers = HEADERS, body } = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [body]), { url, method, headers });
    const chunks = [];
    let head;
    let response;
    const res = Object.assign(new EventEmitter(), {
      writeHead(status, headers) { head = { status, headers }; },
      write(chunk) { chunks.push(Buffer.from(chunk)); return true; },
      end(chunk) {
        if (chunk !== undefined) this.write(chunk);
        response = new Response(Buffer.concat(chunks), head);
      },
    });
    await app(req, res);
    assert.ok(response instanceof Response);
    return response;
  };
  return run(request, core, () => { app = openPortal(); return request; });
}

const get = (request, path, headers = HEADERS) => request(path, { headers });
const post = (request, path, body, headers = HEADERS) => request(path, {
  method: "POST",
  headers,
  body: body === undefined ? undefined : Buffer.from(JSON.stringify(body)),
});

test("GET /api/tasks lists the caller's inbox with authorized case labels, deadlines and claims", async () => {
  await withApp({ tasks: [taskOne, taskTwo] }, async (base, core) => {
    const response = await get(base, "/api/tasks?limit=50");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body, {
      items: [
        {
          taskId: TASK_ID,
          caseId: CASE_ID,
          ...caseLabels(CASE_ID),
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
          ...caseLabels(CASE_ID_2),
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
    const reads = core.state.calls.filter(call => call.path.startsWith("/v1/workflows/executions/"));
    assert.equal(reads.length, 2);
    assert.ok(reads.every(call => call.headers.authorization === "Bearer delegated"));
    const lookups = core.state.calls.filter(call => call.path === "/v1/workflows/executions");
    assert.deepEqual(lookups.map(call => new URLSearchParams(call.query).get("caseId")).sort(), [CASE_ID_2, CASE_ID]);
    assert.ok(lookups.every(call => call.headers.authorization === "Bearer delegated"));
    assert.equal(core.state.calls.filter(call => call.path === "/v1/token-exchange").length, 1);
    assert.equal(new URLSearchParams(listCall.query).get("unit"), staff.facility);
    assert.equal(new URLSearchParams(listCall.query).get("limit"), "50");
    assert.equal(new URLSearchParams(listCall.query).get("overdue"), null);
  });
});

test("GET /api/tasks omits case labels when the delegated case lookup is denied or unavailable", async () => {
  for (const caseLookupStatus of [403, 404, 503]) {
    await withApp({ caseLookupStatus }, async request => {
      assert.equal((await get(request, `/api/cases/${CASE_ID}`)).status, caseLookupStatus);
      const response = await get(request, "/api/tasks");
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), {
        items: [{ ...taskOne, caseId: CASE_ID, taskRef: reference() }],
        nextCursor: null,
      });
    });
  }
});

test("an authorized task remains actionable when Core has no accessible case ID", async () => {
  for (const options of [{ cases: {} }, { legacy: true }]) {
    await withApp(options, async (base, core) => {
      const response = await get(base, "/api/tasks");
      assert.equal(response.status, 200);
      const { items } = await response.json();
      assert.equal(items.length, 1);
      assert.equal(items[0].caseId, null);
      const completion = await post(base, `/api/tasks/${TASK_ID}/complete`, {
        taskRef: items[0].taskRef,
        decision: "tiep-nhan",
        records: [{ collection: "ws_case_notes", data: { executionId: taskOne.executionId, text: "Đã nhận" } }],
      }, { ...HEADERS, "idempotency-key": KEY });
      assert.equal(completion.status, 202);
      assert.equal((await completion.json()).caseId, null);
      assert.ok(core.state.calls.every(call => !call.path.startsWith("/v2/data/")));
    });
  }
});

test("a task for a different unit or group fails closed before any case lookup or mutation", async () => {
  for (const task of [{ ...taskOne, unit: "truong-khac" }, { ...taskOne, candidateGroups: ["nhom-khac"] }]) {
    await withApp({ tasks: [task] }, async (base, core) => {
      const response = await get(base, "/api/tasks");
      assert.equal(response.status, 503);
      assert.deepEqual(core.state.calls.map(call => call.path), ["/v1/workflows/tasks"]);
    });
  }
  await withApp({}, async (base, core) => {
    const wrongUnit = reference({ ...taskOne, unit: "truong-khac" });
    const response = await post(base, `/api/tasks/${TASK_ID}/claim`, { taskRef: wrongUnit });
    assert.equal(response.status, 403);
    assert.equal(core.state.calls.length, 0);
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
    for (const path of ["/api/tasks?limit=0", "/api/tasks?limit=101", "/api/tasks?limit=x", "/api/tasks?cursor=bad%20cursor", "/api/tasks?overdue=yes", "/api/tasks?limit=1&limit=2", "/api/tasks?candidateGroup=van-thu"]) {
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
    const wrongCase = await post(base, `/api/tasks/${TASK_ID}/complete`, {
      taskRef: reference(),
      decision: "tiep-nhan",
      records: [{ collection: "ws_case_notes", data: { caseId: CASE_ID_2, text: "Ngoài phạm vi" } }],
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(wrongCase.status, 400);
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
    const response = await post(base, `/api/tasks/${encodeURIComponent(task.taskId)}/claim`, { taskRef: reference(task) });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).taskId, "task:12");
    assert.ok(core.state.calls.some(call => call.path.endsWith("/claim")));
  });
});

test("POST /api/tasks/{id}/claim returns the active claim and preserves a held claim", async () => {
  await withApp({}, async (base, core) => {
    const response = await post(base, `/api/tasks/${TASK_ID}/claim`, { taskRef: reference() });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { taskId: TASK_ID, claimedBy: staff.username, claimedUntil: "2026-11-29T00:30:00Z" });
    assert.equal(core.state.calls.find(call => call.path.endsWith("/claim")).headers.authorization, "Bearer good");
  });
  await withApp({ claimStatus: 409 }, async base => {
    const response = await post(base, `/api/tasks/${TASK_ID}/claim`, { taskRef: reference() });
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


test("a task file uses the user bearer, and completion sends the object ID from its signed receipt", async () => {
  await withApp({ tasks: [FILE_TASK] }, async (base, core) => {
    const taskRef = reference(FILE_TASK, CASE_ID_2);
    const upload = await base(`/api/tasks/${FILE_TASK.taskId}/files`, {
      method: "POST",
      headers: { ...HEADERS, "content-type": "application/pdf", "x-task-ref": taskRef,
        "x-file-name": "document.pdf", "idempotency-key": KEY },
      body: Buffer.from("%PDF-1.5"),
    });
    assert.equal(upload.status, 200);
    const { fileRef } = await upload.json();
    const call = core.state.calls.find(item => item.method === "PUT");
    assert.equal(call.headers.authorization, "Bearer good");
    assert.equal(call.headers["idempotency-key"], KEY);
    assert.equal(call.body.toString(), "%PDF-1.5");
    assert.ok(core.state.calls.findIndex(item => item.path.endsWith("/claim")) < core.state.calls.indexOf(call));
    const complete = await post(base, `/api/tasks/${FILE_TASK.taskId}/complete`, {
      taskRef, decision: "dong-y-cap", form: { "ban-sao-hoc-ba": fileRef },
    }, { ...HEADERS, "idempotency-key": KEY });
    assert.equal(complete.status, 202);
    assert.deepEqual(core.state.calls.at(-1).body.output.form, { "ban-sao-hoc-ba": call.path.split("/").at(-1) });
  });
});
