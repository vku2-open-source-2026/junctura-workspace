// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Route tests of the personal data-rights portal. The Workspace runs against
// the real HTTP handler and a stateful mock of the DX-OS `/v1/me/*` surface;
// the caller-bearer transport is the only upstream path. The tests show that a
// session can read and change only its own consents and visible access entries,
// and that a refresh reports the state the core actually stores.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createApp } from "../app.mjs";
import { AuthError } from "../jwt.mjs";
import { createPersonalService } from "../personal.mjs";

const STAMP = "2026-11-30T09:00:00.000Z";
const OWNER = "owner-token";
const OTHER = "other-token";
const DENIED = "denied-token";
const STAFF = { username: "nv-truong", displayName: "Nguyễn Văn A", facility: "truong", groups: ["/truong/hoc-vu"], canPublish: false };
const AUTH_OWNER = { authorization: `Bearer ${OWNER}` };
const AUTH_OTHER = { authorization: `Bearer ${OTHER}` };

const OWNER_CONSENT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_CONSENT_ID = "22222222-2222-4222-8222-222222222222";
const OWNER_ACCESS_ID = "capability:33333333-3333-4333-8333-333333333333";
const OWNER_PLAIN_ACCESS_ID = "capability:38333333-3333-4333-8333-333333333333";
const OWNER_APP_ACCESS_ID = "app:44444444-4444-4444-8444-444444444444";
const OWNER_EXECUTION_ID = "33333333-3333-4333-8333-333333333333";
const OWNER_PLAIN_EXECUTION_ID = "38333333-3333-4333-8333-333333333333";
const OTHER_ACCESS_ID = "capability:55555555-5555-4555-8555-555555555555";
const OTHER_EXECUTION_ID = "55555555-5555-4555-8555-555555555555";
const APP_ID = "66666666-6666-4666-8666-666666666666";
const PROVIDER_ID = "77777777-7777-4777-8777-777777777777";
const RECORD_ID = "88888888-8888-4888-8888-888888888888";
const CAPABILITY_ID = "urn:junctura:capability:99999999-9999-4999-8999-999999999999:lookup";

const claims = {
  [OWNER]: { sub: "subject-owner", preferred_username: "nguyen-van-a" },
  [OTHER]: { sub: "subject-other", preferred_username: "tran-thi-b" },
  [DENIED]: { sub: "subject-denied", preferred_username: "le-van-c" },
};
const subjectOf = token => claims[token]?.sub;

const appDisplay = (appId, displayName) => ({ appId, displayName });

const ownerConsent = () => ({
  consentId: OWNER_CONSENT_ID,
  consumer: appDisplay(APP_ID, "Ứng dụng tra cứu"),
  capabilityId: CAPABILITY_ID,
  capabilityTitle: "Tra cứu",
  purposes: ["service_review"],
  createdAt: "2026-11-20T08:00:00Z",
  expiresAt: "2027-01-01T00:00:00Z",
  revokedAt: null,
  state: "active",
});

const otherConsent = () => ({
  consentId: OTHER_CONSENT_ID,
  recipientUnit: "phong-giao-duc",
  capabilityId: CAPABILITY_ID,
  capabilityTitle: null,
  purposes: ["verification"],
  createdAt: "2026-11-21T08:00:00Z",
  expiresAt: "2027-02-01T00:00:00Z",
  revokedAt: null,
  state: "active",
});

const capabilityEntry = ({ accessId = OWNER_ACCESS_ID, executionId = OWNER_EXECUTION_ID, emergency = true, accessedAt = "2026-11-29T08:00:00Z" } = {}) => ({
  source: "capability",
  accessId,
  accessedAt,
  purpose: "service_review",
  flaggedAt: null,
  executionId,
  state: "succeeded",
  emergency,
  review: null,
  consumer: appDisplay(APP_ID, "Ứng dụng tra cứu"),
  provider: appDisplay(PROVIDER_ID, "Ứng dụng cung cấp"),
  capability: { capabilityId: CAPABILITY_ID, version: "1.0.0", title: "Tra cứu" },
  ...(emergency ? { exceptionalAccess: true } : {}),
});

