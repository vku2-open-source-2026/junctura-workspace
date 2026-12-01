// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The opt-in question answering assistant: disabled by default, context only
// from the caller's permitted notices and unit documents through the existing
// unified search, and every answer carries the exact source links. The model
// endpoint and DX-OS transport are mocked here.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AssistantError, INSUFFICIENT_ANSWER, createAssistantService } from "../assistant.mjs";
import { WS_UNIT_DOCUMENTS_SCHEMA } from "../documents.mjs";
import { SearchServiceError } from "../search.mjs";

const STAFF = {
  username: "nv-don-vi",
  displayName: "Nguyễn Văn A",
  facility: "don-vi",
  groups: ["/don-vi/nhom"],
  canPublish: false,
};
const CALLER = { token: "good", staff: STAFF, subject: "login-42" };

const noticeItem = (id = "aa0b1c2d-3333-4444-8555-666677778899") => ({
  type: "notice",
  id,
  title: "Hướng dẫn gửi hồ sơ",
  subtitle: "Các đơn vị gửi hồ sơ trước ngày 30/11.",
  target: { kind: "notice", noticeId: id },
});
const documentItem = (id = "6f7a8b9c-1111-4222-8333-444455556677") => ({
  type: "document",
  id,
  title: "quy-trinh.pdf",
  subtitle: "quy-trinh, nam-2026",
  target: { kind: "document", documentId: id },
});

function fakeSearch({ notices = [], documents = [], fail = null } = {}) {
  const calls = [];
  return {
    calls,
    async search(caller, options) {
      calls.push({ caller, options });
      if (fail) throw fail;
      if (options.type === "notice") return { items: notices, nextCursor: null };
      if (options.type === "document") return { items: documents, nextCursor: null };
      throw new Error(`unexpected search type ${options.type}`);
    },
  };
}

function modelFetcher(answer = "Theo hướng dẫn, hãy gửi trước ngày 30/11.") {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url: String(url), init, body: JSON.parse(init.body) });
    return Response.json({ choices: [{ message: { role: "assistant", content: answer } }] });
  };
  return { calls, fetcher };
}

const serviceOf = (search, fetcher, overrides = {}) => createAssistantService({
  search,
  endpoint: "http://127.0.0.1:11434/v1/chat/completions",
  model: "local-model",
  apiKey: "test-key",
  fetcher,
  timeoutMs: 1000,
  ...overrides,
});

test("a question is answered only from permitted notices and documents, with their source links", async () => {
  const search = fakeSearch({ notices: [noticeItem()], documents: [documentItem()] });
  const model = modelFetcher("Nội dung trả lời.");
  const assistant = serviceOf(search, model.fetcher);
  const answer = await assistant.ask(CALLER, { question: "  Hạn gửi hồ sơ là khi nào?  " });

  assert.deepEqual(search.calls.map(call => call.options.type), ["notice", "document"], "never the mixed case search");
  assert.ok(search.calls.every(call => call.caller === CALLER && call.options.q === "Hạn gửi hồ sơ là khi nào?"));
  assert.deepEqual(answer.sources, [
    { kind: "notice", id: noticeItem().id, title: noticeItem().title, url: `#/lam-viec/bang-tin/${noticeItem().id}` },
    { kind: "document", id: documentItem().id, title: documentItem().title, url: `#/lam-viec/tai-lieu/${documentItem().id}` },
  ]);
  assert.equal(answer.answer, "Nội dung trả lời.", "the model answer is returned as written");
  assert.equal(model.calls.length, 1);
  assert.equal(model.calls[0].url, "http://127.0.0.1:11434/v1/chat/completions");
  assert.equal(model.calls[0].body.model, "local-model");
  assert.equal(model.calls[0].body.stream, false);
  assert.equal(new Headers(model.calls[0].init.headers).get("authorization"), "Bearer test-key");
  const prompt = model.calls[0].body.messages.at(-1).content;
  assert.match(prompt, /Hạn gửi hồ sơ là khi nào\?/u);
  assert.match(prompt, /Hướng dẫn gửi hồ sơ/u);
  assert.match(prompt, /quy-trinh\.pdf/u);
  assert.doesNotMatch(prompt, /aa0b1c2d|6f7a8b9c/u, "internal record ids are not sent to the model");
});

