// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The Workspace HTTP handler exercises the real pack reader and the delegated
// contract against an in-process Core fixture with no listening sockets.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { packContentHash, recordKeyFor } from "../pack-lifecycle.mjs";
import { readPack } from "../packs.mjs";
import { createStaffFor } from "../staff.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const EDUCATION_DIR = path.join(ROOT, "examples", "packs", "education");
const HEALTH_SAMPLE_DIR = path.join(ROOT, "examples", "packs", "health");

const TENANT = "junctura";
const SESSION_SUBJECT = "login-42";
const BASE_MS = Date.parse("2026-11-27T09:00:00.000Z");
const STAMP = "2026-11-27T09:00:00.000Z";
const OPEN_KEY = "5d3e7a90-1c2b-4f6a-8e9d-0b4c2a7f5e31";
const iso = days => new Date(BASE_MS + days * 86_400_000).toISOString();
const AUTH = { authorization: "Bearer good", "content-type": "application/json" };
let serial = 0;
const uuid = () => `c0a80100-0000-4000-8000-${String(++serial).padStart(12, "0")}`;

async function loadPackState(dir) {
  const result = await readPack(dir);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.pack;
}
const EDUCATION = await loadPackState(EDUCATION_DIR);
const HEALTH_SAMPLE = await loadPackState(HEALTH_SAMPLE_DIR);

const juncturaError = (status, code) =>
  Object.assign(new Error(`Junctura request failed (${status}, ${code})`), { name: "JuncturaError", status, code });

/** A fake of the SDK client: the app credential exchanges tokens and reads the app-owned pack configuration. */
function fakeJunctura({ selection = null, packRecord = null, exchange = null } = {}) {
  const calls = [];
  return {
    calls,
    async request(requestPath, opts = {}) {
      calls.push({ path: requestPath, method: opts.method ?? "GET", json: opts.json ?? null });
      if (requestPath === "/v1/token-exchange") {
        if (exchange === "down") throw juncturaError(503, "gateway_unavailable");
        if (exchange === "rejected") throw juncturaError(401, "not_authenticated");
        if (exchange === "malformed") return Response.json({});
        return Response.json({ access_token: `delegated-${opts.json.subjectToken}`, token_type: "Bearer", expires_in: 30 });
      }
      if (requestPath.startsWith("/v2/data/ws_pack_selections")) return Response.json({ items: selection ? [selection] : [] });
      if (requestPath.startsWith("/v2/data/ws_packs")) return Response.json({ items: packRecord ? [packRecord] : [] });
      throw juncturaError(500, "unexpected_path");
    },
  };
}

const packRecordOf = (packState, definitions, installedUnitIds) => ({
  id: `rec-${packState.manifest.id}`, collection: "ws_packs",
  data: {
    key: recordKeyFor(packState.manifest.id, packState.manifest.version),
    packId: packState.manifest.id, version: packState.manifest.version,
    status: "available", contentHash: packContentHash(packState),
    definitions, directory: { unitTypes: [], units: installedUnitIds, groups: [] },
  },
});

const selectionRecordOf = packState => ({
  id: "sel-active", collection: "ws_pack_selections",
  data: { key: "active", packId: packState.manifest.id, version: packState.manifest.version, contentHash: packContentHash(packState) },
});

/** A verified identity body as the core answers it for a delegated bearer (or the Directory for the caller). */
function identityOf({ unit, groups, tenant = TENANT, subject = SESSION_SUBJECT, appId = "portal", preferredUsername = "Nguyễn Văn A" }) {
  return {
    subject,
    appId,
    tenantId: tenant,
    roles: ["core-reader"],
    preferredUsername,
    units: [unit],
    unitPaths: [{ id: unit, path: `/${tenant}/${unit}` }],
    groups,
  };
}

/** One execution as the core stores it, with the participation scope of its workflow. */
function executionOf({ workflow, definitionId, senderId, receiverId, input, overrides, seed = {} }) {
  return {
    caseId: uuid(),
    id: seed.id ?? `${workflow.id}:12:${++serial}`,
    definitionId,
    definition: { id: definitionId, key: workflow.id, name: workflow.name, version: 1 },
    status: seed.status ?? "running",
    dueAt: iso(workflow.steps[0].deadlineDays),
    startedAt: seed.startedAt ?? iso(-1),
    updatedAt: seed.updatedAt ?? iso(-1),
    senderUnit: senderId,
    receiverUnit: receiverId,
    input,
    taskUnits: overrides,
    stepIds: workflow.steps.map(step => step.id),
    groups: { sender: [...workflow.senderGroups], receiver: [...workflow.receiverGroups] },
  };
}

// The pinned definition ids and step scope the mock core answers with, filled by the deployments.
const DEFINITIONS = {};
const GROUP_SCOPE = {};

/**
 * The delegated core of the #43 contract. `identities` maps delegated bearers
 * to verified identities; participation follows the decision #43 matrix: the
 * viewer's verified unit must be a case participant (sender, receiver or a
 * taskUnits step unit) and must carry a group of that side's workflow scope.
 * The scoped list never carries input; the exact record lives only on
 * GET /v1/workflows/executions/{id}.
 */