const applicationEntry = () => ({
  source: "application",
  accessId: OWNER_APP_ACCESS_ID,
  accessedAt: "2026-11-28T08:00:00Z",
  purpose: "service_review",
  flaggedAt: null,
  app: appDisplay(APP_ID, "Ứng dụng tra cứu"),
  action: "record.viewed",
  outcome: "success",
  reader: "nguyen-van-a",
  unit: "truong",
  consentId: OWNER_CONSENT_ID,
  requestId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  reasonCode: null,
  resourceRef: { type: "record", collection: "cases", id: RECORD_ID },
});

/** A stateful mock of the DX-OS `/v1/me/*` routes, keyed by the caller's token. */
function createCore({ down = false, malformedConsents = false, malformedAccess = false } = {}) {
  const state = {
    calls: [],
    consents: new Map([
      [subjectOf(OWNER), [ownerConsent()]],
      [subjectOf(OTHER), [otherConsent()]],
      [subjectOf(DENIED), [ownerConsent()]],
    ]),
    access: new Map([
      [subjectOf(OWNER), [
        capabilityEntry(),
        applicationEntry(),
        capabilityEntry({ accessId: OWNER_PLAIN_ACCESS_ID, executionId: OWNER_PLAIN_EXECUTION_ID, emergency: false, accessedAt: "2026-11-27T08:00:00Z" }),
      ]],
      [subjectOf(OTHER), [capabilityEntry({ accessId: OTHER_ACCESS_ID, executionId: OTHER_EXECUTION_ID })]],
      [subjectOf(DENIED), []],
    ]),
    flags: new Map(),
    feedback: new Map(),
    receipts: new Map(),
    down,
    malformedConsents,
    malformedAccess,
  };
  const decode = value => Number(Buffer.from(value ?? "", "base64url").toString("utf8") || 0);
  const encode = value => Buffer.from(String(value)).toString("base64url");

  const core = async (token, path, init = {}) => {
    state.calls.push({ token, path, init });
    if (state.down) throw new TypeError("core down");
    const subject = subjectOf(token);
    if (!subject) return Response.json({ error: "unauthorized" }, { status: 401 });
    if (token === DENIED) return Response.json({ error: "verified_subject_required" }, { status: 403 });
    const url = new URL(path, "http://core.invalid");
    const method = init.method ?? "GET";

    if (url.pathname === "/v1/me/consents" && method === "GET") {
      if (state.malformedConsents) return Response.json({ consents: "no" });
      return Response.json({ consents: state.consents.get(subject) });
    }
    if (url.pathname === "/v1/me/consents" && method === "POST") {
      const key = new Headers(init.headers).get("idempotency-key");
      const receiptKey = `${subject}|${key}`;
      const previous = state.receipts.get(receiptKey);
      if (previous) {
        if (previous.body !== init.body) return Response.json({ error: "idempotency_key_reused" }, { status: 422 });
        return Response.json(previous.consent, { status: 201 });
      }
      const input = JSON.parse(init.body);
      const created = {
        consentId: randomUUID(),
        ...(input.consumerAppId
          ? { consumer: appDisplay(input.consumerAppId, "Ứng dụng mới") }
          : { recipientUnit: input.recipientUnit }),
        capabilityId: input.capabilityId,
        capabilityTitle: "Tra cứu",
        purposes: input.purposes,
        createdAt: STAMP,
        expiresAt: input.expiresAt,
        revokedAt: null,
        state: "active",
      };
      state.consents.get(subject).unshift(created);
      state.receipts.set(receiptKey, { body: init.body, consent: structuredClone(created) });
      return Response.json(created, { status: 201 });
    }
    const revoke = /^\/v1\/me\/consents\/([0-9a-f-]{36})\/revoke$/u.exec(url.pathname);
    if (revoke && method === "POST") {
      const found = state.consents.get(subject).find(consent => consent.consentId === revoke[1]);
      if (!found) return Response.json({ error: "not_found" }, { status: 404 });
      if (found.state !== "revoked") {
        found.state = "revoked";
        found.revokedAt = STAMP;
      }
      return Response.json(found);
    }

    if (url.pathname === "/v1/me/data-access" && method === "GET") {
      if (state.malformedAccess) return Response.json({ entries: "no" });
      const limit = Number(url.searchParams.get("limit") ?? "200");
      const offset = decode(url.searchParams.get("cursor"));
      const all = state.access.get(subject);
      const entries = all.slice(offset, offset + limit);
      const next = offset + entries.length < all.length ? encode(offset + entries.length) : null;
      return Response.json({ entries, nextCursor: next, truncated: next !== null, generatedAt: STAMP });
    }
    const flag = /^\/v1\/me\/data-access\/(capability|app):([0-9a-f-]{36})\/flag$/u.exec(url.pathname);
    if (flag && method === "POST") {
      const accessId = `${flag[1]}:${flag[2]}`;
      const entry = state.access.get(subject).find(item => item.accessId === accessId);
      if (!entry) return Response.json({ error: "not_found" }, { status: 404 });
      const { reason } = JSON.parse(init.body);
      const known = state.flags.get(`${subject}|${accessId}`);
      if (known) {
        if (known.reason !== reason) return Response.json({ error: "resource_conflict" }, { status: 409 });
        return Response.json({ accessId, flaggedAt: known.flaggedAt });
      }
      const flaggedAt = STAMP;
      state.flags.set(`${subject}|${accessId}`, { reason, flaggedAt });
      entry.flaggedAt = flaggedAt;
      return Response.json({ accessId, flaggedAt }, { status: 201 });
    }
    const feedback = /^\/v1\/me\/emergency-accesses\/([0-9a-f-]{36})\/feedback$/u.exec(url.pathname);
    if (feedback && method === "POST") {
      const executionId = feedback[1];
      const entry = state.access.get(subject).find(item => item.executionId === executionId && item.emergency === true);
      if (!entry) return Response.json({ error: "not_found" }, { status: 404 });
      const body = JSON.parse(init.body);
      const key = `${subject}|${executionId}`;
      const known = state.feedback.get(key);
      if (known) {
        return known.body === init.body
          ? Response.json(known.value)
          : Response.json({ error: "resource_conflict" }, { status: 409 });
      }
      const value = { executionId, submittedAt: STAMP };
      state.feedback.set(key, { body: init.body, value });
      return Response.json(value, { status: 201 });
    }
    return Response.json({ error: "not_found" }, { status: 404 });
  };

  return { state, core };
}

