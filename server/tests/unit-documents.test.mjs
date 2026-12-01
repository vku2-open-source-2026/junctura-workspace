// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Workspace #20: the unit document library stores document metadata in
// ws_unit_documents and bytes in /v2/objects with a recordRef to that metadata
// record. A document is listed only after a clean scan, inside the verified
// owner unit or an explicit read share; label edits and share changes stay
// with the owning unit. The app-owned records and objects use the enrolled
// backend credential after the delegated identity check.
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp } from "../app.mjs";
import { WS_UNIT_DOCUMENTS_SCHEMA, createDocumentService } from "../documents.mjs";
import { AuthError } from "../jwt.mjs";
import { readPack } from "../packs.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const EDUCATION_DIR = path.join(ROOT, "examples", "packs", "education");
const TENANT = "junctura";
const SUBJECT = "login-42";
const STAMP = "2026-11-30T09:00:00.000Z";
const OWNER = "truong-tieu-hoc-a1";
const RECEIVER = "phong-giao-duc-huyen-a";
const OUTSIDER = "truong-thcs-a2";
const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const EXECUTION_ID = "chuyentruong:12:1";
const KEY = "1a2b3c4d-1111-4222-8333-444455556677";
let serial = 0;
const uuid = () => `a0b1c2d3-0000-4000-8000-${String(++serial).padStart(12, "0")}`;
const jerror = (status, code) => Object.assign(new Error(`${status} ${code}`), { name: "JuncturaError", status, code });

/**
 * The pinned DX-OS collection-schema vocabulary (ref-dxos
 * src/modules/data/schema/collection.mjs). The fake Core rejects a schema real
 * Core would reject, so an unsupported keyword or an untyped indexed field
 * cannot hide behind the mock.
 */
const SCHEMA_KEYS = new Set(["type", "required", "properties", "enum", "minLength", "maxLength", "pattern",
  "minimum", "maximum", "items", "format"]);