async function startMockCore({ identities = {}, seeds = [], faults = {} } = {}) {
  const state = {
    executions: seeds.map(seed => ({ ...seed })),
    receipts: new Map(),
    identityRequests: [],
    caseRequests: [],
    startRequests: [],
    pendingStarts: faults.pendingStarts ?? 0,
    hiddenLookups: faults.hiddenLookups ?? 0,
    rejectCaseStatus: faults.rejectCaseStatus ?? null,
  };
  const visibleTo = (identity, execution) => {
    if (identity?.tenantId !== TENANT || identity.appId !== (execution.appId ?? "portal")) return false;
    const hasGroup = side =>
      (execution.groups?.[side] ?? []).some(group => identity.groups.includes(`/${identity.units[0]}/${group}`));
    const participants = new Set([execution.senderUnit, execution.receiverUnit, ...Object.values(execution.taskUnits ?? {})]);
    if (!identity.units.some(unit => participants.has(unit))) return false;
    if (identity.units.includes(execution.senderUnit) && hasGroup("sender")) return true;
    if (identity.units.includes(execution.receiverUnit) && hasGroup("receiver")) return true;
    return Object.values(execution.taskUnits ?? {}).some(unit => identity.units.includes(unit)) && hasGroup("receiver");
  };
  const executionOfId = id => state.executions.find(item => item.id === id) ?? null;
  const origin = "https://core.example.test";
  const fetcher = async (url, request) => {
    assert.equal(url.origin, origin);
    assert.equal(request.redirect, "error");
    assert.ok(request.signal instanceof AbortSignal);
    const raw = request.body;
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? null;
    const reply = (status, payload) => Response.json(payload, { status });
    if (url.pathname === "/v1/identity") {
      state.identityRequests.push(bearer);
      const identity = bearer !== null && identities[bearer] ? identities[bearer] : null;
      return identity ? reply(200, identity) : reply(401, { error: "not_authenticated" });
    }
    // Every case call carries exactly the delegated bearer of the caller;
    // the backend's application credential never reaches this mock.
    state.caseRequests.push({ method: request.method, path: url.pathname, query: url.search, authorization: bearer });
    const identity = bearer !== null && identities[bearer] ? identities[bearer] : null;
    if (!identity) return reply(401, { error: "not_authenticated" });
    if (state.rejectCaseStatus !== null) return reply(state.rejectCaseStatus, { error: "not_assigned_to_app" });

    if (request.method === "POST" && url.pathname === "/v1/workflows/executions") {
      const parsed = raw ? JSON.parse(raw) : null;
      const key = request.headers["idempotency-key"];
      const digest = JSON.stringify(parsed);
      const seen = state.receipts.get(key);
      if (seen) return seen.digest === digest ? reply(201, seen.receipt) : reply(422, { error: "idempotency_key_reused" });
      if (state.pendingStarts > 0) {
        state.pendingStarts--;
        return reply(409, { error: "execution_pending_reconciliation" });
      }
      if (!parsed || typeof parsed.definitionId !== "string" || !parsed.definitionId ||
        typeof parsed.unit !== "string" || !parsed.unit ||
        !Number.isInteger(parsed.dueInDays) || parsed.dueInDays < 1 || parsed.dueInDays > 90 ||
        parsed.input === null || typeof parsed.input !== "object" || Array.isArray(parsed.input) ||
        parsed.taskUnits === null || typeof parsed.taskUnits !== "object" || Array.isArray(parsed.taskUnits)) {
        return reply(400, { error: "invalid_input" });
      }
      const meta = parsed.definitionId in DEFINITIONS ? DEFINITIONS[parsed.definitionId] : null;
      if (!meta) return reply(400, { error: "definition_invalid" });
      const execution = {
        caseId: uuid(),
        id: `${meta.key}:12:${state.executions.length + 1}`,
        definition: { id: parsed.definitionId, key: meta.key, name: meta.name, version: 1 },
        appId: identity.appId,
        status: "running",
        dueAt: iso(parsed.dueInDays),
        startedAt: STAMP,
        updatedAt: STAMP,
        senderUnit: identity.units[0],
        receiverUnit: parsed.unit,
        input: parsed.input,
        taskUnits: parsed.taskUnits,
        stepIds: (GROUP_SCOPE[meta.key]?.stepIds ?? []),
        groups: GROUP_SCOPE[meta.key] ?? { sender: [], receiver: [] },
      };
      state.executions.push(execution);
      const receipt = { caseId: execution.caseId, id: execution.id, definitionId: parsed.definitionId, status: execution.status, input: parsed.input, dueAt: execution.dueAt };
      state.receipts.set(key, { digest, receipt });
      state.startRequests.push({ key, digest, body: parsed });
      return reply(201, receipt);
    }

    if (request.method === "GET" && url.pathname === "/v1/workflows/executions") {
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const caseId = url.searchParams.get("caseId");
      if (caseId !== null && state.hiddenLookups > 0) {
        state.hiddenLookups--;
        return reply(200, { items: [], limit, nextCursor: null });
      }
      const status = url.searchParams.get("status");
      const cursor = Number(url.searchParams.get("cursor") ?? 0);
      const ordered = state.executions
        .filter(execution => visibleTo(identity, execution) && (caseId === null || execution.caseId === caseId))
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : a.startedAt > b.startedAt ? -1 : 0));
      const page = ordered.slice(cursor, cursor + limit);
      // The scoped list is a summary page: never the input, and the status
      // filter settles after the participation slice, so an empty filtered
      // page can still carry the cursor onward.
      const items = page
        .filter(execution => status === null || execution.status === status)
        .map(execution => ({
          caseId: execution.caseId, id: execution.id, definition: execution.definition, status: execution.status,
          dueAt: execution.dueAt, startedAt: execution.startedAt, updatedAt: execution.updatedAt,
          senderUnit: execution.senderUnit, receiverUnit: execution.receiverUnit,
        }));
      return reply(200, { items, limit, nextCursor: cursor + limit < ordered.length ? String(cursor + limit) : null });
    }

    const historyMatch = /^\/v1\/workflows\/executions\/([^/]+)\/history$/.exec(url.pathname);
    if (request.method === "GET" && historyMatch) {
      const execution = executionOfId(decodeURIComponent(historyMatch[1]));
      if (!execution || !visibleTo(identity, execution)) return reply(404, { error: "not_found" });
      return reply(200, {
        items: execution.history ?? [{
          taskId: `${execution.id}:task-1`, stepKey: execution.stepIds[0] ?? "step",
          unit: execution.receiverUnit, decision: null, reason: null, completedAt: execution.startedAt, actorSubject: "private-subject", group: "private-group",
        }],
        nextCursor: null,
      });
    }

    const recordMatch = /^\/v1\/workflows\/executions\/([^/]+)$/.exec(url.pathname);
    if (request.method === "GET" && recordMatch) {
      const execution = executionOfId(decodeURIComponent(recordMatch[1]));
      if (!execution || execution.id === state.hiddenRecordId || !visibleTo(identity, execution)) {
        return reply(404, { error: "not_found" });
      }
      return reply(200, {
        caseId: execution.caseId, id: execution.id, definitionId: execution.definition.id,
        status: execution.status, input: execution.input, dueAt: execution.dueAt,
      });
    }
    return reply(404, { error: "not_found" });
  };
  return { url: origin, state, fetcher };
}