function deps(core, { staff = STAFF } = {}) {
  return {
    junctura: {},
    verifyToken: async token => {
      if (!claims[token]) throw new AuthError("bad token");
      return claims[token];
    },
    staffFor: async (token, tokenClaims, unit) => unit && unit !== staff.facility
      ? { ok: false, status: 403, code: "forbidden" }
      : { ok: true, staff: { ...staff, username: tokenClaims.preferred_username } },
    fetchExecution: async () => ({ ok: true, status: 200 }),
    core: core.core,
    personal: createPersonalService({ core: core.core }),
    now: () => new Date(STAMP),
  };
}

function withHandler(core, run, options) {
  const handler = createApp(deps(core, options));
  return run(async (url, { headers = {}, method = "GET", body } = {}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(body)]), { method, url, headers });
    let status, responseHeaders, responseBody;
    await handler(req, {
      writeHead(code, headers) { status = code; responseHeaders = headers; },
      end(value) { responseBody = value; },
    });
    return new Response(responseBody, { status, headers: responseHeaders });
  });
}

const get = (request, path, headers = AUTH_OWNER) => request(path, { headers });
const post = (request, path, body, headers = AUTH_OWNER) => request(path, {
  method: "POST",
  headers: { ...headers, "content-type": "application/json" },
  body: JSON.stringify(body),
});

