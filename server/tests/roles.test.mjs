// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fakeBackend } from "./fake-grants.mjs";
import { PERMISSIONS, ROLES, RoleError, WS_ROLE_GRANTS_SCHEMA, createRoleService, grantOf } from "../roles.mjs";

const grantInput = (over = {}) => ({ username: "lanhdao.bv", unit: "benh-vien-x", role: "publisher", by: "quantri", ...over });

test("the catalog defines two permissions and two roles, none of them sector specific", () => {
  assert.deepEqual(Object.values(PERMISSIONS).sort(), ["notices.publish", "roles.manage"]);
  assert.deepEqual(ROLES.map(role => role.id), ["workspace-admin", "publisher"]);
  for (const role of ROLES) for (const permission of role.permissions) assert.ok(Object.values(PERMISSIONS).includes(permission));
  assert.deepEqual(WS_ROLE_GRANTS_SCHEMA.indexed, ["username", "active"]);
});

test("nobody holds a permission until a role is granted, and a plain member keeps none", async () => {
  const roles = createRoleService({ junctura: fakeBackend() });
  assert.deepEqual(await roles.permissionsFor({ username: "bacsi.bv", facility: "benh-vien-x" }), { roles: [], permissions: [] });
});

test("the administrators named by deployment hold roles.manage and nothing else", async () => {
  const roles = createRoleService({ junctura: fakeBackend(), admins: ["quantri"] });
  const held = await roles.permissionsFor({ username: "quantri", facility: "so-y-te-x" });
  assert.deepEqual(held.permissions, ["roles.manage"]);
  assert.deepEqual(held.roles.map(role => role.id), ["workspace-admin"]);
  assert.deepEqual((await roles.permissionsFor({ username: "khac", facility: "so-y-te-x" })).permissions, []);
});

test("a granted role gives its permissions on that unit only", async () => {
  const backend = fakeBackend();
  const roles = createRoleService({ junctura: backend });
  const grant = await roles.grant(grantInput());
  assert.equal(grant.active, true);
  assert.equal(grant.grantedBy, "quantri");
  assert.deepEqual((await roles.permissionsFor({ username: "lanhdao.bv", facility: "benh-vien-x" })).permissions, ["notices.publish"]);
  assert.deepEqual((await roles.permissionsFor({ username: "lanhdao.bv", facility: "tram-y-te-y" })).permissions, [], "the role does not follow the account to another unit");
  assert.deepEqual((await roles.permissionsFor({ username: "ai.do", facility: "benh-vien-x" })).permissions, [], "another account holds nothing");
});

test("granting the same role twice keeps one record", async () => {
  const backend = fakeBackend();
  const roles = createRoleService({ junctura: backend });
  const first = await roles.grant(grantInput());
  const second = await roles.grant(grantInput());
  assert.equal(second.id, first.id);
  assert.equal(backend.records.size, 1);
});

test("revoking withdraws the permissions at once and keeps the record for the trail", async () => {
  const backend = fakeBackend();
  const roles = createRoleService({ junctura: backend });
  const grant = await roles.grant(grantInput());
  assert.equal((await roles.permissionsFor({ username: "lanhdao.bv", facility: "benh-vien-x" })).permissions.length, 1);
  const revoked = await roles.revoke({ id: grant.id, by: "quantri" });
  assert.equal(revoked.active, false);
  assert.deepEqual((await roles.permissionsFor({ username: "lanhdao.bv", facility: "benh-vien-x" })).permissions, []);
  assert.equal(backend.records.get(grant.id).data.revokedBy, "quantri");
  assert.deepEqual(await roles.listGrants(), [], "an inactive grant is no longer listed");
  assert.equal((await roles.revoke({ id: grant.id, by: "quantri" })).active, false, "revoking twice is harmless");
  await assert.rejects(roles.revoke({ id: randomUUID(), by: "quantri" }), error => error instanceof RoleError && error.status === 404);
});

test("a role can be granted again after it was revoked", async () => {
  const backend = fakeBackend();
  const roles = createRoleService({ junctura: backend });
  const first = await roles.grant(grantInput());
  await roles.revoke({ id: first.id, by: "quantri" });
  const again = await roles.grant(grantInput());
  assert.notEqual(again.id, first.id);
  assert.equal(again.active, true);
});

test("a grant needs a real login, a unit identifier, a known role and a granting account", async () => {
  const roles = createRoleService({ junctura: fakeBackend() });
  for (const over of [{ username: "" }, { username: "bad name" }, { unit: "Bad Unit" }, { role: "boss" }, { by: "" }, { username: 7 }]) {
    await assert.rejects(roles.grant(grantInput(over)), error => error instanceof RoleError && error.status === 400, JSON.stringify(over));
  }
});

test("when the grants cannot be read the account keeps working without extra permissions", async () => {
  const roles = createRoleService({ junctura: fakeBackend({ down: true }), admins: ["quantri"] });
  assert.deepEqual((await roles.permissionsFor({ username: "lanhdao.bv", facility: "benh-vien-x" })).permissions, []);
  assert.deepEqual((await roles.permissionsFor({ username: "quantri", facility: "so-y-te-x" })).permissions, ["roles.manage"], "the configured administrator stays able to repair grants");
  await assert.rejects(roles.listGrants(), error => error instanceof RoleError && error.status === 503);
});

test("a recent answer is reused and a new grant is seen at once", async () => {
  const backend = fakeBackend();
  let clock = 0;
  const roles = createRoleService({ junctura: backend, now: () => clock });
  await roles.permissionsFor({ username: "a", facility: "benh-vien-x" });
  const reads = () => backend.calls.filter(call => call.method === "GET" && call.path.includes("username")).length;
  await roles.permissionsFor({ username: "a", facility: "benh-vien-x" });
  assert.equal(reads(), 1, "the second call inside the window does not read again");
  await roles.grant(grantInput({ username: "a" }));
  assert.deepEqual((await roles.permissionsFor({ username: "a", facility: "benh-vien-x" })).permissions, ["notices.publish"]);
  clock = 60_000;
  await roles.permissionsFor({ username: "a", facility: "benh-vien-x" });
  assert.ok(reads() >= 3, "after the window the grants are read again");
});

test("grantOf refuses records that are not well formed grants", () => {
  const good = { id: randomUUID(), created_at: "2026-12-03T10:00:00Z", data: { username: "a", unit: "benh-vien-x", role: "publisher", active: true, grantedBy: "q" } };
  assert.equal(grantOf(good).role, "publisher");
  assert.equal(grantOf({ ...good, id: "x" }), null);
  assert.equal(grantOf({ ...good, data: { ...good.data, unit: "Bad" } }), null);
  assert.equal(grantOf({ ...good, data: { ...good.data, active: "yes" } }), null);
  assert.equal(grantOf(null), null);
});