/** The portal backend under test: the real Directory resolver over a fake identity answer. */
async function withPortal({ packState, staffUnit, staffGroups, core, junctura, clock, sameClient = true }, run) {
  const fetchIdentity = async token =>
    token !== "good" ? { status: 401 } : { status: 200, body: identityOf({ unit: staffUnit, groups: staffGroups }) };
  const app = createApp({
    verifyToken: async token => {
      if (token !== "good") throw new AuthError("nope");
      return { sub: SESSION_SUBJECT, preferred_username: "nv-truong", azp: "health-portal-web" };
    },
    junctura,
    fetchExecution: async () => ({ ok: true, status: 200 }),
    staffFor: createStaffFor({ expectedTenant: TENANT, fetchIdentity }),
    packProjection: {},
    now: () => new Date(clock.ms),
    ...(sameClient ? { sameClient: { juncturaUrl: core.url, expectedTenant: TENANT, pack: packState, fetcher: core.fetcher } } : {}),
  });
  return run(async (url, { method = "GET", headers = AUTH, body } = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), {
      url, method, headers,
    });
    let result;
    const res = {
      writeHead(status, headers) {
        result = { status, headers };
      },
      end(body) {
        result = new Response(body, result);
      },
    };
    await app(req, res);
    assert.ok(result instanceof Response);
    return result;
  });
}

const get = (request, url, headers = AUTH) => request(url, { headers });
const post = (request, url, body, headers = AUTH) => request(url, { method: "POST", headers, body });

// ---------------------------------------------------------------- pack-driven setups

/** The workflow, sender and receiver of one pack workflow, derived from the real manifest. */
function workflowSetup(packState, workflowId) {
  const workflow = packState.manifest.workflows.find(entry => entry.id === workflowId);
  assert.ok(workflow, `the pack has no workflow ${workflowId}`);
  const units = packState.units.units;
  const sender = units.find(unit => workflow.senderUnitTypes.includes(unit.unitType));
  const receiver = units.find(unit => unit.id !== sender.id && workflow.receiverUnitTypes.includes(unit.unitType));
  assert.ok(sender && receiver, "the pack fixtures must carry a sender and a receiver unit");
  return { workflow, sender, receiver };
}

/** Required open-form values only, with the primitive shape each field type demands. */
const syntheticInput = workflow => Object.fromEntries(
  workflow.open.form.fields
    .filter(field => field.required === true && field.type !== "file")
    .map(field => [field.id, field.type === "select" ? field.options[0] : `Giá trị ${field.id}`]),
);

/** The expected return-to-sender overrides, computed independently of the service. */
const expectedTaskUnits = (workflow, sender, receiver) => {
  const overrides = {};
  for (const step of workflow.steps) {
    if (step.unitTypes.includes(receiver.unitType)) continue;
    assert.ok(step.unitTypes.includes(sender.unitType), `step ${step.id} has no eligible participant in the fixture`);
    overrides[step.id] = sender.id;
  }
  return overrides;
};

const openBodyFor = setup => ({
  recordType: setup.workflow.recordType,
  receiverUnit: setup.receiver.id,
  subject: "Hồ sơ kiểm thử",
  input: syntheticInput(setup.workflow),
});

/**
 * One full deployment for a pack workflow: the fake SDK client with the
 * selection and installed pack record, the mock core with the delegated
 * sender identity, and the movable portal clock.
 */
async function deployment({ packState, workflowId, definitionId, coreOptions = {}, juncturaOptions = {}, installedUnitIds } = {}) {
  const { workflow, sender, receiver } = workflowSetup(packState, workflowId);
  DEFINITIONS[definitionId] = { key: workflowId, name: workflow.name };
  GROUP_SCOPE[workflowId] = {
    sender: [...workflow.senderGroups],
    receiver: [...workflow.receiverGroups],
    stepIds: workflow.steps.map(step => step.id),
  };
  const junctura = fakeJunctura({
    selection: selectionRecordOf(packState),
    packRecord: packRecordOf(packState, [{ workflow: workflowId, key: workflowId, definitionId, definitionVersion: 1 }], installedUnitIds ?? packState.units.units.map(unit => unit.id)),
    ...juncturaOptions,
  });
  const clock = { ms: BASE_MS };
  const core = await startMockCore({
    identities: { "delegated-good": identityOf({ unit: sender.id, groups: [`/${sender.id}/${workflow.open.role}`] }) },
    ...coreOptions,
  });
  return {
    workflow, sender, receiver, junctura, clock, core,
  };
}

const openCase = (setup, base, headers = {}) =>
  post(base, "/api/cases", openBodyFor(setup), { ...AUTH, "idempotency-key": OPEN_KEY, ...headers });

// ---------------------------------------------------------------- education transfer

