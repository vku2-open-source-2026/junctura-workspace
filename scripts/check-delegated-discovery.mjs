// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Focused fixture proof for the Workspace #43 decision
// (docs/decisions/043-independent-participant-discovery-and-replay.md): on the
// two real cross-unit pack workflows — the runnable Education transfer
// (examples/packs/education) and the pinned Health referral
// (.junctura-health/pack at .junctura-health-version) — one delegated POST
// opening with an Idempotency-Key, the sender's unfiltered list page after the
// replay (exactly one execution, no trailing cursor), the receiver's exact
// caseId lookup under its own token, and a same-key replay must all name the
// same execution. Every step participant must come from its
// explicit taskUnits override, otherwise the default routing receiver, and
// must satisfy the step's pack unitTypes — the BPMN return steps
// (thong-bao-ket-qua, phan-hoi-ket-qua) route back to the sender and need the
// override (DX-OS issue #116 delegated operations; docs/API.md identity
// forwarding and idempotency rules).
//
// The check reuses the shared preflight pack reader (server/packs.mjs
// readPack) to tie each fixture to the pack actually on disk and the existing
// scripts/check-health-pack.mjs checkHealthCheckout helper (including its git
// HEAD and clean-pack-file proof) before trusting the pinned checkout. The two
// fixtures are synthetic design proofs — no engine, no network — so the checks are plain
// node:assert/strict probes on actual routing, required open fields,
// sender/receiver identity and the one replay, not a general schema
// validator. When the pinned checkout is absent the command still verifies
// the Education fixture independently of the unit suite and reports the
// Health fixture as skipped. `checkDelegatedDiscovery` returns the problems
// and `main` exits nonzero when there are any.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readPack } from "../server/packs.mjs";
import { checkHealthCheckout } from "./check-health-pack.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const OPEN_BODY_KEYS = ["definitionId", "dueInDays", "input", "taskUnits", "unit"].sort();
const ENVELOPE_KEYS = ["items", "limit", "nextCursor"].sort();

/** Runs one assertion block, recording a failure as one labeled problem. */
function probe(problems, label, run) {
  try {
    run();
  } catch (error) {
    problems.push(`${label}: ${error.message}`);
  }
}