test("the personal portal lists only the caller's own consents and always uses the caller's bearer", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const owner = await get(request, "/api/me/consents");
    assert.equal(owner.status, 200);
    const ownerPage = await owner.json();
    assert.deepEqual(ownerPage.consents.map(consent => consent.consentId), [OWNER_CONSENT_ID]);

    const other = await get(request, "/api/me/consents", AUTH_OTHER);
    assert.equal(other.status, 200);
    assert.deepEqual((await other.json()).consents.map(consent => consent.consentId), [OTHER_CONSENT_ID]);

    assert.deepEqual(core.state.calls.map(call => [call.token, call.path]), [
      [OWNER, "/v1/me/consents"],
      [OTHER, "/v1/me/consents"],
    ], "each read carries the caller's own token and the documented core path");
  });
});

test("granting a consent uses a replay key, then a refresh reports the active state", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const key = randomUUID();
    const input = {
      consumerAppId: APP_ID,
      capabilityId: CAPABILITY_ID,
      purposes: ["service_review"],
      expiresAt: "2027-01-01T00:00:00Z",
    };
    const first = await post(request, "/api/me/consents", input, { ...AUTH_OWNER, "idempotency-key": key });
    assert.equal(first.status, 201);
    const created = await first.json();
    assert.equal(created.state, "active");
    assert.deepEqual(created.consumer, appDisplay(APP_ID, "Ứng dụng mới"));
    const sent = JSON.parse(core.state.calls.at(-1).init.body);
    assert.deepEqual(sent, { ...input, expiresAt: "2027-01-01T00:00:00.000Z" }, "only the documented consent fields reach the core, with the expiry normalised to UTC");

    const replay = await post(request, "/api/me/consents", input, { ...AUTH_OWNER, "idempotency-key": key });
    assert.equal(replay.status, 201);
    assert.deepEqual(await replay.json(), created);

    const changed = await post(request, "/api/me/consents", { ...input, purposes: ["verification"] }, { ...AUTH_OWNER, "idempotency-key": key });
    assert.equal(changed.status, 422);
    assert.equal((await changed.json()).error, "idempotency_key_reused");

    const refreshed = await get(request, "/api/me/consents");
    const page = await refreshed.json();
    assert.deepEqual(page.consents.map(consent => [consent.consentId, consent.state]), [
      [created.consentId, "active"],
      [OWNER_CONSENT_ID, "active"],
    ]);
  });
});

test("granting to a unit uses recipientUnit, and a subject or tenant selector is refused before any call", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const unitInput = {
      recipientUnit: "phong-giao-duc",
      capabilityId: CAPABILITY_ID,
      purposes: ["verification"],
      expiresAt: "2027-01-01T00:00:00Z",
    };
    const granted = await post(request, "/api/me/consents", unitInput, { ...AUTH_OWNER, "idempotency-key": randomUUID() });
    assert.equal(granted.status, 201);
    assert.equal((await granted.json()).recipientUnit, "phong-giao-duc");

    const offset = await post(request, "/api/me/consents", { ...unitInput, expiresAt: "2027-01-01T07:00:00+07:00" }, { ...AUTH_OWNER, "idempotency-key": randomUUID() });
    assert.equal(offset.status, 201);
    assert.equal(JSON.parse(core.state.calls.at(-1).init.body).expiresAt, "2027-01-01T00:00:00.000Z",
      "an offset expiry is normalised before the core receives it");

    const before = core.state.calls.length;
    for (const body of [
      { ...unitInput, subjectId: "subject-other" },
      { ...unitInput, tenantId: "other-tenant" },
      { ...unitInput, consumerAppId: APP_ID },
      { recipientUnit: "Bad_Unit", capabilityId: CAPABILITY_ID, purposes: ["verification"], expiresAt: "2027-01-01T00:00:00Z" },
      { recipientUnit: "phong-giao-duc", capabilityId: CAPABILITY_ID, purposes: [], expiresAt: "2027-01-01T00:00:00Z" },
      { recipientUnit: "phong-giao-duc", capabilityId: CAPABILITY_ID, purposes: ["verification"], expiresAt: "not-a-date" },
    ]) {
      const refused = await post(request, "/api/me/consents", body, { ...AUTH_OWNER, "idempotency-key": randomUUID() });
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.equal((await refused.json()).error, "invalid_input");
    }
    const missingKey = await post(request, "/api/me/consents", unitInput);
    assert.equal(missingKey.status, 400);
    assert.equal(core.state.calls.length, before, "invalid consent bodies never reach DX-OS");
  });
});

