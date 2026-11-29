// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Focused tests of the delegated discovery/replay fixture proof
// (scripts/check-delegated-discovery.mjs,
// docs/decisions/043-independent-participant-discovery-and-replay.md). The
// two known fixtures verify against the committed Education fixture pack and,
// when the pinned Health checkout is present, the real pinned pack with the
// complete HEAD/pin and clean-pack proof reused from checkHealthCheckout —
// paths handed in as values so `npm --prefix server test` stays independently
// runnable. The mutated-copy cases keep the real routing and replay
// regressions from coming back: a return step left on the default routing
// receiver, a different engine id on the receiver's lookup, a trailing cursor
// on the after-replay page, a replay body mismatch, and a changed dueAt in the
// replay receipt must all be rejected.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkDelegatedDiscovery } from "../../scripts/check-delegated-discovery.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const FIXTURES = path.join(ROOT, "examples", "api", "delegated");
const EDUCATION = path.join(ROOT, "examples", "packs", "education");
const HEALTH_PIN = path.join(ROOT, ".junctura-health", "pack");
const HEALTH_VERSION = path.join(ROOT, ".junctura-health-version");
const HEALTH_PINNED = existsSync(HEALTH_PIN);

test("the two known fixtures verify against their packs; Health through the pinned checkout when present", async () => {
  const { problems, notices } = await checkDelegatedDiscovery({
    educationDir: EDUCATION,
    health: { dir: HEALTH_PINNED ? HEALTH_PIN : null, versionFile: HEALTH_VERSION },
    fixturesDir: FIXTURES,
  });
  assert.deepEqual(problems, []);
  if (HEALTH_PINNED) {
    assert.deepEqual(notices, []);
  } else {
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^health: skipped — the pinned Health checkout is missing$/);
  }
});

const invalidFixtures = [
  ["a return step routed to the default receiver", fixture => {
    delete fixture.open.request.body.taskUnits["thong-bao-ket-qua"];
    delete fixture.replay.request.body.taskUnits["thong-bao-ket-qua"];
  }, /thong-bao-ket-qua.*is not a unit of \[truong\]/],
  ["a different engine id in the receiver's lookup", fixture => {
    fixture.receiver.response.items[0].id = "different-execution";
  }, /receiver must see the same execution/],
  ["an extra list page after replay", fixture => {
    fixture.senderAfterReplay.response.nextCursor = "more-executions";
  }, /sender after replay page must have no next cursor/],
  ["a different request body on replay", fixture => {
    fixture.replay.request.body.dueInDays += 1;
  }, /replay resends the exact Idempotency-Key and body/],
  ["a changed due date in the replay receipt", fixture => {
    fixture.replay.receipt.dueAt = "2026-11-30T09:00:00Z";
  }, /replay returns the original receipt/],
];

for (const [label, change, expected] of invalidFixtures) {
  test(`rejects ${label}`, async () => {
    const base = await mkdtemp(path.join(tmpdir(), "junctura-delegated-"));
    try {
      const fixtures = path.join(base, "fixtures");
      await cp(FIXTURES, fixtures, { recursive: true });
      const file = path.join(fixtures, "education.chuyentruong.json");
      const fixture = JSON.parse(await readFile(file, "utf8"));
      change(fixture);
      await writeFile(file, JSON.stringify(fixture, null, 2));
      const { problems } = await checkDelegatedDiscovery({ educationDir: EDUCATION, health: { dir: null }, fixturesDir: fixtures });
      assert.equal(problems.length, 1);
      assert.match(problems[0], /education\.chuyentruong\.json/);
      assert.match(problems[0], expected);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });
}
