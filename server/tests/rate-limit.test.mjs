// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { clientAddress, createRateLimiter, sessionKey } from "../rate-limit.mjs";

test("a key is limited after its quota and recovers when the window ends", () => {
  let at = 0;
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000, now: () => at });
  assert.equal(limiter.hit("a").limited, false);
  assert.equal(limiter.hit("a").limited, false);
  const third = limiter.hit("a");
  assert.equal(third.limited, true);
  assert.equal(third.retryAfter, 1);
  assert.equal(limiter.hit("b").limited, false, "other keys are unaffected");
  at = 1000;
  assert.equal(limiter.hit("a").limited, false);
});

test("isLimited reads the state without counting", () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 1000, now: () => 0 });
  assert.equal(limiter.isLimited("a"), false);
  assert.equal(limiter.isLimited("a"), false);
  limiter.hit("a");
  assert.equal(limiter.isLimited("a"), true);
});

test("memory stays bounded by maxKeys", () => {
  const limiter = createRateLimiter({ limit: 1, windowMs: 60_000, maxKeys: 5, now: () => 0 });
  for (let i = 0; i < 50; i += 1) limiter.hit(`k${i}`);
  assert.equal(limiter.hit("k49").limited, true, "recent keys are kept");
  assert.equal(limiter.hit("k0").limited, false, "the oldest were evicted");
});

test("the limit must be a positive integer", () => {
  assert.throws(() => createRateLimiter({ limit: 0 }), RangeError);
  assert.throws(() => createRateLimiter({ limit: 1.5 }), RangeError);
});

test("the address is the last forwarded hop only when the proxy is trusted", () => {
  const req = { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" }, socket: { remoteAddress: "127.0.0.1" } };
  assert.equal(clientAddress(req, { trustProxy: true }), "203.0.113.9");
  assert.equal(clientAddress(req), "127.0.0.1");
  assert.equal(clientAddress({ headers: {}, socket: { remoteAddress: "10.0.0.2" } }, { trustProxy: true }), "10.0.0.2");
});

test("the session key hides the token and ignores other schemes", () => {
  const key = sessionKey({ headers: { authorization: "Bearer secret-token" } });
  assert.match(key, /^s:[0-9a-f]{24}$/u);
  assert.ok(!key.includes("secret"));
  assert.equal(sessionKey({ headers: { authorization: "Basic abc" } }), null);
  assert.equal(sessionKey({ headers: {} }), null);
});