test("education transfer: the officer opens the case under delegated authority, with the generated return-step override", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const response = await openCase(setup, base);
    assert.equal(response.status, 201);
    const detail = await response.json();
    assert.equal(detail.recordType, "chuyen-truong");
    assert.equal(detail.status, "running");
    assert.equal(detail.senderUnit, setup.sender.id);
    assert.equal(detail.receiverUnit, setup.receiver.id);
    assert.equal(detail.subject, "Hồ sơ kiểm thử");
    assert.equal(detail.dueAt, iso(setup.workflow.steps[0].deadlineDays));
    assert.equal(detail.overdue, false);
    assert.equal(detail.createdAt, STAMP, "the dates are the core's durable ones");
    assert.equal(detail.updatedAt, STAMP);
    assert.deepEqual(detail.input, openBodyFor(setup).input);
    assert.deepEqual(detail.openedBy, { displayName: "Nguyễn Văn A", unit: setup.sender.id });
    assert.match(detail.caseId, /^[0-9a-f-]{36}$/);
    assert.equal(detail.executionId, "chuyentruong:12:1");
  });
  // The exchange ran on the app credential; the delegated start carries the
  // persisted definition id, the collision-free input shape, the default
  // routing receiver, the generated step overrides and the pack deadline.
  assert.deepEqual(setup.junctura.calls[0], { path: "/v1/token-exchange", method: "POST", json: { subjectToken: "good" } });
  assert.deepEqual(setup.junctura.calls.slice(1), [
    { path: "/v2/data/ws_pack_selections?limit=2", method: "GET", json: null },
    { path: '/v2/data/ws_packs?limit=100&where%5BpackId%5D=eq%3A%22education%22', method: "GET", json: null },
  ]);
  assert.equal(setup.core.state.startRequests.length, 1);
  assert.equal(setup.core.state.startRequests[0].key, OPEN_KEY);
  assert.deepEqual(setup.core.state.startRequests[0].body, {
    definitionId: "chuyentruong:1:1027",
    input: {
      subject: "Hồ sơ kiểm thử",
      openedBy: { displayName: "Nguyễn Văn A", unit: setup.sender.id },
      form: openBodyFor(setup).input,
    },
    unit: setup.receiver.id,
    taskUnits: expectedTaskUnits(setup.workflow, setup.sender, setup.receiver),
    dueInDays: setup.workflow.steps[0].deadlineDays,
  });
  assert.equal(setup.core.state.startRequests[0].body.taskUnits["thong-bao-ket-qua"], "truong-tieu-hoc-a1",
    "the education return step routes back to the sending school");
  assert.equal(setup.core.state.caseRequests[0].authorization, "delegated-good");
  // The restricted case routes only ever touch the delegated execution
  // operations — never the legacy notes/files flows with the app credential.
  for (const caseRequest of setup.core.state.caseRequests) {
    assert.match(caseRequest.path, /^\/v1\/workflows\//, caseRequest.path);
  }
});

test("education transfer: both participant sides see the same execution; summaries carry the subject, never the form input", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const opened = await (await openCase(setup, base)).json();
    const list = await (await get(base, "/api/cases")).json();
    assert.equal(list.items.length, 1);
    const summary = list.items[0];
    assert.equal(summary.caseId, opened.caseId);
    assert.equal(summary.executionId, opened.executionId);
    assert.equal(summary.recordType, "chuyen-truong");
    assert.equal(summary.senderUnit, setup.sender.id);
    assert.equal(summary.receiverUnit, setup.receiver.id);
    assert.equal(summary.subject, "Hồ sơ kiểm thử");
    assert.equal(summary.createdAt, STAMP);
    assert.equal(summary.updatedAt, STAMP);
    assert.equal("input" in summary, false, "the list never carries submitted form input");
    assert.equal("openedBy" in summary, false, "the list never carries internal fields");
    assert.equal(JSON.stringify(list).includes("Giá trị ho-ten-hoc-sinh"), false);
    const detail = await (await get(base, `/api/cases/${opened.caseId}`)).json();
    assert.equal(detail.caseId, opened.caseId);
    assert.equal(detail.executionId, opened.executionId);
    assert.equal(detail.subject, "Hồ sơ kiểm thử");
    assert.deepEqual(detail.input, openBodyFor(setup).input);
    assert.deepEqual(detail.openedBy, { displayName: "Nguyễn Văn A", unit: setup.sender.id });
    const history = await (await get(base, `/api/cases/${opened.caseId}/history`)).json();
    assert.equal(history.items.length, 1);
    assert.equal(history.items[0].taskId, `${opened.executionId}:task-1`);
    assert.equal(history.items[0].completedAt, STAMP);
    assert.ok(!Object.hasOwn(history.items[0], "actorSubject"));
    assert.ok(!Object.hasOwn(history.items[0], "group"));
    assert.equal(history.nextCursor, null);
  });
  // The receiver side sees the same execution under its own delegated token.
  const receiverJunctura = fakeJunctura({
    selection: selectionRecordOf(EDUCATION),
    packRecord: packRecordOf(EDUCATION, [{ workflow: "chuyentruong", key: "chuyentruong", definitionId: "chuyentruong:1:1027", definitionVersion: 1 }], EDUCATION.units.units.map(unit => unit.id)),
  });
  const receiverCore = await startMockCore({
    identities: { "delegated-good": identityOf({ unit: setup.receiver.id, groups: [`/${setup.receiver.id}/${setup.workflow.receiverGroups[0]}`] }) },
    seeds: setup.core.state.executions,
  });
  await withPortal({ packState: EDUCATION, staffUnit: setup.receiver.id, staffGroups: [`/${setup.receiver.id}/${setup.workflow.receiverGroups[0]}`], core: receiverCore, junctura: receiverJunctura, clock: setup.clock }, async base => {
    const created = setup.core.state.executions[0];
    const detail = await (await get(base, `/api/cases/${created.caseId}`)).json();
    assert.equal(detail.caseId, created.caseId);
    assert.equal(detail.executionId, created.id);
    assert.equal(detail.status, created.status);
    const list = await (await get(base, "/api/cases")).json();
    assert.deepEqual(list.items.map(item => item.caseId), [created.caseId]);
    const history = await (await get(base, `/api/cases/${created.caseId}/history`)).json();
    assert.equal(history.items.length, 1);
  });
});

