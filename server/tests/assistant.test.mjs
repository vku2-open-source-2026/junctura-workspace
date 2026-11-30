// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The opt-in question answering assistant: disabled by default, context only
// from the caller's permitted notices and unit documents through the existing
// unified search, and every answer carries the exact source links. The model
// endpoint is mocked here; no test touches the network beyond 127.0.0.1.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AssistantError, INSUFFICIENT_ANSWER, createAssistantService } from "../assistant.mjs";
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

// ---------------------------------------------------------------- portal route

async function withServer(assistant, run) {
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
  const server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

const post = (base, body, headers = { authorization: "Bearer good", "content-type": "application/json" }) =>
  fetch(new URL("/api/assistant/ask", base), { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

test("the default backend answers feature_disabled for the assistant route, before authentication", async () => {
  await withServer(null, async base => {
    const response = await fetch(new URL("/api/assistant/ask", base), { method: "POST" });
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "feature_disabled" });
    const me = await (await fetch(new URL("/api/me", base), { headers: { authorization: "Bearer good" } })).json();
    assert.equal(me.features.assistant, false);
  });
});

test("an enabled assistant answers through the authenticated route and advertises itself on /api/me", async () => {
  const search = fakeSearch({ notices: [noticeItem()], documents: [documentItem()] });
  const model = modelFetcher("Gửi trước ngày 30/11.");
  const assistant = serviceOf(search, model.fetcher);
  await withServer(assistant, async base => {
    const me = await (await fetch(new URL("/api/me", base), { headers: { authorization: "Bearer good" } })).json();
    assert.equal(me.features.assistant, true);
    const response = await post(base, { question: "Hạn gửi?" });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      answer: "Gửi trước ngày 30/11.",
      sources: [
        { kind: "notice", id: noticeItem().id, title: noticeItem().title, url: `#/lam-viec/bang-tin/${noticeItem().id}` },
        { kind: "document", id: documentItem().id, title: documentItem().title, url: `#/lam-viec/tai-lieu/${documentItem().id}` },
      ],
    });
    assert.equal((await post(base, { question: "   " })).status, 400);
    assert.equal((await post(base, { question: "Hạn?", extra: true })).status, 400);
    assert.equal((await post(base, "{not json")).status, 400);
    assert.equal((await post(base, { question: "Hạn?" }, { authorization: "Bearer good", "content-type": "text/plain" })).status, 415);
  });
});

test("the enabled route refuses a search permission error and a failing model with the documented codes", async () => {
  const refused = serviceOf(fakeSearch({ fail: new SearchServiceError(403, "forbidden") }), modelFetcher().fetcher);
  await withServer(refused, async base => {
    const response = await post(base, { question: "Hạn?" });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "forbidden" });
  });
  const down = serviceOf(fakeSearch({ notices: [noticeItem()] }), async () => { throw new Error("connection refused"); });
  await withServer(down, async base => {
    const response = await post(base, { question: "Hạn?" });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "assistant_unavailable" });
  });
});