test("revocation touches only the caller's own consent, and a refresh reports the stored state", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const refused = await post(request, `/api/me/consents/${OWNER_CONSENT_ID}/revoke`, {}, AUTH_OTHER);
    assert.equal(refused.status, 404);
    const stillActive = await (await get(request, "/api/me/consents")).json();
    assert.equal(stillActive.consents[0].state, "active", "another session cannot revoke this consent");

    const revoked = await post(request, `/api/me/consents/${OWNER_CONSENT_ID}/revoke`, {});
    assert.equal(revoked.status, 200);
    assert.equal((await revoked.json()).state, "revoked");
    const refreshed = await (await get(request, "/api/me/consents")).json();
    assert.deepEqual([refreshed.consents[0].state, refreshed.consents[0].revokedAt], ["revoked", STAMP]);

    const replay = await post(request, `/api/me/consents/${OWNER_CONSENT_ID}/revoke`, {});
    assert.equal(replay.status, 200);
    assert.equal((await replay.json()).state, "revoked");

    const before = core.state.calls.length;
    assert.equal((await post(request, "/api/me/consents/not-a-uuid/revoke", {})).status, 400);
    assert.equal((await post(request, `/api/me/consents/${OWNER_CONSENT_ID}/revoke`, { extra: true })).status, 400);
    assert.equal(core.state.calls.length, before, "invalid revocations never reach DX-OS");
  });
});

test("access history pages through only the caller's visible entries", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    const first = await get(request, "/api/me/data-access?limit=2");
    assert.equal(first.status, 200);
    const page = await first.json();
    assert.deepEqual(page.entries.map(entry => entry.accessId), [OWNER_ACCESS_ID, OWNER_APP_ACCESS_ID]);
    assert.ok(page.nextCursor);
    assert.equal(page.truncated, true);

    const second = await (await get(request, `/api/me/data-access?limit=2&cursor=${encodeURIComponent(page.nextCursor)}`)).json();
    assert.deepEqual(second.entries.map(entry => entry.accessId), [OWNER_PLAIN_ACCESS_ID]);
    assert.equal(second.nextCursor, null);

    const other = await (await get(request, "/api/me/data-access", AUTH_OTHER)).json();
    assert.deepEqual(other.entries.map(entry => entry.accessId), [OTHER_ACCESS_ID]);

    for (const query of ["limit=0", "limit=201", "limit=abc", `cursor=${encodeURIComponent("bad cursor!")}`, "foo=1"]) {
      const refused = await get(request, `/api/me/data-access?${query}`);
      assert.equal(refused.status, 400, query);
      assert.equal((await refused.json()).error, "invalid_input");
    }
  });
});

test("flagging records a report only for a visible entry and a refresh shows it", async () => {
  const core = createCore();
  const path = `/api/me/data-access/${OWNER_ACCESS_ID}/flag`;
  await withHandler(core, async request => {
    const flagged = await post(request, path, { reason: "unrecognized" });
    assert.equal(flagged.status, 201);
    assert.deepEqual(await flagged.json(), { accessId: OWNER_ACCESS_ID, flaggedAt: STAMP });
    const refreshed = await (await get(request, "/api/me/data-access")).json();
    assert.equal(refreshed.entries[0].flaggedAt, STAMP);

    const replay = await post(request, path, { reason: "unrecognized" });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { accessId: OWNER_ACCESS_ID, flaggedAt: STAMP });

    const changed = await post(request, path, { reason: "other" });
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).error, "conflict");

    const foreign = await post(request, path, { reason: "unrecognized" }, AUTH_OTHER);
    assert.equal(foreign.status, 404);
    assert.equal(core.state.access.get(subjectOf(OWNER))[0].flaggedAt, STAMP, "the other session changed nothing");

    for (const body of [{}, { reason: "anything" }, { reason: "other", subjectId: "subject-other" }]) {
      assert.equal((await post(request, path, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await post(request, "/api/me/data-access/not-an-id/flag", { reason: "other" })).status, 400);
  });
});