const POLICY_KEYS = new Set(["schema", "indexed", "uniqueKey", "searchable", "sensitive", "auditActions"]);
const SCHEMA_TYPES = new Set(["object", "array", "string", "number", "integer", "boolean", "null"]);
const INDEX_TYPES = new Set(["string", "number", "integer", "boolean"]);
const SAFE_PATTERN = /^(?:\^)?(?:(?:[ A-Za-z0-9_\-/,:@#%&=!'";<>]|\.|\[[A-Za-z0-9 _\-./^]+\]|\\[.\\^$`*+?()[\]{}|])(?:[?*+]|\{\d{1,3}(?:,\d{0,3})?\})?)+(?:\$)?$/u;

function schemaNodeProblem(node, depth = 1) {
  if (depth > 8 || node === null || typeof node !== "object" || Array.isArray(node)) return "node";
  if (Object.keys(node).some(key => !SCHEMA_KEYS.has(key))) return "unsupported schema keyword";
  const has = key => Object.hasOwn(node, key);
  if (has("type") && !SCHEMA_TYPES.has(node.type)) return "type";
  if (has("required") && (!Array.isArray(node.required)
    || !node.required.every(name => typeof name === "string" && name.length > 0)
    || new Set(node.required).size !== node.required.length)) return "required";
  if (has("enum") && (!Array.isArray(node.enum) || node.enum.length === 0
    || new Set(node.enum.map(value => JSON.stringify(value))).size !== node.enum.length)) return "enum";
  for (const key of ["minLength", "maxLength"]) {
    if (has(key) && (!Number.isInteger(node[key]) || node[key] < 0)) return key;
  }
  for (const key of ["minimum", "maximum"]) {
    if (has(key) && !Number.isFinite(node[key])) return key;
  }
  if (node.minLength > node.maxLength || node.minimum > node.maximum) return "bounds";
  if (has("pattern") && (typeof node.pattern !== "string" || node.pattern.length > 256
    || !SAFE_PATTERN.test(node.pattern) || /[\r\n]/.test(node.pattern))) return "pattern";
  if (has("format") && !["date", "date-time"].includes(node.format)) return "format";
  if (has("properties")) {
    if (node.properties === null || typeof node.properties !== "object" || Array.isArray(node.properties)) return "properties";
    for (const child of Object.values(node.properties)) {
      const problem = schemaNodeProblem(child, depth + 1);
      if (problem) return problem;
    }
  }
  if (has("items")) {
    const problem = schemaNodeProblem(node.items, depth + 1);
    if (problem) return problem;
  }
  return null;
}

function collectionSchemaProblem(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return "policy";
  if (Object.keys(body).some(key => !POLICY_KEYS.has(key))) return "unsupported policy keyword";
  if (!["schema", "indexed", "uniqueKey", "searchable", "sensitive"].every(key => Object.hasOwn(body, key))) return "policy field";
  if (body.schema?.type !== "object") return "root type";
  const nodeProblem = schemaNodeProblem(body.schema);
  if (nodeProblem) return nodeProblem;
  const fields = body.schema.properties ?? {};
  for (const name of ["indexed", "searchable", "sensitive"]) {
    if (!Array.isArray(body[name]) || !body[name].every(field => typeof field === "string" && Object.hasOwn(fields, field))
      || new Set(body[name]).size !== body[name].length) return name;
  }
  if (body.indexed.some(field => !INDEX_TYPES.has(fields[field].type))) return "indexed type";
  if (body.searchable.some(field => fields[field].type !== "string")) return "searchable type";
  if (body.uniqueKey !== null && (typeof body.uniqueKey !== "string" || !body.indexed.includes(body.uniqueKey)
    || fields[body.uniqueKey].type !== "string" || !body.schema.required?.includes(body.uniqueKey))) return "unique key";
  return null;
}

test("the ws_unit_documents schema uses only the pinned DX-OS collection-schema vocabulary", () => {
  assert.equal(collectionSchemaProblem(WS_UNIT_DOCUMENTS_SCHEMA), null);
});

const packResult = await readPack(EDUCATION_DIR);
assert.equal(packResult.ok, true, JSON.stringify(packResult.errors));
const PACK = packResult.pack;

const identityOf = (unit, extra = {}) => ({
  subject: SUBJECT,
  tenantId: TENANT,
  units: [unit],
  unitPaths: [{ id: unit, path: `/${TENANT}/${unit}` }],
  groups: [`/${unit}/van-thu`],
  roles: ["core-reader", "core-writer"],
  preferredUsername: "Nguyễn Văn A",
  appId: "portal",
  ...extra,
});

const execution = {
  caseId: CASE_ID,
  id: EXECUTION_ID,
  definition: { id: "chuyentruong:1:1027", key: "chuyentruong", name: "Chuyển trường", version: 1 },
  status: "running",
  dueAt: "2026-12-01T09:00:00.000Z",
  startedAt: STAMP,
  updatedAt: STAMP,
  senderUnit: OWNER,
  receiverUnit: RECEIVER,
};
const participates = identity => identity.units[0] === OWNER || identity.units[0] === RECEIVER;

const reply = (status, body, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", ...headers },
});

const decodeOffset = cursor => Number(Buffer.from(cursor ?? "", "base64url").toString("utf8") || 0);
const encodeOffset = value => Buffer.from(String(value)).toString("base64url");

/** The delegated transport: identity and the participant-scoped case lookup only. */
function delegatedCore(identities) {
  const calls = [];
  const fetcher = async (url, request) => {
    const bearer = /^Bearer (.+)$/.exec(request.headers.authorization ?? "")?.[1] ?? null;
    const identity = bearer && identities[bearer] ? identities[bearer] : null;
    calls.push(url.pathname + url.search);
    if (url.pathname === "/v1/identity") return identity ? reply(200, identity) : reply(401, { error: "not_authenticated" });
    if (!identity) return reply(401, { error: "not_authenticated" });
    if (url.pathname === "/v1/workflows/executions") {
      const caseId = url.searchParams.get("caseId");
      if (caseId !== CASE_ID || !participates(identity)) return reply(200, { items: [], limit: 1, nextCursor: null });
      return reply(200, {
        items: [{ caseId: execution.caseId, id: execution.id, definition: execution.definition, status: execution.status }],
        limit: 1,
        nextCursor: null,
      });
    }
    return reply(404, { error: "not_found" });
  };
  return { fetcher, calls };
}

/** The enrolled backend: schema, unit document records and object bytes. */
function backendCore({ delegated, faults = {} } = {}) {
  const state = {
    schemas: [],
    records: new Map(),
    objects: new Map(),
    etags: new Map(),
    receipts: new Map(),
    objectReceipts: new Map(),
    objectUploads: [],
    listCalls: [],
    patchCalls: [],
    faults: {
      create: [...(faults.create ?? [])],
      object: [...(faults.object ?? [])],
      patch: [...(faults.patch ?? [])],
      staging: faults.staging ?? 0,
    },
  };
  const versionOf = id => state.etags.get(id) ?? 1;
  const etagOf = id => `"v${versionOf(id)}"`;
  const recordOf = (id, data, createdAt = STAMP) => ({ id, collection: "ws_unit_documents", data: { ...data }, created_at: createdAt, version: versionOf(id) });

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

  const junctura = {
    async request(requestPath, options = {}) {
      const method = options.method ?? "GET";
      const url = new URL(requestPath, "https://core.example.test");
      if (requestPath === "/v1/token-exchange") {
        return Response.json({ access_token: `delegated-${options.json.subjectToken}`, token_type: "Bearer", expires_in: 30 });
      }
      if (url.pathname === "/v2/data-schemas/ws_unit_documents") {
        if (collectionSchemaProblem(options.json) !== null) throw jerror(400, "invalid_schema");
        state.schemas.push(options.json);
        return Response.json({ collection: "ws_unit_documents", ...options.json });
      }
      if (url.pathname === "/v2/data/ws_unit_documents" && method === "POST") {
        if (state.faults.create.length) {
          const fault = state.faults.create.shift();
          throw jerror(fault, fault === 503 ? "data_unavailable" : "invalid_request");
        }
        const raw = JSON.stringify(options.json);
        if (state.receipts.has(options.idempotencyKey)) {
          const seen = state.receipts.get(options.idempotencyKey);
          if (seen.body !== raw) throw jerror(422, "idempotency_key_reused");
          return reply(201, seen.response, { etag: etagOf(seen.response.id) });
        }
        const id = uuid();
        state.etags.set(id, 1);
        const record = recordOf(id, options.json.data);
        state.records.set(id, record);
        state.receipts.set(options.idempotencyKey, { body: raw, response: structuredClone(record) });
        return reply(201, record, { etag: etagOf(id) });
      }
      if (url.pathname === "/v2/data/ws_unit_documents" && method === "GET") {
        const conditions = whereOf(url);
        state.listCalls.push(url.search);
        assert.equal(url.searchParams.get("order"), "desc");
        const matching = [...state.records.values()].filter(record =>
          Object.entries(conditions).every(([field, { operator, operand }]) =>
            operator === "in" ? operand.includes(record.data[field]) : record.data[field] === operand));
        matching.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || (a.id < b.id ? 1 : -1));
        const offset = decodeOffset(url.searchParams.get("cursor"));
        const limit = Number(url.searchParams.get("limit"));
        const items = matching.slice(offset, offset + limit);
        return reply(200, {
          items,
          nextCursor: offset + items.length < matching.length ? encodeOffset(offset + items.length) : null,
        });
      }
      const recordMatch = /^\/v2\/data\/ws_unit_documents\/([0-9a-f-]{36})$/u.exec(url.pathname);
      if (recordMatch) {
        const id = recordMatch[1];
        const record = state.records.get(id);
        if (!record) throw jerror(404, "not_found");
        if (method === "GET") return reply(200, record, { etag: etagOf(id) });
        if (method === "PATCH") {
          state.patchCalls.push(id);
          if (state.faults.patch.length) {
            const fault = state.faults.patch.shift();
            throw jerror(fault, fault === 503 ? "data_unavailable" : "invalid_request");
          }
          if (options.ifMatch !== etagOf(id)) throw jerror(412, "etag_mismatch");
          state.etags.set(id, versionOf(id) + 1);
          const updated = recordOf(id, options.json.data, record.created_at);
          state.records.set(id, updated);
          return reply(200, updated, { etag: etagOf(id) });
        }
      }
      const objectMatch = /^\/v2\/objects\/([0-9a-f-]+)$/u.exec(url.pathname);
      if (objectMatch) {
        const id = objectMatch[1];
        if (method === "PUT") {
          assert.ok(options.body instanceof FormData);
          const file = options.body.get("file");
          const ref = options.body.get("recordRef");
          assert.ok(file instanceof File);
          assert.ok(ref instanceof File);
          const bytes = Buffer.from(await file.arrayBuffer());
          const recordRef = JSON.parse(await ref.text());
          const digest = `${id}:${bytes.toString("base64")}:${JSON.stringify(recordRef)}`;
          state.objectUploads.push({ id, bytes, recordRef, key: options.idempotencyKey, digest });
          if (state.objectReceipts.has(options.idempotencyKey)) {
            const seen = state.objectReceipts.get(options.idempotencyKey);
            if (seen.digest !== digest) throw jerror(422, "idempotency_key_reused");
            return reply(201, { id, size: bytes.length });
          }
          if (state.faults.staging > 0) {
            state.faults.staging -= 1;
            throw jerror(409, "staging_conflict");
          }
          if (state.faults.object.length) {
            const fault = state.faults.object.shift();
            throw jerror(fault.status, fault.code);
          }
          assert.equal(recordRef.collection, "ws_unit_documents");
          assert.ok(state.records.has(recordRef.id), "the recordRef names the pending metadata record");
          state.objects.set(id, bytes);
          state.objectReceipts.set(options.idempotencyKey, { digest });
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
  return { state, junctura, delegated };
}

/** The portal under test for one signed-in token and verified unit. */
function portal({ backend, staffToken, staffUnit }) {
  const app = createApp({
    verifyToken: async token => {
      if (token !== staffToken) throw new AuthError("nope");
      return { sub: SUBJECT, preferred_username: `nv-${staffUnit}`, azp: "health-portal-web" };
    },
    junctura: backend.junctura,
    fetchExecution: async () => ({ ok: true, status: 200 }),
    staffFor: async token => token === staffToken
      ? { ok: true, staff: { username: `nv-${staffUnit}`, displayName: "Nguyễn Văn A", facility: staffUnit, groups: [`/${staffUnit}/van-thu`], canPublish: false } }
      : { ok: false, status: 401, code: "unauthorized" },
    packProjection: {},
    documents: createDocumentService({
      junctura: backend.junctura,
      juncturaUrl: "https://core.example.test",
      expectedTenant: TENANT,
      pack: PACK,
      fetcher: backend.delegated.fetcher,
    }),
  });
  return async (url, { method = "GET", headers = {}, body, form } = {}) => {
    const init = { ...headers, authorization: `Bearer ${staffToken}` };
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

const formOf = ({ bytes = Buffer.from("%PDF-1.7 tài liệu"), name = "ke-hoach.pdf", type = "application/pdf", labels, caseId } = {}) => {
  const form = new FormData();
  form.append("file", new File([bytes], name, { type }));
  form.append("name", name);
  if (labels !== undefined) form.append("labels", JSON.stringify(labels));
  if (caseId !== undefined) form.append("caseId", caseId);
  return form;
};
const get = (request, url) => request(url, { headers: {} });
const postForm = (request, url, form, key = KEY) => request(url, {
  method: "POST",
  headers: { "idempotency-key": key },
  form,
});
const patch = (request, url, body) => request(url, { method: "PATCH", body });

const backendFor = () => {
  const delegated = delegatedCore({
    "delegated-token-owner": identityOf(OWNER),
    "delegated-token-receiver": identityOf(RECEIVER),
    "delegated-token-outsider": identityOf(OUTSIDER),
    "delegated-token-foreign": identityOf(OWNER, { tenantId: "tenant-khac" }),
  });
  return backendCore({ delegated });
};
const ownerPortal = backend => portal({ backend, staffToken: "token-owner", staffUnit: OWNER });
const receiverPortal = backend => portal({ backend, staffToken: "token-receiver", staffUnit: RECEIVER });
const outsiderPortal = backend => portal({ backend, staffToken: "token-outsider", staffUnit: OUTSIDER });

test("a document is published only after a clean scan and is listed by its label inside its unit", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);

  const uploaded = await postForm(owner, "/api/documents", formOf({ labels: ["ke-hoach", "nam-2026"] }));
  assert.equal(uploaded.status, 201);
  const document = await uploaded.json();
  assert.equal(document.name, "ke-hoach.pdf");
  assert.equal(document.mediaType, "application/pdf");
  assert.equal(document.ownerUnit, OWNER);
  assert.equal(document.shared, false);
  assert.equal(document.state, "available");
  assert.deepEqual(document.labels, ["ke-hoach", "nam-2026"]);
  assert.deepEqual(document.uploadedBy, { displayName: "Nguyễn Văn A", unit: OWNER });
  assert.equal(document.record, null);
  assert.equal(backend.state.schemas.length, 1);
  assert.equal(Object.hasOwn(backend.state.schemas[0], "auditActions"), false,
    "document operations omit the app-wide catalog from their schema PUT");
  assert.equal(backend.state.objectUploads.length, 1);
  assert.deepEqual(backend.state.objectUploads[0].recordRef, { collection: "ws_unit_documents", id: document.id });

  const listed = await (await get(owner, "/api/documents?label=ke-hoach&limit=10")).json();
  assert.deepEqual(listed.items.map(item => item.id), [document.id]);
  assert.equal(listed.nextCursor, null);
  const otherLabel = await (await get(owner, "/api/documents?label=khac")).json();
  assert.deepEqual(otherLabel.items, []);

  const receiver = receiverPortal(backend);
  assert.deepEqual((await (await get(receiver, "/api/documents?limit=10")).json()).items, []);
  assert.equal((await get(receiver, `/api/documents/${document.id}`)).status, 404);
  assert.equal((await get(receiver, `/api/tai-lieu/${document.id}/tep`)).status, 404);

  const downloaded = await get(owner, `/api/tai-lieu/${document.id}/tep`);
  assert.equal(downloaded.status, 200);
  assert.equal(downloaded.headers.get("content-type"), "application/pdf");
  assert.equal(downloaded.headers.get("cache-control"), "no-store");
  assert.equal(Buffer.from(await downloaded.arrayBuffer()).toString("utf8"), "%PDF-1.7 tài liệu");
  assert.ok(backend.delegated.calls.every(call => call.startsWith("/v1/")), "no v2 call leaves through the user bearer");
});

test("a scan rejection and a pending record never appear, and the same key retries to one document", async () => {
  const backend = backendFor();
  backend.state.faults.object.push({ status: 422, code: "malware_detected" });
  const owner = ownerPortal(backend);
  const rejected = await postForm(owner, "/api/documents", formOf({ bytes: Buffer.from("doc"), labels: ["scan"] }));
  assert.equal(rejected.status, 422);
  assert.equal((await rejected.json()).error, "malware_detected");
  const rejectedRecord = [...backend.state.records.values()][0];
  assert.equal(rejectedRecord.data.state, "rejected");
  assert.equal(backend.state.objects.size, 0);
  assert.deepEqual((await (await get(owner, "/api/documents?limit=10")).json()).items, []);
  assert.equal((await (await get(owner, `/api/documents/${rejectedRecord.id}`)).json()).state, "rejected");
  assert.equal((await get(owner, `/api/tai-lieu/${rejectedRecord.id}/tep`)).status, 404);

  const pending = backendFor();
  pending.state.faults.object.push({ status: 503, code: "objects_unavailable" });
  const pendingOwner = ownerPortal(pending);
  const first = await postForm(pendingOwner, "/api/documents", formOf({ labels: ["scan"] }), "2a3b4c5d-1111-4222-8333-444455556677");
  assert.equal(first.status, 503);
  const pendingRecord = [...pending.state.records.values()][0];
  assert.equal(pendingRecord.data.state, "pending");
  assert.deepEqual((await (await get(pendingOwner, "/api/documents?limit=10")).json()).items, []);
  const retried = await postForm(pendingOwner, "/api/documents", formOf({ labels: ["scan"] }), "2a3b4c5d-1111-4222-8333-444455556677");
  assert.equal(retried.status, 201);
  assert.equal(pending.state.records.size, 1);
  assert.equal(pending.state.objects.size, 1);
  assert.equal(pending.state.records.get(pendingRecord.id).data.state, "available");

  const replay = await postForm(pendingOwner, "/api/documents", formOf({ labels: ["scan"] }), "2a3b4c5d-1111-4222-8333-444455556677");
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), await retried.json());
  const changed = await postForm(pendingOwner, "/api/documents", formOf({ labels: ["scan"], bytes: Buffer.from("khác") }), "2a3b4c5d-1111-4222-8333-444455556677");
  assert.equal(changed.status, 422);
  assert.equal((await changed.json()).error, "idempotency_key_reused");
});

test("labels are editable only by the owning unit and the label filter follows the edit", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);
  const created = await (await postForm(owner, "/api/documents", formOf({ labels: ["cu"] }))).json();

  const updated = await patch(owner, `/api/documents/${created.id}`, { labels: ["moi", "nam-2026"] });
  assert.equal(updated.status, 200);
  const edited = await updated.json();
  assert.deepEqual(edited.labels, ["moi", "nam-2026"]);
  assert.deepEqual((await (await get(owner, "/api/documents?label=cu")).json()).items, []);
  assert.deepEqual((await (await get(owner, "/api/documents?label=moi")).json()).items.map(item => item.id), [created.id]);

  await patch(owner, `/api/documents/${created.id}`, { sharedUnit: RECEIVER });
  const receiver = receiverPortal(backend);
  const shared = await (await get(receiver, "/api/documents?shared=true")).json();
  assert.equal(shared.items.length, 1);
  assert.equal(shared.items[0].shared, true);
  assert.equal(shared.items[0].ownerUnit, OWNER);
  const relabeled = await patch(owner, `/api/documents/${created.id}`, { labels: ["sau-khi-chia-se"] });
  assert.equal(relabeled.status, 200);
  const stillShared = await (await get(receiver, `/api/documents/${created.id}`)).json();
  assert.deepEqual(stillShared.labels, ["sau-khi-chia-se"]);
  assert.equal(stillShared.sharedWith, RECEIVER, "a label edit keeps the explicit share");
  const forbidden = await patch(receiver, `/api/documents/${created.id}`, { labels: ["x"] });
  assert.equal(forbidden.status, 403);
  assert.equal((await forbidden.json()).error, "forbidden");
});

test("explicit sharing grants read-only access to one unit and revocation removes it", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);
  const created = await (await postForm(owner, "/api/documents", formOf({ labels: ["share"] }))).json();
  const receiver = receiverPortal(backend);
  const outsider = outsiderPortal(backend);

  assert.equal((await patch(owner, `/api/documents/${created.id}`, { sharedUnit: "don-vi-khac" })).status, 400, "a share target must be an installed unit");
  const shared = await patch(owner, `/api/documents/${created.id}`, { sharedUnit: RECEIVER });
  assert.equal(shared.status, 200);
  assert.equal((await shared.json()).sharedWith, RECEIVER);

  assert.deepEqual((await (await get(receiver, "/api/documents?shared=true")).json()).items.map(item => item.id), [created.id]);
  assert.deepEqual((await (await get(receiver, "/api/documents?label=share&shared=true")).json()).items.map(item => item.id), [created.id]);
  assert.equal((await get(receiver, `/api/documents/${created.id}`)).status, 200);
  assert.equal((await get(receiver, `/api/tai-lieu/${created.id}/tep`)).status, 200);
  assert.deepEqual((await (await get(outsider, "/api/documents?shared=true")).json()).items, []);
  assert.equal((await get(outsider, `/api/documents/${created.id}`)).status, 404);

  const revoked = await patch(owner, `/api/documents/${created.id}`, { sharedUnit: null });
  assert.equal(revoked.status, 200);
  assert.deepEqual((await (await get(receiver, "/api/documents?shared=true")).json()).items, []);
  assert.equal((await get(receiver, `/api/documents/${created.id}`)).status, 404);
});