test("an unlabelled document never sends its owning unit to the model", async () => {
  const search = fakeSearch({ documents: [{ ...documentItem(), subtitle: STAFF.facility }] });
  const model = modelFetcher("Trả lời.");
  const assistant = serviceOf(search, model.fetcher);
  await assistant.ask(CALLER, { question: "Tài liệu?" });
  const prompt = model.calls[0].body.messages.at(-1).content;
  assert.match(prompt, /quy-trinh\.pdf/u);
  assert.doesNotMatch(prompt, /don-vi/u, "the owning unit is not model context");
});

test("no permitted source short-circuits to the insufficient-data answer without calling the model", async () => {
  const search = fakeSearch();
  const model = modelFetcher();
  const assistant = serviceOf(search, model.fetcher);
  assert.deepEqual(await assistant.ask(CALLER, { question: "Không có dữ liệu?" }), { answer: INSUFFICIENT_ANSWER, sources: [] });
  assert.equal(model.calls.length, 0);
  assert.equal(INSUFFICIENT_ANSWER, "chưa đủ dữ liệu");
});

test("a malformed search item is dropped, and a permission refusal from the search still reaches the caller", async () => {
  const search = fakeSearch({ notices: [{ type: "notice", id: "", title: "", target: { kind: "notice" } }], documents: [documentItem()] });
  const model = modelFetcher("Trả lời.");
  const assistant = serviceOf(search, model.fetcher);
  const answer = await assistant.ask(CALLER, { question: "Tài liệu?" });
  assert.deepEqual(answer.sources.map(source => source.kind), ["document"]);

  const refused = serviceOf(fakeSearch({ fail: new SearchServiceError(403, "forbidden") }), model.fetcher);
  await assert.rejects(refused.ask(CALLER, { question: "Bí mật?" }), error => error.status === 403 && error.code === "forbidden");
});

test("model failures, timeouts and malformed answers are assistant_unavailable", async () => {
  const search = fakeSearch({ notices: [noticeItem()] });
  const cases = [
    async () => Response.json({ error: "upstream" }, { status: 500 }),
    async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); },
    async () => Response.json({ choices: [] }),
    async () => Response.json({ choices: [{ message: { content: "   " } }] }),
  ];
  for (const fetcher of cases) {
    const assistant = serviceOf(search, fetcher);
    await assert.rejects(
      assistant.ask(CALLER, { question: "Hạn?" }),
      error => error instanceof AssistantError && error.status === 503 && error.code === "assistant_unavailable",
    );
  }
});

test("the service refuses an invalid question before searching", async () => {
  const search = fakeSearch();
  const assistant = serviceOf(search, modelFetcher().fetcher);
  for (const question of [undefined, "", "   ", 42, "x".repeat(1001)]) {
    await assert.rejects(assistant.ask(CALLER, { question }), error => error.status === 400 && error.code === "invalid_input");
  }
  assert.equal(search.calls.length, 0);
});

// ------------------------------------------------------------- extractive mode

const extractiveOf = (search, overrides = {}) => createAssistantService({ search, mode: "extractive", ...overrides });

const assistantAction = { action: "assistant.asked", sensitivity: "restricted", visibleToSubject: false };

function fakeAudit(auditActions = []) {
  const calls = [];
  const schemas = [];
  const order = [];
  return {
    calls,
    schemas,
    order,
    junctura: {
      async request(path, { method, idempotencyKey, json }) {
        if (path === "/v1/audit-events") {
          order.push("event");
          assert.ok(auditActions.some(entry => entry.action === json.action), "Core requires a declared action");
          calls.push({ path, method, idempotencyKey, json });
          return Response.json({}, { status: 201 });
        }
        schemas.push({ path, method, json });
        order.push(Object.hasOwn(json, "auditActions") ? "replace" : "read");
        auditActions = json.auditActions ?? auditActions;
        return Response.json({ auditActions });
      },
    },
  };
}