test("emergency feedback is replayed for the caller's own break-glass entry only", async () => {
  const core = createCore();
  const path = `/api/me/emergency-accesses/${OWNER_EXECUTION_ID}/feedback`;
  await withHandler(core, async request => {
    const first = await post(request, path, { decision: "unrecognized", message: "Tôi không nhận ra lần truy cập này." });
    assert.equal(first.status, 201);
    assert.deepEqual(await first.json(), { executionId: OWNER_EXECUTION_ID, submittedAt: STAMP });

    const replay = await post(request, path, { decision: "unrecognized", message: "Tôi không nhận ra lần truy cập này." });
    assert.equal(replay.status, 200);
    assert.deepEqual(await replay.json(), { executionId: OWNER_EXECUTION_ID, submittedAt: STAMP });

    const changed = await post(request, path, { decision: "recognized" });
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).error, "conflict");

    assert.equal((await post(request, path, { decision: "unrecognized" }, AUTH_OTHER)).status, 404);
    assert.equal((await post(request, `/api/me/emergency-accesses/${OWNER_PLAIN_EXECUTION_ID}/feedback`, { decision: "unrecognized" })).status, 404);
    assert.equal((await post(request, "/api/me/emergency-accesses/not-a-uuid/feedback", { decision: "unrecognized" })).status, 400);
    for (const body of [{}, { decision: "maybe" }, { decision: "other", message: "" }, { decision: "other", message: "x".repeat(501) }, { decision: "other", subjectId: "subject-other" }]) {
      assert.equal((await post(request, path, body)).status, 400, JSON.stringify(body));
    }
  });
});

test("unusable upstream answers and refusals stay closed and distinct", async () => {
  const down = createCore({ down: true });
  await withHandler(down, async request => {
    assert.equal((await get(request, "/api/me/consents")).status, 503);
    assert.equal((await get(request, "/api/me/data-access")).status, 503);
    assert.equal((await post(request, "/api/me/consents", {
      consumerAppId: APP_ID, capabilityId: CAPABILITY_ID, purposes: ["service_review"], expiresAt: "2027-01-01T00:00:00Z",
    }, { ...AUTH_OWNER, "idempotency-key": randomUUID() })).status, 503);
  });

  const malformedConsents = createCore({ malformedConsents: true });
  await withHandler(malformedConsents, async request => {
    assert.equal((await get(request, "/api/me/consents")).status, 503);
  });

  const malformedAccess = createCore({ malformedAccess: true });
  await withHandler(malformedAccess, async request => {
    assert.equal((await get(request, "/api/me/data-access")).status, 503);
  });

  const core = createCore();
  await withHandler(core, async request => {
    assert.equal((await request("/api/me/consents")).status, 401);
    assert.equal((await get(request, "/api/me/consents", { authorization: "Bearer unknown" })).status, 401);
    const denied = await get(request, "/api/me/consents", { authorization: `Bearer ${DENIED}` });
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error, "forbidden");
  });
});

test("the personal routes reject undocumented query parameters and methods", async () => {
  const core = createCore();
  await withHandler(core, async request => {
    assert.equal((await get(request, "/api/me/consents?unit=truong")).status, 400);
    assert.equal((await get(request, "/api/me/data-access?unit=truong")).status, 400);
    const put = await request("/api/me/consents", { method: "PUT", headers: { ...AUTH_OWNER, "content-type": "application/json" }, body: "{}" });
    assert.equal(put.status, 404);
    const flagGet = await get(request, `/api/me/data-access/${OWNER_ACCESS_ID}/flag`);
    assert.equal(flagGet.status, 404);
  });
});