test("the list pages with a filter-bound cursor and changes to the filter restart it", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);
  for (const name of ["a.pdf", "b.pdf", "c.pdf"]) {
    const created = await postForm(owner, "/api/documents", formOf({ name, labels: ["page"] }), uuid());
    assert.equal(created.status, 201);
  }
  const first = await (await get(owner, "/api/documents?label=page&limit=1")).json();
  assert.equal(first.items.length, 1);
  assert.ok(first.nextCursor);
  const second = await (await get(owner, `/api/documents?label=page&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`)).json();
  assert.equal(second.items.length, 1);
  assert.notEqual(second.items[0].id, first.items[0].id);
  const changedFilter = await get(owner, `/api/documents?label=khac&limit=1&cursor=${encodeURIComponent(first.nextCursor)}`);
  assert.equal(changedFilter.status, 400);
  const third = await (await get(owner, `/api/documents?label=page&limit=2&cursor=${encodeURIComponent(second.nextCursor)}`)).json();
  assert.equal(third.items.length, 1);
  assert.equal(third.nextCursor, null);
});

test("a record link is stored only for a case the caller participates in", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);
  const linked = await postForm(owner, "/api/documents", formOf({ labels: ["case"], caseId: CASE_ID }));
  assert.equal(linked.status, 201);
  const document = await linked.json();
  assert.deepEqual(document.record, { caseId: CASE_ID, executionId: EXECUTION_ID });
  assert.equal(backend.state.records.get(document.id).data.linkedCaseId, CASE_ID);
  assert.ok(backend.delegated.calls.some(call => call.startsWith("/v1/workflows/executions?caseId=")));

  const outsiderBackend = backendFor();
  const outsider = outsiderPortal(outsiderBackend);
  const refused = await postForm(outsider, "/api/documents", formOf({ labels: ["case"], caseId: CASE_ID }));
  assert.equal(refused.status, 404);
  assert.equal(outsiderBackend.state.records.size, 0);
});

test("invalid uploads and labels are refused before any record or object write", async () => {
  const backend = backendFor();
  const owner = ownerPortal(backend);
  const unsafe = formOf({ labels: ["Hoa Đơn"] });
  const badLabel = await postForm(owner, "/api/documents", unsafe);
  assert.equal(badLabel.status, 400);
  const tooMany = formOf({ labels: Array.from({ length: 11 }, (_, index) => `nhan-${index}`) });
  assert.equal((await postForm(owner, "/api/documents", tooMany)).status, 400);
  const duplicate = formOf({ labels: ["mot", "mot"] });
  assert.equal((await postForm(owner, "/api/documents", duplicate)).status, 400);
  const badCase = formOf({ labels: ["case"], caseId: "khong-phai-uuid" });
  assert.equal((await postForm(owner, "/api/documents", badCase)).status, 400);
  const wrongType = formOf({ type: "application/zip" });
  assert.equal((await postForm(owner, "/api/documents", wrongType)).status, 415);
  assert.equal(backend.state.records.size, 0);
  assert.equal(backend.state.objects.size, 0);
  assert.equal(backend.state.objectUploads.length, 0);
});