test("extractive mode answers from the permitted sources without calling any model endpoint", async () => {
  const search = fakeSearch({
    notices: [{ ...noticeItem(), title: "Hướng dẫn\ngửi hồ sơ", subtitle: "Các đơn vị gửi hồ sơ\ntrước ngày 30/11." }],
    documents: [{ ...documentItem(), subtitle: ` ${STAFF.facility} ` }],
  });
  const model = modelFetcher();
  const audit = fakeAudit();
  const assistant = extractiveOf(search, {
    endpoint: "ignored-invalid-url",
    fetcher: model.fetcher,
    junctura: audit.junctura,
  });
  const answer = await assistant.ask(CALLER, { question: "Hạn gửi hồ sơ?" });

  assert.equal(model.calls.length, 0, "no model fetch in extractive mode");
  assert.ok(search.calls.every(call => call.caller === CALLER));
  assert.deepEqual(answer.sources.map(source => source.kind), ["notice", "document"]);
  assert.deepEqual(answer.answer.split("\n"), [
    "Tìm thấy 2 nguồn liên quan:",
    "- Hướng dẫn gửi hồ sơ: Các đơn vị gửi hồ sơ trước ngày 30/11.",
    "- quy-trinh.pdf",
  ]);
  assert.equal(audit.calls.length, 1);
  assert.equal(audit.calls[0].json.meta.mode, "extractive");
  assert.equal(audit.calls[0].json.meta.sourceCount, 2);
});

test("extractive mode bounds the excerpt and returns only the five sources it cites", async () => {
  const many = Array.from({ length: 6 }, (_, index) => ({
    ...documentItem(`0000000${index}-1111-4222-8333-444455556677`),
    title: `tai-lieu-${index}.pdf`,
    subtitle: "📄".repeat(250),
  }));
  const audit = fakeAudit();
  const assistant = extractiveOf(fakeSearch({ documents: many }), { junctura: audit.junctura });
  const answer = await assistant.ask(CALLER, { question: "Tài liệu?" });
  const expected = many.slice(0, 5);
  assert.deepEqual(answer.sources.map(source => source.id), expected.map(item => item.id));
  assert.deepEqual(answer.answer.split("\n"), [
    "Tìm thấy 5 nguồn liên quan:",
    ...expected.map(item => `- ${item.title}: ${"📄".repeat(200)}`),
  ]);
  assert.equal(audit.calls[0].json.meta.sourceCount, 5);
  assert.deepEqual(JSON.parse(audit.calls[0].json.meta.sources), expected.map(({ id }) => ({ kind: "document", id })));
});

test("both modes audit the insufficient-data answer when nothing matches", async () => {
  const audit = fakeAudit();
  const model = modelFetcher();
  for (const assistant of [
    extractiveOf(fakeSearch(), { junctura: audit.junctura }),
    serviceOf(fakeSearch(), model.fetcher, { junctura: audit.junctura }),
  ]) {
    assert.deepEqual(await assistant.ask(CALLER, { question: "Không có?" }), { answer: INSUFFICIENT_ANSWER, sources: [] });
  }
  assert.equal(model.calls.length, 0);
  assert.deepEqual(audit.calls.map(({ json: { meta } }) => [meta.mode, meta.sourceCount, meta.sources]), [
    ["extractive", 0, "[]"],
    ["model", 0, "[]"],
  ]);
});

test("a mode other than model or extractive is refused at construction", () => {
  assert.throws(() => createAssistantService({ search: fakeSearch(), mode: "auto" }), /mode must be/u);
  assert.throws(() => createAssistantService({ search: fakeSearch(), mode: "model" }), /model is required/u);
});

// -------------------------------------------------------------------- audit log