test("completed step history returns bounded form values and object references to case participants", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "capbansaohocba", definitionId: "capbansaohocba:1:1" });
  const { workflow, sender, receiver, core, junctura, clock } = setup;
  const staffGroups = [`/${sender.id}/${workflow.open.role}`];
  const objectId = "7a2d3e4f-5b6c-4d7e-8f90-1a2b3c4d5e6f";
  const completedStep = {
    taskId: "task-completed", stepKey: "cap-ban-sao", unit: receiver.id,
    decision: "dong-y-cap", reason: null, completedAt: STAMP,
  };
  const multibyte = "ấ".repeat(2000);
  const manyFields = Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`field-${index}`, index]));
  const seeded = {
    ...executionOf({
      workflow, definitionId: "capbansaohocba:1:1", senderId: sender.id, receiverId: receiver.id,
      input: { subject: "Hồ sơ kiểm thử", openedBy: { displayName: "Người mở", unit: sender.id }, form: {} },
      overrides: expectedTaskUnits(workflow, sender, receiver),
    }),
    history: [
      {
        ...completedStep, actorSubject: "private-subject", group: "private-group",
        output: {
          internal: "private-output",
          form: {
            "so-vao-so": "07/2026", "so-ban": 0, "ban-sao-hoc-ba": objectId,
            nested: { data: ["private-nested"] }, array: ["private-array"], oversized: "x".repeat(2001),
            "bang-chu": multibyte, "vuot-ngan-sach": multibyte,
          },
        },
      },
      { ...completedStep, taskId: "task-legacy", output: { form: { "ban-sao-hoc-ba": "invalid-ref" } } },
      { ...completedStep, taskId: "task-many-fields", output: { form: manyFields } },
    ],
  };
  core.state.executions.push(seeded);
  const path = `/api/cases/${seeded.caseId}/history`;
  await withPortal({ packState: EDUCATION, staffUnit: sender.id, staffGroups, core, junctura, clock }, async request => {
    assert.equal((await get(request, `/api/cases/${seeded.caseId}`)).status, 200);
    const response = await get(request, path);
    assert.equal(response.status, 200);
    const { items, nextCursor } = await response.json();
    assert.equal(items.length, 3);
    assert.deepEqual(items[0], {
      ...completedStep,
      form: { "so-vao-so": "07/2026", "so-ban": 0, "bang-chu": multibyte },
      files: [{ fieldId: "ban-sao-hoc-ba", objectId }],
    });
    assert.deepEqual(items[1], { ...completedStep, taskId: "task-legacy" });
    assert.deepEqual(items[2].form, Object.fromEntries(Object.entries(manyFields).slice(0, 32)));
    assert.equal(nextCursor, null);
  });
  const unrelated = await startMockCore({ identities: { "delegated-good": identityOf({ unit: sender.id, groups: [] }) }, seeds: [seeded] });
  await withPortal({ packState: EDUCATION, staffUnit: sender.id, staffGroups, core: unrelated, junctura, clock }, async request => {
    const response = await get(request, path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not_found" });
  });
});

test("education transfer: same-unit nonparticipants, another app, tenant and subject see nothing", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  const seeded = executionOf({
    workflow: setup.workflow, definitionId: "chuyentruong:1:1027",
    senderId: setup.sender.id, receiverId: setup.receiver.id,
    input: { subject: "Hồ sơ kiểm thử", openedBy: { displayName: "Nguyễn Văn A", unit: setup.sender.id }, form: openBodyFor(setup).input },
    overrides: expectedTaskUnits(setup.workflow, setup.sender, setup.receiver),
  });
  // Same unit as the sender but no participating group: the core's scoped
  // answer is an empty list and a hidden detail, and the workspace passes it
  // through without ever widening the scope.
  for (const identity of [
    identityOf({ unit: setup.sender.id, groups: [] }),
    identityOf({ unit: setup.sender.id, groups: staffGroups, appId: "other-app" }),
  ]) {
    const core = await startMockCore({ identities: { "delegated-good": identity }, seeds: [seeded] });
    await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core, junctura: setup.junctura, clock: setup.clock }, async base => {
      const list = await get(base, "/api/cases");
      assert.equal(list.status, 200);
      assert.deepEqual(await list.json(), { items: [], nextCursor: null });
      assert.equal((await get(base, `/api/cases/${seeded.caseId}`)).status, 404);
      assert.equal((await get(base, `/api/cases/${seeded.caseId}/history`)).status, 404);
      if (identity.groups.length === 0) {
        assert.deepEqual((await (await get(base, "/api/cases/options")).json()).workflows, []);
        assert.equal((await openCase(setup, base)).status, 403, "the original Directory snapshot cannot restore a revoked delegated group");
      }
    });
  }
  // A delegated identity of another tenant is refused before any case call.
  const foreign = await startMockCore({
    identities: { "delegated-good": identityOf({ unit: setup.sender.id, groups: staffGroups, tenant: "tenant-khac" }) },
  });
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: foreign, junctura: setup.junctura, clock: setup.clock }, async base => {
    assert.equal((await get(base, "/api/cases")).status, 403);
    assert.equal((await openCase(setup, base)).status, 403);
    assert.deepEqual(foreign.state.caseRequests, [], "no case call may carry a foreign-tenant authority");
  });
  // The delegated identity must be the exact verified session subject.
  const otherSubject = await startMockCore({
    identities: { "delegated-good": identityOf({ unit: setup.sender.id, groups: staffGroups, subject: "someone-else" }) },
  });
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: otherSubject, junctura: setup.junctura, clock: setup.clock }, async base => {
    assert.equal((await get(base, "/api/cases")).status, 403);
    assert.deepEqual(otherSubject.state.caseRequests, []);
  });
});

test("education transfer: the same key and body return the same durable CaseDetail, and a pending reconciliation is retried", async () => {
  const setup = await deployment({
    packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027",
    coreOptions: { faults: { pendingStarts: 1, hiddenLookups: 1 } },
  });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    assert.equal((await openCase(setup, base)).status, 503, "the pending reconciliation is an unknown outcome");
    assert.equal((await openCase(setup, base)).status, 503, "an accepted start with an empty lookup remains retryable");
    assert.equal(setup.core.state.executions.length, 1);
    setup.clock.ms += 3_600_000; // the retry happens later: the dates must not move
    const retried = await openCase(setup, base);
    assert.equal(retried.status, 201);
    const first = await retried.json();
    assert.equal(first.createdAt, STAMP, "the durable core startedAt, not the portal clock");
    assert.equal(first.updatedAt, STAMP);
    setup.clock.ms += 3_600_000;
    Object.assign(setup.core.state.executions[0], { status: "completed", updatedAt: iso(1) });
    const replayed = await openCase(setup, base);
    assert.equal(replayed.status, 201);
    assert.deepEqual(await replayed.json(), first, "the replay returns the same stored CaseDetail");
    const current = await (await get(base, `/api/cases/${first.caseId}`)).json();
    assert.equal(current.status, "completed");
    assert.equal(current.updatedAt, iso(1));
    assert.equal(setup.core.state.executions.length, 1, "exactly one execution exists");
    assert.equal(setup.core.state.startRequests.length, 1, "the pending reconciliation was retried under the same key");
    assert.equal(setup.core.state.startRequests[0].key, OPEN_KEY);
    // A reused key with a different body is refused with the Workspace code.
    const conflict = await post(base, "/api/cases", { ...openBodyFor(setup), subject: "Khác" }, { ...AUTH, "idempotency-key": OPEN_KEY });
    assert.equal(conflict.status, 422);
    assert.equal((await conflict.json()).error, "idempotency_key_reused");
    assert.equal(setup.core.state.executions.length, 1);
  });
});

