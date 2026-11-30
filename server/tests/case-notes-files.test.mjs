// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Workspace #17: case notes live in ws_case_notes, attachments are scan-gated
// objects linked by recordRef to a ws_case_files metadata record, and both stay
// authorized through the delegated participant scope of the exact case. The
// app-owned records and objects use the enrolled backend credential so the
// sender and receiver units of one case read the same timeline.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { packContentHash } from "../pack-lifecycle.mjs";
import { readPack } from "../packs.mjs";
import { createStaffFor } from "../staff.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const EDUCATION_DIR = path.join(ROOT, "examples", "packs", "education");
const TENANT = "junctura";
const SESSION_SUBJECT = "login-42";
const STAMP = "2026-11-27T09:00:00.000Z";
const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const EXECUTION_ID = "chuyentruong:12:1";
const NOTE_KEY = "1a2b3c4d-1111-4222-8333-444455556677";
const FILE_KEY = "2a3b4c5d-1111-4222-8333-444455556677";
const NOTE_ID = "3a4b5c6d-1111-4222-8333-444455556677";
const FILE_ID = "4a5b6c7d-1111-4222-8333-444455556677";
const OBJECT_ID = "5a6b7c8d-1111-4222-8333-444455556677";
let serial = 0;
const uuid = () => `a0b1c2d3-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
const jerror = (status, code) => Object.assign(new Error(`${status} ${code}`), { name: "JuncturaError", status, code });

const loadPack = async () => {
  const result = await readPack(EDUCATION_DIR);
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  return result.pack;
};
const PACK = await loadPack();
const WORKFLOW = PACK.manifest.workflows.find(workflow => workflow.id === "chuyentruong");
const SENDER = PACK.units.units.find(unit => workflowCapable(WORKFLOW.senderUnitTypes, unit));
const RECEIVER = PACK.units.units.find(unit => unit.id !== SENDER.id && workflowCapable(WORKFLOW.receiverUnitTypes, unit));
function workflowCapable(types, unit) { return types.includes(unit.unitType); }
const DEFINITION_ID = "chuyentruong:1:1027";
const GROUPS = { sender: [...WORKFLOW.senderGroups], receiver: [...WORKFLOW.receiverGroups] };

function identityOf({ unit, groups, tenant = TENANT, subject = SESSION_SUBJECT, appId = "portal" }) {
  return {
    subject,
    appId,
    tenantId: tenant,
    roles: ["core-reader", "core-writer"],
    preferredUsername: "Nguyễn Văn A",
    units: [unit],
    unitPaths: [{ id: unit, path: `/${tenant}/${unit}` }],
    groups,
  };
}

const execution = {
  caseId: CASE_ID,
  id: EXECUTION_ID,
  definitionId: DEFINITION_ID,
  definition: { id: DEFINITION_ID, key: "chuyentruong", name: "Chuyển trường", version: 1 },
  appId: "portal",
  status: "running",
  dueAt: "2026-11-29T09:00:00.000Z",
  startedAt: STAMP,
  updatedAt: STAMP,
  senderUnit: SENDER.id,
  receiverUnit: RECEIVER.id,
  input: { subject: "Hồ sơ kiểm thử", openedBy: { displayName: "Nguyễn Văn A", unit: SENDER.id }, form: {} },
  taskUnits: {},
  stepIds: WORKFLOW.steps.map(step => step.id),
  groups: GROUPS,
};

const visibleTo = (identity, item) => {
  if (identity?.tenantId !== TENANT || identity.appId !== "portal") return false;
  const hasGroup = side => item.groups[side].some(group => identity.groups.includes(`/${identity.units[0]}/${group}`));
  if (identity.units[0] === item.senderUnit && hasGroup("sender")) return true;
  return identity.units[0] === item.receiverUnit && hasGroup("receiver");
};

const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", ...headers },
});

const idempotent = (store, key, body, create) => {
  if (!key) return create();
  const seen = store.get(key);
  if (seen) return seen.body === body ? seen.response : { replayConflict: true };
  const response = create();
  store.set(key, { body, response });
  return response;
};

/**
 * The delegated DX-OS fixture: participant-scoped executions. The app-owned
 * notes/files/objects are served by the app-credential fake below; any v2 call
 * on this delegated transport is recorded and refused.
 */
function mockCore({ identities, faults = {} } = {}) {
  const state = {
    notes: new Map(),
    files: new Map(),
    objects: new Map(),
    etags: new Map(),
    identities,
    noteKeys: new Map(),
    fileKeys: new Map(),
    objectUploads: [],
    objectKeys: [],
    dataListCalls: [],
    patchCalls: [],
    delegatedDataCalls: [],
    faults: {
      object: [...(faults.object ?? [])],
      patch: [...(faults.patch ?? [])],
      staging: faults.staging ?? 0,
      metadata: [...(faults.metadata ?? [])],
    },
  };

  const fetcher = async (url, request) => {
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? null;
    const identity = bearer && state.identities[bearer] ? state.identities[bearer] : null;
    if (url.pathname === "/v1/identity") {
      return identity ? reply(200, identity) : reply(401, { error: "not_authenticated" });
    }
    if (!identity) return reply(401, { error: "not_authenticated" });
    if (request.method === "GET" && url.pathname === "/v1/workflows/executions") {
      const caseId = url.searchParams.get("caseId");
      if (caseId !== CASE_ID || !visibleTo(identity, execution)) return reply(200, { items: [], limit: 1, nextCursor: null });
      return reply(200, {
        items: [{
          caseId: execution.caseId, id: execution.id, definition: execution.definition,
          status: execution.status, dueAt: execution.dueAt, startedAt: execution.startedAt,
          updatedAt: execution.updatedAt, senderUnit: execution.senderUnit, receiverUnit: execution.receiverUnit,
        }],
        limit: 1,
        nextCursor: null,
      });
    }
    if (request.method === "GET" && url.pathname === `/v1/workflows/executions/${EXECUTION_ID}`) {
      if (!visibleTo(identity, execution)) return reply(404, { error: "not_found" });
      return reply(200, { ...execution, input: execution.input });
    }
    if (url.pathname.startsWith("/v2/")) {
      state.delegatedDataCalls.push(url.pathname);
      return reply(500, { error: "delegated_data_forbidden" });
    }
    return reply(404, { error: "not_found" });
  };
  return { url: "https://core.example.test", state, fetcher };
}

const packSelection = {
  id: "sel-active",
  collection: "ws_pack_selections",
  data: { key: "active", packId: PACK.manifest.id, version: PACK.manifest.version, contentHash: packContentHash(PACK) },
};
const packRecord = {
  id: "rec-pack",
  collection: "ws_packs",
  data: {
    key: `${PACK.manifest.id}:${PACK.manifest.version}`,
    packId: PACK.manifest.id, version: PACK.manifest.version,
    status: "available", contentHash: packContentHash(PACK),
    definitions: [{ workflow: "chuyentruong", key: "chuyentruong", definitionId: DEFINITION_ID, definitionVersion: 1 }],
    directory: { unitTypes: [], units: PACK.units.units.map(unit => unit.id), groups: [] },
  },
};

/** The enrolled-backend SDK fake: exchange, pack configuration, app-owned case timeline and objects. */
function appJunctura(calls, core) {
  const { state } = core;
  const versionOf = id => state.etags.get(id) ?? 1;
  const etagOf = id => `"v${versionOf(id)}"`;
  const recordOf = (id, collection, data, createdAt = STAMP) => ({
    id,
    collection,
    data,
    created_at: createdAt,
    version: versionOf(id),
  });
  return {
    calls,
    async request(requestPath, opts = {}) {
      const method = opts.method ?? "GET";
      calls.push({ path: requestPath, method });
      const url = new URL(requestPath, "https://core.example.test");
      if (requestPath === "/v1/token-exchange") {
        return Response.json({ access_token: `delegated-${opts.json.subjectToken}`, token_type: "Bearer", expires_in: 30 });
      }
      if (requestPath.startsWith("/v2/data/ws_pack_selections")) return Response.json({ items: [packSelection] });
      if (requestPath.startsWith("/v2/data/ws_packs")) return Response.json({ items: [packRecord] });
      if (requestPath.startsWith("/v2/data-schemas/")) return Response.json({ collection: requestPath.split("/").at(-1), fields: {} });
      if (url.pathname === "/v2/data/ws_case_notes" && method === "POST") {
        if (state.faults.metadata.length) {
          const fault = state.faults.metadata.shift();
          throw jerror(fault, fault === 503 ? "data_unavailable" : "invalid_request");
        }
        const raw = JSON.stringify(opts.json);
        const { data } = opts.json;
        const outcome = idempotent(state.noteKeys, opts.idempotencyKey, raw, () => {
          const id = state.notes.size === 0 && data.text === "Đã tiếp nhận hồ sơ." ? NOTE_ID : uuid();
          const record = recordOf(id, "ws_case_notes", { ...data });
          state.notes.set(id, record);
          return record;
        });
        if (outcome?.replayConflict) throw jerror(422, "idempotency_key_reused");
        return reply(201, outcome);
      }
      if (url.pathname === "/v2/data/ws_case_notes" && method === "GET") {
        state.dataListCalls.push("ws_case_notes");
        const caseId = JSON.parse((url.searchParams.get("where[caseId]") ?? "").replace(/^eq:/, "") || "null");
        const items = [...state.notes.values()]
          .filter(record => record.data.caseId === caseId)
          .sort((a, b) => (a.id < b.id ? 1 : -1))
          .slice(0, Number(url.searchParams.get("limit") ?? 50));
        return reply(200, { items, nextCursor: null });
      }
      if (url.pathname === "/v2/data/ws_case_files" && method === "POST") {
        if (state.faults.metadata.length) {
          const fault = state.faults.metadata.shift();
          throw jerror(fault, fault === 503 ? "data_unavailable" : "invalid_request");
        }
        const raw = JSON.stringify(opts.json);
        const { data } = opts.json;
        const outcome = idempotent(state.fileKeys, opts.idempotencyKey, raw, () => {
          const record = recordOf(FILE_ID, "ws_case_files", { ...data });
          state.files.set(FILE_ID, record);
          state.etags.set(FILE_ID, 1);
          return record;
        });
        if (outcome?.replayConflict) throw jerror(422, "idempotency_key_reused");
        return reply(201, outcome, { etag: etagOf(FILE_ID) });
      }
      if (url.pathname === "/v2/data/ws_case_files" && method === "GET") {
        state.dataListCalls.push("ws_case_files");
        const caseId = JSON.parse((url.searchParams.get("where[caseId]") ?? "").replace(/^eq:/, "") || "null");
        const fileState = JSON.parse((url.searchParams.get("where[state]") ?? "").replace(/^eq:/, "") || "null");
        const items = [...state.files.values()]
          .filter(record => record.data.caseId === caseId && record.data.state === fileState)
          .sort((a, b) => (a.id < b.id ? 1 : -1))
          .slice(0, Number(url.searchParams.get("limit") ?? 50));
        return reply(200, { items, nextCursor: null });
      }
      const fileMatch = /^\/v2\/data\/ws_case_files\/([0-9a-f-]+)$/.exec(url.pathname);
      if (fileMatch) {
        const id = fileMatch[1];
        const record = state.files.get(id);
        if (!record) throw jerror(404, "not_found");
        if (method === "GET") return reply(200, record, { etag: etagOf(id) });
        if (method === "PATCH") {
          state.patchCalls.push(id);
          if (state.faults.patch.length) {
            const fault = state.faults.patch.shift();
            throw jerror(fault, fault === 503 ? "data_unavailable" : "invalid_request");
          }
          if (opts.ifMatch !== etagOf(id)) throw jerror(412, "etag_mismatch");
          const updated = recordOf(id, "ws_case_files", { ...opts.json.data });
          state.files.set(id, updated);
          state.etags.set(id, versionOf(id) + 1);
          return reply(200, updated, { etag: etagOf(id) });
        }
      }
      const objectMatch = /^\/v2\/objects\/([0-9a-f-]+)$/.exec(url.pathname);
      if (objectMatch) {
        const id = objectMatch[1];
        if (method === "PUT") {
          const form = opts.body;
          assert.ok(form instanceof FormData);
          const file = form.get("file");
          const ref = form.get("recordRef");
          assert.ok(file instanceof File);
          assert.ok(ref instanceof File);
          const bytes = Buffer.from(await file.arrayBuffer());
          const recordRef = JSON.parse(await ref.text());
          state.objectUploads.push({ id, bytes, recordRef, key: opts.idempotencyKey });
          state.objectKeys.push(opts.idempotencyKey);
          if (state.faults.staging > 0) {
            state.faults.staging--;
            throw jerror(409, "staging_conflict");
          }
          if (state.faults.object.length) {
            const fault = state.faults.object.shift();
            throw jerror(fault.status, fault.code);
          }
          assert.equal(recordRef.collection, "ws_case_files");
          assert.ok(state.files.has(recordRef.id), "the recordRef names the pending metadata record");
          state.objects.set(id, bytes);
          return reply(201, { id, size: bytes.length });
        }
        if (method === "GET") {
          const bytes = state.objects.get(id);
          if (!bytes) throw jerror(404, "not_found");
          return new Response(bytes, { status: 200, headers: { "content-type": "application/octet-stream" } });
        }
      }
      throw jerror(500, "unexpected_path");
    },
  };
}

/** The portal under test, with a caller identity and the same-client case service. */
function portal({ core, junctura, staffUnit, staffGroups, clock = { ms: Date.parse(STAMP) } }) {
  const fetchIdentity = async token => token !== "good"
    ? { status: 401 }
    : { status: 200, body: identityOf({ unit: staffUnit, groups: staffGroups }) };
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
    sameClient: { juncturaUrl: core.url, expectedTenant: TENANT, pack: PACK, fetcher: core.fetcher },
  });
  return async (url, { method = "GET", headers = {}, body, form } = {}) => {
    const init = { ...headers, authorization: "Bearer good" };
    let payload;
    if (form) {
      const request = new Request("http://portal.local/upload", { method: "POST", body: form });
      payload = Buffer.from(await request.arrayBuffer());
      init["content-type"] = request.headers.get("content-type");
    } else if (body !== undefined) {
      payload = Buffer.from(JSON.stringify(body));
      init["content-type"] = "application/json";
    }
    const req = Object.assign(Readable.from(payload === undefined ? [] : [payload]), { url, method, headers: init });
    let result;
    const res = {
      writeHead(status, responseHeaders) { result = { status, headers: responseHeaders }; },
      end(value) { result = new Response(value, result); },
    };
    await app(req, res);
    assert.ok(result instanceof Response);
    return result;
  };
}

const authenticated = { authorization: "Bearer good" };
const noteBody = text => ({ text });
const attachmentForm = (bytes = Buffer.from("%PDF-1.7 test"), name = "don-chuyen-truong.pdf", type = "application/pdf") => {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  form.append("name", name);
  return form;
};
const get = (request, url) => request(url, { headers: authenticated });
const postJson = (request, url, body, key) => request(url, {
  method: "POST",
  headers: { ...authenticated, ...(key ? { "idempotency-key": key } : {}) },
  body,
});
const postForm = (request, url, form, key) => request(url, {
  method: "POST",
  headers: { ...authenticated, ...(key ? { "idempotency-key": key } : {}) },
  form,
});

test("case notes and attachments survive a recreated portal and link the exact case", async () => {
  const core = mockCore({ identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) } });
  const junctura = appJunctura([], core);
  const senderPortal = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });

  const note = await postJson(senderPortal, `/api/cases/${CASE_ID}/notes`, noteBody("Đã tiếp nhận hồ sơ."), NOTE_KEY);
  assert.equal(note.status, 201);
  const storedNote = await note.json();
  assert.deepEqual(storedNote, {
    id: NOTE_ID,
    caseId: CASE_ID,
    executionId: EXECUTION_ID,
    text: "Đã tiếp nhận hồ sơ.",
    author: { displayName: "Nguyễn Văn A", unit: SENDER.id },
    createdAt: STAMP,
  });
  assert.equal(core.state.notes.get(NOTE_ID).data.caseId, CASE_ID);
  assert.equal(core.state.notes.get(NOTE_ID).data.executionId, EXECUTION_ID);

  const uploaded = await postForm(senderPortal, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(uploaded.status, 201);
  const file = await uploaded.json();
  assert.equal(file.id, FILE_ID);
  assert.equal(file.caseId, CASE_ID);
  assert.equal(file.name, "don-chuyen-truong.pdf");
  assert.equal(file.mediaType, "application/pdf");
  assert.equal(file.size, 13);
  assert.deepEqual(file.uploadedBy, { displayName: "Nguyễn Văn A", unit: SENDER.id });
  const pendingThenAvailable = core.state.files.get(FILE_ID);
  assert.equal(pendingThenAvailable.data.state, "available");
  assert.equal(pendingThenAvailable.data.caseId, CASE_ID);
  assert.equal(pendingThenAvailable.data.executionId, EXECUTION_ID);
  assert.equal(core.state.objectUploads.length, 1);
  assert.deepEqual(core.state.objectUploads[0].recordRef, { collection: "ws_case_files", id: FILE_ID });
  assert.equal(core.state.objectUploads[0].id, pendingThenAvailable.data.objectId);

  // A fresh app instance reads the same DX-OS state: nothing lives in the portal process.
  const recreated = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const notes = await (await get(recreated, `/api/cases/${CASE_ID}/notes?limit=100`)).json();
  assert.deepEqual(notes.items, [storedNote]);
  const files = await (await get(recreated, `/api/cases/${CASE_ID}/files?limit=100`)).json();
  assert.deepEqual(files.items, [file]);
  const downloaded = await get(recreated, `/api/tep/${FILE_ID}`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get("content-type"), "application/pdf");
  assert.equal(downloaded.headers.get("cache-control"), "no-store");
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).toString("utf8"), "%PDF-1.7 test");

  // The receiving side sees the same notes and files under its own delegated bearer.
  const receiverCore = mockCore({ identities: { "delegated-good": identityOf({ unit: RECEIVER.id, groups: [`/${RECEIVER.id}/${WORKFLOW.receiverGroups[0]}`] }) } });
  receiverCore.state.notes = core.state.notes;
  receiverCore.state.files = core.state.files;
  receiverCore.state.objects = core.state.objects;
  const receiverPortal = portal({ core: receiverCore, junctura, staffUnit: RECEIVER.id, staffGroups: [`/${RECEIVER.id}/${WORKFLOW.receiverGroups[0]}`] });
  assert.deepEqual((await (await get(receiverPortal, `/api/cases/${CASE_ID}/notes?limit=100`)).json()).items, [storedNote]);
  assert.deepEqual((await (await get(receiverPortal, `/api/cases/${CASE_ID}/files?limit=100`)).json()).items, [file]);
  assert.deepEqual(core.state.delegatedDataCalls, [], "the timeline uses the enrolled backend, never the unit-scoped user bearer");
});

test("case notes: the same key and text replay one stored note, a changed text is refused", async () => {
  const core = mockCore({ identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) } });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const first = await postJson(request, `/api/cases/${CASE_ID}/notes`, noteBody("Đã tiếp nhận hồ sơ."), NOTE_KEY);
  const again = await postJson(request, `/api/cases/${CASE_ID}/notes`, noteBody("Đã tiếp nhận hồ sơ."), NOTE_KEY);
  assert.equal(again.status, 201);
  assert.deepEqual(await again.json(), await first.json());
  assert.equal(core.state.notes.size, 1);
  const changed = await postJson(request, `/api/cases/${CASE_ID}/notes`, noteBody("Nội dung khác."), NOTE_KEY);
  assert.equal(changed.status, 422);
  assert.equal((await changed.json()).error, "idempotency_key_reused");
  assert.equal(core.state.notes.size, 1);
});

test("attachments: a metadata create failure is retried with the same key before any byte is uploaded", async () => {
  const core = mockCore({
    identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) },
    faults: { metadata: [503] },
  });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const first = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(first.status, 503);
  assert.equal(core.state.files.size, 0);
  assert.equal(core.state.objects.size, 0);
  const retried = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(retried.status, 201);
  assert.equal(core.state.files.size, 1);
  assert.equal(core.state.objects.size, 1);
  assert.equal((await retried.json()).id, FILE_ID);
});

test("attachments: an object upload failure is retried with the same key and stores one object", async () => {
  const core = mockCore({
    identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) },
    faults: { object: [{ status: 503, code: "objects_unavailable" }] },
  });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const first = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(first.status, 503);
  assert.equal(core.state.files.size, 1);
  assert.equal(core.state.files.get(FILE_ID).data.state, "pending");
  assert.equal(core.state.objects.size, 0);
  assert.deepEqual((await (await get(request, `/api/cases/${CASE_ID}/files?limit=100`)).json()).items, [], "a pending upload is not listed");
  const retried = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(retried.status, 201);
  assert.equal(core.state.files.size, 1);
  assert.equal(core.state.files.get(FILE_ID).data.state, "available");
  assert.equal(core.state.objects.size, 1);
  assert.equal(core.state.objectKeys[0], core.state.objectKeys[1], "the object retry reuses the same derived key");
  assert.deepEqual((await (await get(request, `/api/cases/${CASE_ID}/files?limit=100`)).json()).items.map(item => item.id), [FILE_ID]);
});

test("attachments: a metadata update failure after a clean upload is retried under the same key", async () => {
  const core = mockCore({
    identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) },
    faults: { patch: [503] },
  });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const first = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(first.status, 503);
  assert.equal(core.state.files.get(FILE_ID).data.state, "pending");
  assert.equal(core.state.objects.size, 1, "the scanned bytes stay stored while the metadata write is retried");
  assert.deepEqual((await (await get(request, `/api/cases/${CASE_ID}/files?limit=100`)).json()).items, [], "a pending upload is not listed");
  const retried = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(retried.status, 201);
  assert.equal(core.state.files.get(FILE_ID).data.state, "available");
  assert.equal(core.state.files.size, 1);
  assert.equal(core.state.objects.size, 1);
});

test("attachments: a scan rejection reports 422 and never lists or serves the bytes", async () => {
  const core = mockCore({
    identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) },
    faults: { object: [{ status: 422, code: "malware_detected" }] },
  });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const rejected = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(Buffer.from("malicious")), FILE_KEY);
  assert.equal(rejected.status, 422);
  assert.equal((await rejected.json()).error, "malware_detected");
  assert.equal(core.state.files.get(FILE_ID).data.state, "rejected");
  assert.equal(core.state.objects.size, 0);
  assert.deepEqual((await (await get(request, `/api/cases/${CASE_ID}/files?limit=100`)).json()).items, []);
  assert.equal((await get(request, `/api/tep/${FILE_ID}`)).status, 404);
});

test("attachments: a staging conflict retries the object upload with a fresh object key", async () => {
  const core = mockCore({
    identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) },
    faults: { staging: 1 },
  });
  const junctura = appJunctura([], core);
  const request = portal({ core, junctura, staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const uploaded = await postForm(request, `/api/cases/${CASE_ID}/files`, attachmentForm(), FILE_KEY);
  assert.equal(uploaded.status, 201);
  assert.equal(core.state.objectUploads.length, 2);
  assert.equal(core.state.objectUploads[0].id, core.state.objectUploads[1].id);
  assert.notEqual(core.state.objectUploads[0].key, core.state.objectUploads[1].key);
  assert.equal(core.state.files.get(FILE_ID).data.state, "available");
});

test("nonparticipants and foreign tenants read nothing", async () => {
  const core = mockCore({
    identities: {
      "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }),
      "delegated-outsider": identityOf({ unit: SENDER.id, groups: [] }),
      "delegated-foreign": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`], tenant: "tenant-khac" }),
    },
  });
  core.state.notes.set(NOTE_ID, {
    id: NOTE_ID, collection: "ws_case_notes", created_at: STAMP,
    data: { caseId: CASE_ID, executionId: EXECUTION_ID, text: "Ghi chú nội bộ.", author: { displayName: "Nguyễn Văn A", unit: SENDER.id } },
  });
  core.state.files.set(FILE_ID, {
    id: FILE_ID, collection: "ws_case_files", created_at: STAMP,
    data: {
      caseId: CASE_ID, executionId: EXECUTION_ID, state: "available", name: "tep.pdf", mediaType: "application/pdf",
      size: 4, objectId: OBJECT_ID, uploadedBy: { displayName: "Nguyễn Văn A", unit: SENDER.id },
    },
  });
  core.state.objects.set(OBJECT_ID, Buffer.from("data"));

  // The delegated identity has no participating group, so the exact case
  // lookup is empty and no timeline collection is ever read.
  core.state.identities["delegated-good"] = identityOf({ unit: SENDER.id, groups: [] });
  const outsider = portal({ core, junctura: appJunctura([], core), staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const outsiderNotes = await get(outsider, `/api/cases/${CASE_ID}/notes?limit=100`);
  assert.equal(outsiderNotes.status, 404);
  assert.deepEqual(core.state.dataListCalls, [], "the participant lookup failed before any note list was read");
  assert.equal((await get(outsider, `/api/cases/${CASE_ID}/files?limit=100`)).status, 404);
  assert.equal((await get(outsider, `/api/tep/${FILE_ID}`)).status, 404);

  core.state.identities["delegated-good"] = identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`], tenant: "tenant-khac" });
  const foreign = portal({ core, junctura: appJunctura([], core), staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  assert.equal((await get(foreign, `/api/cases/${CASE_ID}/files?limit=100`)).status, 403);
  assert.deepEqual(core.state.dataListCalls, [], "a foreign tenant never reaches a timeline collection");
  assert.deepEqual(core.state.delegatedDataCalls, [], "neither refusal reaches the app-owned timeline through the user bearer");
});

test("multipart validation rejects a missing name or unsupported media before any exchange", async () => {
  const core = mockCore({ identities: { "delegated-good": identityOf({ unit: SENDER.id, groups: [`/${SENDER.id}/${WORKFLOW.open.role}`] }) } });
  const calls = [];
  const request = portal({ core, junctura: appJunctura(calls, core), staffUnit: SENDER.id, staffGroups: [`/${SENDER.id}/${WORKFLOW.open.role}`] });
  const missingName = new FormData();
  missingName.append("file", new File(["x"], "x.pdf", { type: "application/pdf" }));
  assert.equal((await postForm(request, `/api/cases/${CASE_ID}/files`, missingName, FILE_KEY)).status, 400);
  const wrongType = attachmentForm(Buffer.from("x"), "x.exe", "application/x-msdownload");
  const wrong = await postForm(request, `/api/cases/${CASE_ID}/files`, wrongType, FILE_KEY);
  assert.equal(wrong.status, 415);
  assert.equal((await wrong.json()).error, "unsupported_type");
  assert.equal(calls.filter(call => call.path === "/v1/token-exchange").length, 0, "invalid input never exchanges a bearer");
  assert.equal(core.state.files.size, 0);
});