test("each answered turn is audited without the question, the answer or a token", async () => {
  const search = fakeSearch({ notices: [noticeItem()] });
  const audit = fakeAudit();
  const assistant = serviceOf(search, modelFetcher("Nội dung riêng").fetcher, { junctura: audit.junctura });
  const question = "Hạn gửi hồ sơ 📄?";
  await assistant.ask(CALLER, { question: ` ${question} ` });
  await assistant.ask(CALLER, { question });

  assert.equal(audit.calls.length, 2);
  const expected = {
    action: "assistant.asked",
    outcome: "success",
    purpose: "assistant_qa",
    resourceRef: { type: "workflowExecution", id: "assistant-ask" },
    meta: {
      mode: "model",
      sourceCount: 1,
      sources: JSON.stringify([{ kind: "notice", id: noticeItem().id }]),
      questionLength: [...question].length,
      questionSha256: createHash("sha256").update(question, "utf8").digest("hex"),
    },
  };
  for (const { path, method, idempotencyKey, json } of audit.calls) {
    assert.equal(path, "/v1/audit-events");
    assert.equal(method, "POST");
    assert.match(idempotencyKey, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/u);
    assert.deepEqual(json, expected);
  }
  assert.notEqual(audit.calls[0].idempotencyKey, audit.calls[1].idempotencyKey);
});

test("one denied search fails closed even when the other search finds a permitted hit", async () => {
  const audit = fakeAudit();
  const search = {
    async search(_caller, { type }) {
      if (type === "document") throw new SearchServiceError(403, "forbidden");
      return { items: [noticeItem()] };
    },
  };
  const assistant = extractiveOf(search, { junctura: audit.junctura });
  await assert.rejects(assistant.ask(CALLER, { question: "Hạn?" }), { status: 403, code: "forbidden" });
  assert.deepEqual(audit.order, []);
});

test("a failing audit event logs a warning but never breaks the answer", async () => {
  const warnings = [];
  const search = fakeSearch({ notices: [noticeItem()] });
  const assistant = serviceOf(search, modelFetcher("Trả lời.").fetcher, {
    junctura: {
      async request(path) {
        if (path === "/v1/audit-events") {
          throw Object.assign(new Error("sensitive upstream payload"), { status: 422, code: "unknown_action" });
        }
        return Response.json({ auditActions: [assistantAction] });
      },
    },
    warn: message => { warnings.push(message); },
  });
  const answer = await assistant.ask(CALLER, { question: "Hạn?" });
  assert.equal(answer.answer, "Trả lời.");
  assert.equal(answer.sources.length, 1);
  assert.deepEqual(warnings, ["the assistant audit event could not be recorded"]);
});

test("a failing audit-action registration logs a warning, skips the audit event and never breaks the answer", async () => {
  const warnings = [];
  const search = fakeSearch({ notices: [noticeItem()] });
  const audit = fakeAudit();
  let unavailable = true;
  const assistant = serviceOf(search, modelFetcher("Trả lời.").fetcher, {
    junctura: {
      async request(path, options) {
        if (unavailable) throw Object.assign(new Error("nope"), { status: 503 });
        return audit.junctura.request(path, options);
      },
    },
    warn: message => { warnings.push(message); },
  });
  const answer = await assistant.ask(CALLER, { question: "Hạn?" });
  assert.equal(answer.answer, "Trả lời.");
  assert.deepEqual(audit.order, []);
  assert.deepEqual(warnings, ["the assistant audit action could not be registered"]);
  unavailable = false;
  await assistant.ask(CALLER, { question: "Hạn?" });
  assert.deepEqual(audit.order, ["read", "replace", "event"]);
});

test("concurrent answers share one catalog update and retain other actions and the full document schema", async () => {
  const search = fakeSearch({ notices: [noticeItem()] });
  const otherAction = { action: "record.viewed", sensitivity: "standard", visibleToSubject: true };
  const audit = fakeAudit([otherAction, { ...assistantAction, sensitivity: "standard", visibleToSubject: true }]);
  const assistant = serviceOf(search, modelFetcher("Trả lời.").fetcher, { junctura: audit.junctura });

  await Promise.all([
    assistant.ask(CALLER, { question: "Hạn?" }),
    assistant.ask(CALLER, { question: "Hạn lần nữa?" }),
  ]);
  await assistant.ask(CALLER, { question: "Hạn mới?" });

  assert.deepEqual(audit.order, ["read", "replace", "event", "event", "event"]);
  assert.deepEqual(audit.schemas, [WS_UNIT_DOCUMENTS_SCHEMA, {
    ...WS_UNIT_DOCUMENTS_SCHEMA,
    auditActions: [otherAction, assistantAction],
  }].map(json => ({ path: "/v2/data-schemas/ws_unit_documents", method: "PUT", json })));
});