test("education transfer: the authorized options resolve the installed pack server-side", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const options = await (await get(base, "/api/cases/options")).json();
    assert.deepEqual(options.senderUnit, { id: "truong-tieu-hoc-a1", name: "Tiểu học A1" });
    assert.equal(options.workflows.length, 1);
    const transfer = options.workflows.find(workflow => workflow.id === "chuyentruong");
    assert.equal(transfer.recordType, "chuyen-truong");
    assert.equal(transfer.recordTypeName, "Hồ sơ chuyển trường");
    assert.equal(transfer.openRole, "hoc-vu");
    assert.deepEqual(transfer.openForm.fields.map(field => field.id), ["ho-ten-hoc-sinh", "lop-hien-tai", "truong-chuyen-den"]);
    assert.deepEqual(transfer.receiverUnits.map(unit => unit.id).sort(), ["phong-giao-duc-huyen-a"]);
    assert.equal(transfer.receiverUnits.every(unit => unit.id !== "truong-tieu-hoc-a1"), true,
      "the sender's own unit is never offered as a receiver");
    assert.equal(transfer.dueInDays, 2);
    assert.equal(JSON.stringify(options).includes("definitionId"), false, "the definition id is resolved at open time");
  });
  // The installed directory units decide the receivers: a unit the install
  // did not provision is not offered even though the pack fixture lists it.
  const partial = await deployment({
    packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027",
    installedUnitIds: ["truong-tieu-hoc-a1", "truong-thcs-a2"],
  });
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: partial.core, junctura: partial.junctura, clock: partial.clock }, async base => {
    const options = await (await get(base, "/api/cases/options")).json();
    const transfer = options.workflows.find(workflow => workflow.id === "chuyentruong");
    assert.deepEqual(transfer.receiverUnits, []);
    assert.equal((await openCase(partial, base)).status, 400, "the routable receiver was not installed");
    assert.deepEqual(partial.core.state.caseRequests, []);
  });
  // An installed pack whose directory lacks the sender offers nothing.
  const withoutSender = await deployment({
    packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027",
    installedUnitIds: ["phong-giao-duc-huyen-a"],
  });
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: withoutSender.core, junctura: withoutSender.junctura, clock: withoutSender.clock }, async base => {
    const options = await (await get(base, "/api/cases/options")).json();
    assert.deepEqual(options.workflows, []);
    assert.equal((await openCase(withoutSender, base)).status, 403, "the sender was not installed");
    assert.deepEqual(withoutSender.core.state.caseRequests, []);
  });
});

// ---------------------------------------------------------------- health referral

test("health referral (sample pack): the doctor opens the referral and the hospital reads the same execution", async () => {
  const setup = await deployment({ packState: HEALTH_SAMPLE, workflowId: "chuyentuyen", definitionId: "chuyentuyen-sample:1:1" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: HEALTH_SAMPLE, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const response = await openCase(setup, base);
    assert.equal(response.status, 201);
    const detail = await response.json();
    assert.equal(detail.recordType, "chuyen-tuyen");
    assert.equal(detail.dueAt, iso(setup.workflow.steps[0].deadlineDays));
    assert.deepEqual(detail.openedBy, { displayName: "Nguyễn Văn A", unit: setup.sender.id });
    assert.equal(setup.core.state.startRequests[0].body.taskUnits["phan-hoi-ket-qua"], "phong-kham-xa-b",
      "the sample referral's return step routes back to the sending clinic");
    assert.deepEqual(setup.core.state.startRequests[0].body.taskUnits, expectedTaskUnits(setup.workflow, setup.sender, setup.receiver));
    const hospitalCore = await startMockCore({
      identities: { "delegated-good": identityOf({ unit: setup.receiver.id, groups: [`/${setup.receiver.id}/${setup.workflow.receiverGroups[0]}`] }) },
      seeds: setup.core.state.executions,
    });
    await withPortal({ packState: HEALTH_SAMPLE, staffUnit: setup.receiver.id, staffGroups: [`/${setup.receiver.id}/${setup.workflow.receiverGroups[0]}`], core: hospitalCore, junctura: setup.junctura, clock: setup.clock }, async base => {
      const seen = await (await get(base, `/api/cases/${detail.caseId}`)).json();
      assert.equal(seen.caseId, detail.caseId);
      assert.equal(seen.executionId, detail.executionId);
      assert.equal(seen.status, detail.status);
      const list = await (await get(base, "/api/cases")).json();
      assert.deepEqual(list.items.map(item => item.caseId), [detail.caseId]);
    });
  });
});

// ---------------------------------------------------------------- validation

test("case input validation fails closed before any exchange or core call", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const withKey = { ...AUTH, "idempotency-key": OPEN_KEY };
    const body = openBodyFor(setup);
    const cases = [
      ["missing key", body, AUTH],
      ["non-uuid key", body, { ...AUTH, "idempotency-key": "not-a-uuid" }],
      ["unknown body key", { ...body, khong: "x" }, withKey],
      ["unknown record type", { ...body, recordType: "khong-co" }, withKey],
      ["receiver is the sender's own unit", { ...body, receiverUnit: setup.sender.id }, withKey],
      ["receiver not an installed unit", { ...body, receiverUnit: "phong-khong-ton-tai" }, withKey],
      ["missing required field", { ...body, input: { "ho-ten-hoc-sinh": "Trần Thị B" } }, withKey],
      ["unknown form key", { ...body, input: { ...body.input, "khong-co": "x" } }, withKey],
      ["oversized subject", { ...body, subject: "x".repeat(256) }, withKey],
    ];
    for (const [label, caseBody, headers] of cases) {
      const response = await post(base, "/api/cases", caseBody, headers);
      assert.equal(response.status, 400, label);
      assert.equal((await response.json()).error, "invalid_input", label);
    }
    assert.deepEqual(setup.core.state.caseRequests, [], "no delegated case call may happen for invalid input");
    assert.equal(setup.junctura.calls.filter(call => call.path === "/v1/token-exchange").length, 0, "no exchange may happen for invalid input");
    assert.equal((await openCase(setup, base)).status, 201, "sanity: the officer herself passes validation");
    // The create's own upstream case calls: the start and the durable record lookup.
    assert.equal(setup.core.state.caseRequests.length, 2);
  });
  // A wrong sender unit type is forbidden on its own deployment.
  const wrongSender = await deployment({ packState: HEALTH_SAMPLE, workflowId: "chuyentuyen", definitionId: "chuyentuyen-sample:1:1" });
  await withPortal({ packState: HEALTH_SAMPLE, staffUnit: wrongSender.receiver.id, staffGroups: [`/${wrongSender.receiver.id}/${wrongSender.workflow.receiverGroups[0]}`], core: wrongSender.core, junctura: wrongSender.junctura, clock: wrongSender.clock }, async base => {
    const response = await openCase(wrongSender, base);
    assert.equal(response.status, 403, "a unit type that cannot send this record type is forbidden");
    assert.deepEqual(wrongSender.core.state.caseRequests, []);
  });
});