function isPlainObject(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeErrors(result) {
  return result.errors.map(error => `${error.code} at ${error.file}${error.path} — ${error.message}`).join("; ");
}

/** One delegated list page: exactly the one execution of the opening. */
function assertOneExecution(response, who) {
  assert.ok(isPlainObject(response), `${who} response must be an object`);
  assert.deepEqual(Object.keys(response).sort(), ENVELOPE_KEYS, `${who} envelope shape`);
  assert.ok(Number.isInteger(response.limit) && response.limit >= 1 && response.limit <= 100, `${who} limit is an integer in 1..100`);
  assert.equal(response.nextCursor, null, `${who} page must have no next cursor`);
  assert.ok(Array.isArray(response.items) && response.items.length === 1, `${who} lists exactly one execution`);
  const item = response.items[0];
  assert.ok(isPlainObject(item), `${who} item must be an object`);
  assert.match(item.caseId, UUID_RE, `${who} caseId is a lowercase UUID`);
  assert.ok(typeof item.id === "string" && item.id, `${who} carries the engine execution id`);
  assert.ok(typeof item.status === "string" && item.status, `${who} status comes from the engine`);
  assert.ok(isPlainObject(item.definition) && typeof item.definition.id === "string" && item.definition.id
    && Number.isInteger(item.definition.version) && item.definition.version >= 1, `${who} carries the loaded definition`);
  for (const stamp of ["dueAt", "startedAt", "updatedAt"]) {
    assert.match(item[stamp], ISO_RE, `${who} ${stamp} is an ISO-8601 UTC timestamp`);
  }
  return item;
}

/** Validates one fixture against the pack actually read from disk. */
function fixtureProblems(fixture, label, pack) {
  const problems = [];
  probe(problems, label, () => {
    assert.equal(fixture.pack, pack.name, "the fixture names this pack");
    assert.equal(pack.manifest.id, pack.name, `the pack on disk is ${JSON.stringify(pack.name)}`);
    const workflow = pack.manifest.workflows.find(entry => entry.recordType === fixture.recordType);
    assert.ok(workflow, `the pack has no workflow of record type ${JSON.stringify(fixture.recordType)}`);

    const open = fixture.open;
    const body = open.request.body;
    assert.deepEqual(Object.keys(open.request.headers), ["Idempotency-Key"], "the opening carries only the idempotency header");
    assert.match(open.request.headers["Idempotency-Key"], UUID_RE, "the opening carries a lowercase UUID Idempotency-Key");
    assert.deepEqual(Object.keys(body).sort(), OPEN_BODY_KEYS, "open body shape (definitionId, input, unit, taskUnits, delegated-only dueInDays)");
    assert.ok(typeof body.definitionId === "string" && body.definitionId, "definitionId is the engine definition id string");
    assert.ok(Number.isInteger(body.dueInDays) && body.dueInDays >= 1 && body.dueInDays <= 90, "dueInDays is delegated-only in 1..90");
    assert.equal(body.dueInDays, workflow.steps[0].deadlineDays, "dueInDays mirrors the pack's first step deadline");

    // Actual routing: every step participant is its explicit taskUnits
    // override, otherwise the default routing receiver, and satisfies the
    // step's pack unitTypes. Unknown step ids and unknown unit ids are rejected.
    assert.deepEqual(Object.keys(fixture.senderAfterReplay.query), ["limit"], "the sender lists without a case or status filter after the replay");
    const item = assertOneExecution(fixture.senderAfterReplay.response, "sender after replay");
    const unitTypeOf = new Map(pack.units.map(unit => [unit.id, unit.unitType]));
    const overrides = body.taskUnits ?? {};
    assert.ok(isPlainObject(overrides), "taskUnits maps step ids to units");
    const stepIds = new Set(workflow.steps.map(step => step.id));
    for (const stepId of Object.keys(overrides)) {
      assert.ok(stepIds.has(stepId), `taskUnits names the unknown step id ${JSON.stringify(stepId)}`);
    }
    for (const step of workflow.steps) {
      const participant = overrides[step.id] ?? body.unit;
      assert.ok(unitTypeOf.has(participant), `step ${step.id} names the unknown unit ${JSON.stringify(participant)}`);
      assert.ok([item.senderUnit, body.unit].includes(participant), `step ${step.id} must route to a case participant`);
      assert.ok(step.unitTypes.includes(unitTypeOf.get(participant)), `step ${step.id} participant ${JSON.stringify(participant)} is not a unit of [${step.unitTypes.join(", ")}]`);
    }

    // The pack's open form: no unknown input keys, every required field supplied.
    const fieldIds = workflow.open.form.fields.map(field => field.id);
    for (const inputKey of Object.keys(body.input)) {
      assert.ok(fieldIds.includes(inputKey), `open input ${JSON.stringify(inputKey)} is not a field of the pack's open form`);
    }
    for (const field of workflow.open.form.fields) {
      if (field.required) {
        const value = body.input[field.id];
        assert.ok(Object.hasOwn(body.input, field.id) && value != null && (typeof value !== "string" || value.trim()),
          `open input misses the required open field ${JSON.stringify(field.id)}`);
      }
    }

    // Sender and receiver identity: the one execution of this opening, seen
    // by both participants under their own tokens.
    const sender = pack.units.find(unit => unit.id === item.senderUnit);
    assert.ok(sender && workflow.senderUnitTypes.includes(sender.unitType), `senderUnit ${JSON.stringify(item.senderUnit)} is a pack unit of a sender unit type [${workflow.senderUnitTypes.join(", ")}]`);
    const receiver = pack.units.find(unit => unit.id === item.receiverUnit);
    assert.ok(receiver && workflow.receiverUnitTypes.includes(receiver.unitType), `receiverUnit ${JSON.stringify(item.receiverUnit)} is a pack unit of a receiver unit type [${workflow.receiverUnitTypes.join(", ")}]`);
    assert.equal(item.receiverUnit, body.unit, "receiverUnit is the persisted default routing unit supplied during opening");
    assert.notEqual(item.senderUnit, item.receiverUnit, "the fixture must cross units");
    assert.equal(item.definition.id, body.definitionId, "the listed definition is the one used to open the case");
    assert.equal(item.definition.key, workflow.id, "the item's definition key is the pack's workflow key");
    assert.equal(item.definition.name, workflow.name, "the item's definition name is the pack's workflow name");

    // The receiver's exact caseId lookup on the same participant-scoped route.
    assert.deepEqual(Object.keys(fixture.receiver.query), ["caseId"], "the receiver filters by the exact caseId");
    assert.match(fixture.receiver.query.caseId, UUID_RE, "the exact filter is a lowercase UUID");
    const receiverItem = assertOneExecution(fixture.receiver.response, "receiver");
    assert.equal(receiverItem.caseId, fixture.receiver.query.caseId, "the lookup answers the queried caseId");
    assert.deepEqual(receiverItem, item, "the receiver must see the same execution as the sender under its own token");

    // The replay: same key and body, original caseId/dueAt receipt (the
    // fixture receipt is that assertion subset of the delegated receipt).
    assert.deepEqual(fixture.replay.request, open.request, "the replay resends the exact Idempotency-Key and body");
    assert.deepEqual(open.receipt, { caseId: item.caseId, dueAt: item.dueAt }, "the first receipt agrees with the listed execution");
    assert.deepEqual(fixture.replay.receipt, open.receipt, "the replay returns the original receipt");
  });
  return problems;
}

/**
 * Checks the delegated-discovery fixtures against their packs. `health`
 * carries the pinned checkout's dir and version file; when `health.dir` is
 * null the Health fixture is skipped with a notice while Education is still
 * verified. When given, checkHealthCheckout proves the pin, the checkout HEAD,
 * the clean pack files and the canonical definition keys before the fixture is
 * tied to the pack.
 *
 * @param {{ educationDir: string, health?: { dir: string | null, versionFile?: string }, fixturesDir: string }} options
 * @returns {Promise<{ problems: string[], notices: string[] }>}
 */
export async function checkDelegatedDiscovery({ educationDir, health, fixturesDir }) {
  const problems = [];
  const notices = [];

  const packs = { education: await readPack(educationDir) };
  if (!packs.education.ok) problems.push(`education: the fixture pack does not read: ${describeErrors(packs.education)}`);

  if (health?.dir == null) {
    notices.push("health: skipped — the pinned Health checkout is missing");
  } else {
    problems.push(...await checkHealthCheckout(health.versionFile, health.dir));
    packs.health = await readPack(health.dir);
    if (!packs.health.ok) problems.push(`health: the pinned pack does not read: ${describeErrors(packs.health)}`);
  }

  for (const [name, file] of [["education", "education.chuyentruong.json"], ["health", "health.chuyentuyen.json"]]) {
    const result = packs[name];
    if (!result?.ok) continue;
    const label = path.join(path.relative(process.cwd(), fixturesDir), file);
    try {
      const fixture = JSON.parse(await readFile(path.join(fixturesDir, file), "utf8"));
      problems.push(...fixtureProblems(fixture, label, { name, manifest: result.pack.manifest, units: result.pack.units.units }));
    } catch (error) {
      problems.push(`${label}: ${error.message}`);
    }
  }

  return { problems, notices };
}

/** Runs the check on the Workspace root paths and exits 1 when it fails. */
export async function main() {
  const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
  const healthDir = path.join(root, ".junctura-health", "pack");
  const { problems, notices } = await checkDelegatedDiscovery({
    educationDir: path.join(root, "examples", "packs", "education"),
    health: {
      dir: existsSync(healthDir) ? healthDir : null,
      versionFile: path.join(root, ".junctura-health-version"),
    },
    fixturesDir: path.join(root, "examples", "api", "delegated"),
  });
  for (const notice of notices) process.stderr.write(`${notice}\n`);
  if (problems.length) {
    for (const problem of problems) process.stderr.write(`delegated discovery violation: ${problem}\n`);
    process.exitCode = 1;
    return;
  }
  const verified = notices.length ? "Education transfer" : "Education transfer and pinned Health referral";
  process.stdout.write(`OK: ${verified} fixtures agree on step routing, participant lookup and replay\n`);
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invoked) await main();