test("the assistant uses an existing restricted action without replacing the catalog", async () => {
  const audit = fakeAudit([assistantAction]);
  const assistant = extractiveOf(fakeSearch(), { junctura: audit.junctura });
  await assistant.ask(CALLER, { question: "Hạn?" });
  assert.deepEqual(audit.order, ["read", "event"]);
});

// ---------------------------------------------------------------- portal route

function requestFor(assistant) {
  const app = createApp({
    verifyToken: async () => ({ sub: "login-42", preferred_username: "nv-don-vi" }),
    junctura: {},
    fetchExecution: async () => ({ ok: true, status: 200 }),
    staffFor: async () => ({ ok: true, staff: STAFF }),
    packProjection: { pack: { id: "fixture" } },
    assistant,
    taskCore: null,
    taskReferences: null,
    now: () => new Date("2026-11-30T09:00:00.000Z"),
  });
  return async (url, { method = "GET", headers = {}, body } = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), { method, url, headers });
    let status, responseHeaders, responseBody;
    await app(req, {
      writeHead(code, headers) { status = code; responseHeaders = headers; },
      end(payload) { responseBody = payload; },
    });
    return new Response(responseBody, { status, headers: responseHeaders });
  };
}

const post = (request, body, headers = { authorization: "Bearer good", "content-type": "application/json" }) =>
  request("/api/assistant/ask", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

test("the default backend answers feature_disabled for the assistant route, before authentication", async () => {
  const request = requestFor(null);
  const response = await request("/api/assistant/ask", { method: "POST" });
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "feature_disabled" });
  const me = await (await request("/api/me", { headers: { authorization: "Bearer good" } })).json();
  assert.equal(me.features.assistant, false);
});

test("an enabled assistant answers through the authenticated route and advertises itself on /api/me", async () => {
  const search = fakeSearch({ notices: [noticeItem()], documents: [documentItem()] });
  const model = modelFetcher("Gửi trước ngày 30/11.");
  const assistant = serviceOf(search, model.fetcher);
  const request = requestFor(assistant);
  const me = await (await request("/api/me", { headers: { authorization: "Bearer good" } })).json();
  assert.equal(me.features.assistant, true);
  const response = await post(request, { question: "Hạn gửi?" });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    answer: "Gửi trước ngày 30/11.",
    sources: [
      { kind: "notice", id: noticeItem().id, title: noticeItem().title, url: `#/lam-viec/bang-tin/${noticeItem().id}` },
      { kind: "document", id: documentItem().id, title: documentItem().title, url: `#/lam-viec/tai-lieu/${documentItem().id}` },
    ],
  });
  assert.equal((await post(request, { question: "Hạn?" }, { "content-type": "application/json" })).status, 401);
  assert.equal((await post(request, { question: "   " })).status, 400);
  assert.equal((await post(request, { question: "Hạn?", extra: true })).status, 400);
  assert.equal((await post(request, "{not json")).status, 400);
  assert.equal((await post(request, { question: "Hạn?" }, { authorization: "Bearer good", "content-type": "text/plain" })).status, 415);
});

test("the enabled route refuses a search permission error and a failing model with the documented codes", async () => {
  const refused = serviceOf(fakeSearch({ fail: new SearchServiceError(403, "forbidden") }), modelFetcher().fetcher);
  const denied = await post(requestFor(refused), { question: "Hạn?" });
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "forbidden" });
  const down = serviceOf(fakeSearch({ notices: [noticeItem()] }), async () => { throw new Error("connection refused"); });
  const unavailable = await post(requestFor(down), { question: "Hạn?" });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: "assistant_unavailable" });
});