// A minimal synthetic pack whose open form carries every primitive field type,
// so the select/number/date value validation is exercised directly.
const TYPED_PACK = {
  manifest: {
    formatVersion: 1,
    id: "kieu", version: "1.0.0", name: "Gói kiểu", language: "vi",
    unitsFile: "units.json",
    groups: [{ id: "nhom", name: "Nhóm" }],
    unitTypes: [{ id: "loai-a", name: "Loại A" }, { id: "loai-b", name: "Loại B" }],
    recordTypes: [{ id: "ho-so-kieu", name: "Hồ sơ kiểu" }],
    workflows: [{
      id: "kieuhoso", name: "Hồ sơ kiểu", recordType: "ho-so-kieu",
      senderUnitTypes: ["loai-a"], receiverUnitTypes: ["loai-b"],
      senderGroups: ["nhom"], receiverGroups: ["nhom"],
      open: {
        role: "nhom",
        form: {
          fields: [
            { id: "ngay", label: "Ngày", type: "date", required: true },
            { id: "so", label: "Số", type: "number", required: true },
            { id: "chon", label: "Chọn", type: "select", required: true, options: ["A", "B"] },
          ],
        },
      },
      steps: [{ id: "buoc", name: "Bước", role: "nhom", unitTypes: ["loai-b"], deadlineDays: 3, decisions: [] }],
    }],
  },
  units: { formatVersion: 1, units: [{ id: "donvi-a", unitType: "loai-a", name: "Đơn vị A" }, { id: "donvi-b", unitType: "loai-b", name: "Đơn vị B" }] },
  workflows: [{ id: "kieuhoso", bpmn: "x", xml: "" }],
};

test("form field types: select options, date and number shapes are validated against the pack form", async () => {
  const setup = await deployment({ packState: TYPED_PACK, workflowId: "kieuhoso", definitionId: "kieuhoso:1:1" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: TYPED_PACK, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const withKey = { ...AUTH, "idempotency-key": OPEN_KEY };
    const body = { recordType: "ho-so-kieu", receiverUnit: "donvi-b", subject: "Hồ sơ kiểm thử", input: { ngay: "2026-11-28", so: "3", chon: "A" } };
    assert.equal((await post(base, "/api/cases", body, withKey)).status, 201, "sanity: well-shaped values pass");
    for (const [label, input] of [
      ["a select value outside its options", { ...body.input, chon: "C" }],
      ["a malformed date value", { ...body.input, ngay: "28-11-2026" }],
      ["an impossible calendar date", { ...body.input, ngay: "2026-02-29" }],
      ["a malformed number value", { ...body.input, so: "ba" }],
      ["an empty required value", { ...body.input, chon: "" }],
    ]) {
      const response = await post(base, "/api/cases", { ...body, input }, withKey);
      assert.equal(response.status, 400, label);
    }
    assert.equal(setup.core.state.startRequests.length, 1, "only the well-shaped opening reached the core");
  });
});

test("list filters and pagination preserve empty filtered pages with continuation", async () => {
  const workflow = workflowSetup(EDUCATION, "chuyentruong").workflow;
  const seeds = [1, 2, 3].map(n => executionOf({
    workflow, definitionId: "chuyentruong:1:1027",
    senderId: "truong-tieu-hoc-a1", receiverId: "phong-giao-duc-huyen-a",
    input: { subject: `Seed ${n}`, openedBy: { displayName: "Nguyễn Văn A", unit: "truong-tieu-hoc-a1" }, form: {} },
    overrides: {},
    seed: { id: `chuyentruong:12:${n}`, status: n === 3 ? "completed" : "running", startedAt: iso(-n), updatedAt: iso(-n) },
  }));
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027", coreOptions: { seeds } });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    const first = await (await get(base, "/api/cases?limit=2")).json();
    assert.equal(first.items.length, 2);
    assert.equal(first.nextCursor, "2");
    const second = await (await get(base, "/api/cases?limit=2&cursor=2")).json();
    assert.equal(second.items.length, 1);
    assert.equal(second.nextCursor, null);
    // The completed case sits behind the participation page that only holds
    // running ones: the filtered page is empty but still carries the cursor.
    const emptyFiltered = await (await get(base, "/api/cases?limit=2&status=completed")).json();
    assert.deepEqual(emptyFiltered.items, []);
    assert.equal(emptyFiltered.nextCursor, "2");
    const filteredSecond = await (await get(base, "/api/cases?limit=2&status=completed&cursor=2")).json();
    assert.equal(filteredSecond.items.length, 1);
    assert.equal(filteredSecond.nextCursor, null);
    // A record type the seeded executions do not use is an empty page.
    const otherType = await (await get(base, "/api/cases?recordType=cap-ban-sao-hoc-ba")).json();
    assert.deepEqual(otherType, { items: [], nextCursor: null });
    setup.core.state.hiddenRecordId = seeds[0].id;
    const hidden = await get(base, "/api/cases?limit=1");
    assert.equal(hidden.status, 200);
    assert.deepEqual(await hidden.json(), { items: [], nextCursor: "1" });
    for (const query of ["limit=0", "limit=101", "cursor=khong!hop?le", "status=mo-to", "recordType=khong-co", "khong-co=1"]) {
      assert.equal((await get(base, `/api/cases?${query}`)).status, 400, query);
    }
  });
});

test("exchange, identity and scope failures keep their authorization verdicts", async () => {
  const staffUnit = "truong-tieu-hoc-a1";
  const staffGroups = ["/truong-tieu-hoc-a1/hoc-vu"];
  // The exchange is refused: 401 stays 401, an unavailable gateway or a
  // malformed success stays 503.
  for (const [exchange, expected] of [["rejected", 401], ["down", 503], ["malformed", 503]]) {
    const variant = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027", juncturaOptions: { exchange } });
    await withPortal({ packState: EDUCATION, staffUnit, staffGroups, core: variant.core, junctura: variant.junctura, clock: variant.clock }, async base => {
      assert.equal((await get(base, "/api/cases")).status, expected, exchange);
      assert.equal((await openCase(variant, base)).status, expected, exchange);
    });
  }
  // The delegated bearer is unknown to the core: 401, not a 503.
  {
    const variant = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027", coreOptions: { identities: {} } });
    await withPortal({ packState: EDUCATION, staffUnit, staffGroups, core: variant.core, junctura: variant.junctura, clock: variant.clock }, async base => {
      assert.equal((await get(base, "/api/cases")).status, 401);
    });
  }
  // The delegated identity is verified but its single unit is not the staff unit: 403 before any case call.
  {
    const variant = await deployment({
      packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027",
      coreOptions: { identities: { "delegated-good": identityOf({ unit: "phong-khac", groups: ["/phong-khac/hoc-vu"] }) } },
    });
    await withPortal({ packState: EDUCATION, staffUnit, staffGroups, core: variant.core, junctura: variant.junctura, clock: variant.clock }, async base => {
      assert.equal((await get(base, "/api/cases")).status, 403);
      assert.equal((await openCase(variant, base)).status, 403);
      assert.deepEqual(variant.core.state.caseRequests, []);
    });
  }
  // A revoked assignment stays an authorization result (403), not a 503.
  {
    const variant = await deployment({
      packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027",
      coreOptions: { faults: { rejectCaseStatus: 403 } },
    });
    await withPortal({ packState: EDUCATION, staffUnit, staffGroups, core: variant.core, junctura: variant.junctura, clock: variant.clock }, async base => {
      assert.equal((await get(base, "/api/cases")).status, 403);
    });
  }
  // An unreachable core is 503.
  {
    const junctura = fakeJunctura({
      selection: selectionRecordOf(EDUCATION),
      packRecord: packRecordOf(EDUCATION, [{ workflow: "chuyentruong", key: "chuyentruong", definitionId: "chuyentruong:1:1027", definitionVersion: 1 }], EDUCATION.units.units.map(unit => unit.id)),
    });
    const core = { url: "https://core.example.test", fetcher: async () => { throw new Error("unavailable"); } };
    await withPortal({ packState: EDUCATION, staffUnit, staffGroups, core, junctura, clock: { ms: BASE_MS } }, async base => {
      assert.equal((await get(base, "/api/cases")).status, 503);
    });
  }
});

test("the active selection, mounted hash and persisted definition ids are confirmed with the app credential", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  const staffGroups = [`/${setup.sender.id}/${setup.workflow.open.role}`];
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: setup.core, junctura: setup.junctura, clock: setup.clock }, async base => {
    // The valid path resolves the exact persisted definition id of the record.
    assert.equal((await openCase(setup, base)).status, 201);
    assert.deepEqual(setup.junctura.calls.filter(call => call.path.startsWith("/v2/data")), [
      { path: "/v2/data/ws_pack_selections?limit=2", method: "GET", json: null },
      { path: '/v2/data/ws_packs?limit=100&where%5BpackId%5D=eq%3A%22education%22', method: "GET", json: null },
    ]);
    // No active selection: the slice fails closed instead of guessing a definition.
    const empty = fakeJunctura({});
    const emptyCore = await startMockCore({ identities: { "delegated-good": identityOf({ unit: setup.sender.id, groups: staffGroups }) } });
    await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: emptyCore, junctura: empty, clock: setup.clock }, async base => {
      assert.equal((await openCase(setup, base)).status, 503);
    });
    // A selection naming a different mounted content hash is a deployment fault.
    const misaligned = fakeJunctura({
      selection: { id: "sel-active", collection: "ws_pack_selections", data: { key: "active", packId: "education", version: EDUCATION.manifest.version, contentHash: "f".repeat(64) } },
      packRecord: packRecordOf(EDUCATION, [{ workflow: "chuyentruong", key: "chuyentruong", definitionId: "chuyentruong:1:1027", definitionVersion: 1 }], EDUCATION.units.units.map(unit => unit.id)),
    });
    const misalignedCore = await startMockCore({ identities: { "delegated-good": identityOf({ unit: setup.sender.id, groups: staffGroups }) } });
    await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups, core: misalignedCore, junctura: misaligned, clock: setup.clock }, async base => {
      assert.equal((await openCase(setup, base)).status, 503);
    });
  });
});

test("without same-client wiring the case routes stay 404 and the public-client demo is unchanged", async () => {
  const setup = await deployment({ packState: EDUCATION, workflowId: "chuyentruong", definitionId: "chuyentruong:1:1027" });
  await withPortal({ packState: EDUCATION, staffUnit: setup.sender.id, staffGroups: [`/${setup.sender.id}/${setup.workflow.open.role}`], core: setup.core, junctura: setup.junctura, clock: setup.clock, sameClient: false }, async base => {
    assert.equal((await get(base, "/api/cases")).status, 404);
    assert.equal((await get(base, "/api/cases/options")).status, 404);
    assert.equal((await openCase(setup, base)).status, 404);
    assert.equal((await get(base, `/api/cases/${uuid()}`)).status, 404);
    assert.equal(setup.junctura.calls.length, 0, "the legacy demo makes no exchange or pack-configuration read here");
    assert.deepEqual(setup.core.state.caseRequests, []);
  });
});
