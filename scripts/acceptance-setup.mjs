// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Operator side of the real-stack acceptance run (issue #27). It runs against
// the disposable DX-OS worktree (`scripts/dev-stack.sh up` already done) and:
// one-time bootstrap: reuses the provisioned console admin/approver, creates a
// Workspace application client with browser sign-in and an enrolled service
// account, registers and approves it, and writes the portal env file;
// per pack: installs and selects the pack, patches the application deployment
// units, creates the package users and Directory memberships, assigns the app
// roles, writes the delegated/definition policy rows the pinned DX-OS has no
// public mutation route for, and seeds one notice through the receiver's
// delegated bearer. It never prints a secret and writes credentials only to
// the private path handed in by scripts/acceptance.sh.
import { randomBytes, randomUUID } from "node:crypto";
import { cp, mkdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { appToken, freshTotp, call, consoleToken, mergeDeploymentUnits, readJsonFile, totp, waitFor, writePrivateJson, writePublicJson } from "./acceptance-lib.mjs";
import { PACK_CONTRACT, selectContract } from "./acceptance-contract.mjs";
import { planPackInstall } from "./pack-install.mjs";
import {
  buildExecutablePlan,
  installPack,
  packContentHash,
  readLifecycleConfig,
  selectPackVersion,
} from "../server/pack-lifecycle.mjs";
import { readPack } from "../server/packs.mjs";

/** Browser redirect registered with the acceptance client; the script reads the code without a listener. */
export const REDIRECT_URI = "http://127.0.0.1:9876/callback";
export const PROVIDER_ORIGIN = "https://workspace-acceptance.invalid";
export const APP_CLIENT_PREFIX = "app-wsacc-";
export const AUDIT_PERMISSION = "audit.read";

export { PACK_CONTRACT };

const WS_NOTICES_SCHEMA = {
  schema: {
    type: "object",
    required: ["title", "body", "author", "pinned", "audienceKey"],
    properties: {
      title: { type: "string", minLength: 1, maxLength: 120 },
      body: { type: "string", minLength: 1, maxLength: 2000 },
      author: {
        type: "object",
        required: ["displayName", "unit"],
        properties: {
          displayName: { type: "string", minLength: 1, maxLength: 120 },
          unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
        },
      },
      pinned: { type: "boolean" },
      audienceKey: { type: "string", minLength: 3, maxLength: 135 },
    },
  },
  indexed: ["audienceKey", "pinned"],
  uniqueKey: null,
  searchable: ["title", "body"],
  sensitive: [],
};

const OPTIONS = {
  mode: { type: "string" },
  "run-id": { type: "string" },
  tenant: { type: "string", default: "production" },
  "base-url": { type: "string" },
  "state-dir": { type: "string" },
  "secret-dir": { type: "string" },
  "pack-name": { type: "string" },
  "pack-dir": { type: "string" },
  "sender-unit": { type: "string" },
  "receiver-unit": { type: "string" },
  "workflow-id": { type: "string" },
  "portal-env": { type: "string" },
  "portal-origin": { type: "string" },
  "dxos-dir": { type: "string" },
  help: { type: "boolean", default: false },
};

const fail = message => {
  throw new Error(message);
};

/** A password that is never published; the private users file carries it to the runner. */
const password = () => randomBytes(24).toString("base64url");

async function adminJson(admin, path, { method = "GET", body } = {}) {
  const response = await admin(path, body, method);
  const text = await response.text();
  if (!response.ok) throw new Error(`Keycloak ${method} ${path.split("?")[0]} failed (${response.status})`);
  return text ? JSON.parse(text) : null;
}

async function findUser(admin, username) {
  const users = await adminJson(admin, `users?${new URLSearchParams({ username, exact: "true" })}`);
  return users.find(user => user.username === username) ?? null;
}

/**
 * The Admin REST API has no operation to enroll an OTP credential on an
 * existing user, so acceptance never touches the provisioned admin accounts.
 * It copies the source admin's roles, groups and management permissions onto a
 * disposable account created together with its password and authenticator.
 */
async function createAcceptanceAdmin(stack, { tenant, args, source = "admin1" }) {
  const origin = await findUser(stack.admin, source);
  if (!origin) fail(`${source} is missing: run npm run env:provision -- --tenants production in the DX-OS worktree`);
  const groups = await adminJson(stack.admin, `users/${origin.id}/groups`);
  const mappings = await adminJson(stack.admin, `users/${origin.id}/role-mappings`);

  const username = `acc-admin-${randomBytes(6).toString("hex")}`;
  const value = password();
  const otpSecret = randomBytes(20).toString("base64url");
  const created = await stack.admin("users", {
    username,
    enabled: true,
    firstName: "Acceptance",
    lastName: "Admin",
    email: `${username}@example.invalid`,
    emailVerified: true,
    attributes: { tenant_id: [tenant] },
    credentials: [
      { type: "password", value, temporary: false },
      {
        type: "otp",
        userLabel: "Acceptance authenticator",
        secretData: JSON.stringify({ value: otpSecret }),
        credentialData: JSON.stringify({ subType: "totp", digits: 6, period: 30, algorithm: "HmacSHA1", counter: 0 }),
      },
    ],
  }, "POST");
  if (created.status !== 201) fail(`could not create the acceptance admin (${created.status})`);
  const id = created.headers.get("location").split("/").at(-1);
  await rememberCreatedAdmin(args, { id, username });

  for (const group of groups) await addUserToGroup(stack.admin, id, group.id);
  if (mappings.realmMappings?.length) {
    const mapped = await stack.admin(`users/${id}/role-mappings/realm`, mappings.realmMappings, "POST");
    if (mapped.status !== 204) fail(`could not copy the ${source} realm roles (${mapped.status})`);
  }
  for (const entry of Object.values(mappings.clientMappings ?? {})) {
    if (!entry?.mappings?.length) continue;
    const mapped = await stack.admin(`users/${id}/role-mappings/clients/${entry.id}`, entry.mappings, "POST");
    if (mapped.status !== 204) fail(`could not copy the ${source} ${entry.client} roles (${mapped.status})`);
  }
  const copied = await stack.sql(`INSERT INTO app_private.principals
    (tenant_id,issuer,subject,management_client,permissions,enabled)
    SELECT tenant_id,issuer,${stack.q(id)},management_client,permissions,enabled
    FROM app_private.principals
    WHERE tenant_id=${stack.q(tenant)} AND issuer=${stack.q(stack.issuer)} AND subject=${stack.q(origin.id)}
    ON CONFLICT (tenant_id,issuer,subject,management_client) DO UPDATE
      SET permissions=EXCLUDED.permissions,enabled=EXCLUDED.enabled
    RETURNING subject;`);
  if (!copied.split(/\r?\n/).includes(id)) fail(`could not copy the ${source} management permissions`);
  return { id, username, password: value, otpSecret };
}

async function rememberCreatedAdmin(args, user) {
  const path = join(args["secret-dir"], "created-users.json");
  let created = [];
  try {
    created = await readJsonFile(path);
  } catch { /* the first account of the run */ }
  created.push({ username: user.username, subject: user.id });
  await writePrivateJson(path, created);
}

async function cleanupAdmins({ stack, args }) {
  let created = [];
  try {
    created = await readJsonFile(join(args["secret-dir"], "created-users.json"));
  } catch {
    console.log("cleanup: no acceptance admins were created");
    return;
  }
  for (const entry of Array.isArray(created) ? created : []) {
    if (typeof entry?.username === "string") {
      const user = await findUser(stack.admin, entry.username);
      if (user) {
        const deleted = await stack.admin(`users/${user.id}`, undefined, "DELETE");
        if (deleted.status !== 204) fail(`could not delete ${entry.username} (${deleted.status})`);
        console.log(`cleanup: removed ${entry.username}`);
      } else {
        console.log(`cleanup: ${entry.username} is already gone`);
      }
    }
    if (typeof entry?.subject === "string") {
      try {
        await stack.sql(`DELETE FROM app_private.principals
          WHERE tenant_id=${stack.q(args.tenant)} AND issuer=${stack.q(stack.issuer)} AND subject=${stack.q(entry.subject)};`);
      } catch (error) {
        console.log(`cleanup: could not remove the ${entry.subject} management permissions (${error.message})`);
      }
    }
  }
}

async function templateMappers(admin, tenant) {
  const [template] = await adminJson(admin, `clients?clientId=tenant-a`);
  if (!template?.id) fail("the tenant-a OIDC client template is missing");
  const source = await adminJson(admin, `clients/${template.id}`);
  const mappers = structuredClone(source.protocolMappers ?? []);
  for (const mapper of mappers) delete mapper.id;
  const tenantClaim = mappers.find(mapper => mapper.name === "tenant");
  if (!tenantClaim) fail("the tenant client template has no tenant protocol mapper");
  tenantClaim.config["claim.value"] = tenant;
  return mappers;
}

async function realmRoles(admin, names) {
  return Promise.all(names.map(async name => {
    const role = await adminJson(admin, `roles/${encodeURIComponent(name)}`);
    if (!role?.id) fail(`realm role ${name} is missing`);
    return role;
  }));
}

async function addUserToGroup(admin, userId, groupId) {
  const response = await admin(`users/${userId}/groups/${groupId}`, undefined, "PUT");
  if (response.status !== 204) fail(`could not add user to the tenant group (${response.status})`);
}

async function ensureClient(stack, { clientId, tenant, redirectUri, portalOrigin }) {
  const existing = await adminJson(stack.admin, `clients?clientId=${encodeURIComponent(clientId)}`);
  if (existing.length) fail(`OIDC client ${clientId} already exists; use a new --run-id`);
  const mappers = await templateMappers(stack.admin, tenant);
  const created = await stack.admin("clients", {
    clientId,
    enabled: true,
    protocol: "openid-connect",
    publicClient: false,
    serviceAccountsEnabled: true,
    standardFlowEnabled: true,
    directAccessGrantsEnabled: false,
    redirectUris: [redirectUri, `${portalOrigin}/`],
    attributes: { "pkce.code.challenge.method": "S256" },
    protocolMappers: mappers,
  }, "POST");
  if (created.status !== 201) fail(`could not create the application client (${created.status})`);
  const clientUuid = created.headers.get("location").split("/").at(-1);
  const service = await adminJson(stack.admin, `clients/${clientUuid}/service-account-user`);
  await addUserToGroup(stack.admin, service.id, stack.group.id);
  const roles = await realmRoles(stack.admin, ["core-reader", "core-writer"]);
  const mapped = await stack.admin(`users/${service.id}/role-mappings/realm`, roles, "POST");
  if (mapped.status !== 204) fail(`could not assign the service account roles (${mapped.status})`);
  const secret = await adminJson(stack.admin, `clients/${clientUuid}/client-secret`);
  if (typeof secret.value !== "string" || !secret.value) fail("the application client secret is unavailable");
  return { clientUuid, serviceSubject: service.id, clientSecret: secret.value };
}

async function enrollApplication(stack, { clientId, tenant, owner, approver }) {
  const enrollment = await stack.sql(`INSERT INTO app_private.enrollments(tenant_id,issuer,oauth_client_id,owner_subject,provider_origin,resource_subject)
    VALUES(${stack.q(tenant)},${stack.q(stack.issuer)},${stack.q(clientId)},${stack.q(owner.subject)},${stack.q(PROVIDER_ORIGIN)},${stack.q(owner.serviceSubject)})
    ON CONFLICT (tenant_id,issuer,oauth_client_id) DO UPDATE SET
      owner_subject=EXCLUDED.owner_subject,provider_origin=EXCLUDED.provider_origin,resource_subject=EXCLUDED.resource_subject,enabled=true
    RETURNING oauth_client_id;`);
  if (enrollment.split("\n")[0] !== clientId) fail("the application enrollment row was not written");
  const ownerToken = await consoleToken(stack.issuer, owner.username, owner.password, await freshTotp(owner.otpSecret));
  const approverToken = await consoleToken(stack.issuer, approver.username, approver.password, await freshTotp(approver.otpSecret));
  const created = await call(stack.base, "/v1/applications", {
    method: "POST",
    token: ownerToken,
    expected: [201],
    body: { displayName: "Workspace acceptance", oauthClientId: clientId, providerOrigin: PROVIDER_ORIGIN },
  });
  const pending = created.value;
  const etag = created.response.headers.get("etag");
  if (!etag || typeof pending?.appId !== "string") fail("the application registration reply has no app id or ETag");
  const decision = await call(stack.base, "/v1/approvals", {
    method: "POST",
    token: approverToken,
    expected: [201],
    body: {
      resourceType: "application",
      resourceId: pending.appId,
      resourceDigest: pending.digest,
      resourceRevision: pending.revision,
      requesterSubject: owner.subject,
      requesterAppId: pending.appId,
      decision: "approve",
      expiresAt: new Date(Date.now() + 120_000).toISOString(),
    },
  });
  await call(stack.base, `/v1/applications/${encodeURIComponent(pending.appId)}/approve`, {
    method: "POST",
    token: approverToken,
    expected: [200],
    headers: { "If-Match": etag },
    body: { approvalId: decision.value.approvalId },
  });
  return pending.appId;
}

async function readApp(stack, appId, token) {
  const { response, value } = await call(stack.base, `/v1/applications/${encodeURIComponent(appId)}`, { token, expected: [200] });
  const etag = response.headers.get("etag");
  if (!etag) fail("the application has no ETag");
  return { app: value, etag };
}

async function patchDeploymentUnits(stack, appId, token, { ownerUnit, units }) {
  const { app, etag } = await readApp(stack, appId, token);
  // Keep units of earlier packs: DX-OS refuses to remove a unit that still has
  // assignments, and a deployment unit alone grants no user any access.
  const deploymentUnits = mergeDeploymentUnits(app.deploymentUnits, units);
  await call(stack.base, `/v1/applications/${encodeURIComponent(appId)}`, {
    method: "PATCH",
    token,
    expected: [200],
    headers: { "If-Match": etag },
    body: { displayName: "Workspace acceptance", ownerUnit, deploymentUnits },
  });
}

async function directoryPut(stack, token, path, body, expected = [200, 201]) {
  // The Directory answers 409 while an earlier write still reconciles with the
  // identity provider; the same PUT is idempotent, so it is retried briefly.
  for (let attempt = 1; ; attempt += 1) {
    const { response } = await call(stack.base, `/v1/directory/${path}`, { method: "PUT", token, expected: [...expected, 409], body });
    if (response.status !== 409) return;
    if (attempt >= 15) fail(`PUT /v1/directory/${path} stayed in conflict`);
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
}

async function ensureUser(stack, { username, tenant, roles, realmRoleNames }) {
  let user = await findUser(stack.admin, username);
  const value = password();
  if (!user) {
    const created = await stack.admin("users", {
      username,
      enabled: true,
      firstName: "Acceptance",
      lastName: username.slice(-12),
      email: `${username}@example.invalid`,
      emailVerified: true,
      attributes: { tenant_id: [tenant] },
      credentials: [{ type: "password", value, temporary: false }],
    }, "POST");
    if (created.status !== 201) fail(`could not create ${username} (${created.status})`);
    user = { id: created.headers.get("location").split("/").at(-1), username };
  } else {
    const reset = await stack.admin(`users/${user.id}/reset-password`, { type: "password", value, temporary: false }, "PUT");
    if (reset.status !== 204) fail(`could not reset ${username}`);
    const current = await adminJson(stack.admin, `users/${user.id}`);
    await adminJson(stack.admin, `users/${user.id}`, {
      method: "PUT",
      body: { ...current, enabled: true, attributes: { ...current.attributes, tenant_id: [tenant] } },
    });
  }
  await addUserToGroup(stack.admin, user.id, stack.group.id);
  const userRealmRoles = await realmRoles(stack.admin, realmRoleNames);
  const assigned = await stack.admin(`users/${user.id}/role-mappings/realm`, userRealmRoles, "POST");
  if (assigned.status !== 204) fail(`could not assign realm roles to ${username} (${assigned.status})`);
  return { id: user.id, username, password: value, roles };
}

async function assignApp(stack, appId, token, { unit, subject, role }) {
  const post = () => call(stack.base, `/v1/applications/${encodeURIComponent(appId)}/assignments`, {
    method: "POST",
    token,
    expected: [200, 409],
    body: { unit, targetType: "subject", target: subject, role },
  });
  let assignment;
  for (let attempt = 0; attempt < 30; attempt++) {
    const result = await post();
    if (result.response.status === 409) {
      await new Promise(resolve => setTimeout(resolve, 500));
      continue;
    }
    assignment = result.value;
    if (assignment?.synchronized === true) return assignment;
    break;
  }
  if (!assignment) fail(`could not assign ${role} in ${unit}`);
  await waitFor("application assignment synchronization", async () => {
    const listed = await call(stack.base, `/v1/applications/${encodeURIComponent(appId)}/assignments`, { token, expected: [200] });
    const match = listed.value?.items?.find(item => item.unit === unit && item.targetType === "subject"
      && item.target === subject && item.role === role);
    return match?.synchronized === true ? match : null;
  }, { timeoutMs: 60_000 });
  return assignment;
}

async function putAuditPrincipal(stack, { tenant, subject, clientId }) {
  const inserted = await stack.sql(`INSERT INTO app_private.principals(tenant_id,issuer,subject,management_client,permissions,enabled)
    VALUES(${stack.q(tenant)},${stack.q(stack.issuer)},${stack.q(subject)},${stack.q(clientId)},ARRAY[${stack.q(AUDIT_PERMISSION)}]::text[],true)
    ON CONFLICT (tenant_id,issuer,subject,management_client) DO UPDATE
      SET permissions=EXCLUDED.permissions,enabled=true
    RETURNING subject;`);
  if (inserted.split("\n")[0] !== subject) fail("the audit principal row was not written");
}

function valueForField(field, runId) {
  if (field.type === "select") return field.options?.[0] ?? null;
  if (field.type === "number") return 1;
  if (field.type === "date") return new Date().toISOString().slice(0, 10);
  if (field.type === "file") return undefined;
  return `Nghiệm thu ${field.id} ${runId}`;
}

function formValues(fields, runId) {
  const values = {};
  for (const field of fields ?? []) {
    const value = valueForField(field, runId);
    if (value !== undefined) values[field.id] = value;
  }
  return values;
}

function decisionFor(step, accepted) {
  return (step.decisions ?? []).find(decision => accepted.includes(decision.outcome)) ?? null;
}

export function deriveScenario(pack, { runId, packName, senderUnit, receiverUnit, workflowId }) {
  const { contract, workflow, sender, receiver } = selectContract(pack, { packName, senderUnit, receiverUnit, workflowId });

  const userKeys = new Map();
  const userPlan = [];
  const ensure = (unit, group, role, kind) => {
    const key = `${unit}/${group}`;
    if (!userKeys.has(key)) {
      const entry = { key, kind, unit, group, role, username: `wsacc-${packName}-${runId}-${userPlan.length + 1}`, roles: [role] };
      userKeys.set(key, entry);
      userPlan.push(entry);
    }
    return userKeys.get(key).key;
  };

  const senderKey = ensure(sender.id, workflow.open.role, "sender", "editor");
  const steps = [];
  for (const step of workflow.steps) {
    const routedToReceiver = step.unitTypes.includes(receiver.unitType);
    const unit = routedToReceiver ? receiver : sender;
    const key = ensure(unit.id, step.role, `step:${step.id}`, "editor");
    const happy = decisionFor(step, ["approve"]) ?? decisionFor(step, ["forward", "request-info", "reject"]);
    if (!happy) fail(`step ${step.id} has no decision`);
    steps.push({
      stepKey: step.id,
      username: key,
      unit: unit.id,
      group: step.role,
      decision: happy.id,
      ...(happy.requiresReason ? { reason: `Lý do nghiệm thu ${step.id} ${runId}` } : {}),
      form: formValues(step.form?.fields, runId),
    });
  }
  const reasonCandidates = [];
  for (const step of workflow.steps) {
    for (const decision of step.decisions ?? []) {
      if (decision.requiresReason === true) reasonCandidates.push({ step, decision });
    }
  }
  if (reasonCandidates.length === 0) fail("the workflow has no decision that requires a reason");
  const reasoned = reasonCandidates.find(candidate => candidate.decision.outcome !== "reject") ?? reasonCandidates[0];
  const reasonedRoutedToReceiver = reasoned.step.unitTypes.includes(receiver.unitType);
  const reasonedUnit = reasonedRoutedToReceiver ? receiver : sender;
  const reasonedKey = ensure(reasonedUnit.id, reasoned.step.role, `reason:${reasoned.step.id}`, "editor");

  let publisherKey = null;
  if (contract.publisher) {
    for (const group of contract.publisher.groups) {
      if (group === "ban-tin") continue;
      ensure(contract.publisher.unit, group, "publisher", "editor");
    }
    publisherKey = ensure(contract.publisher.unit, "ban-tin", "publisher", "editor");
  }

  const openInput = formValues(workflow.open.form?.fields, runId);
  const firstReceiverStep = steps.find(step => step.unit === receiver.id);
  if (!firstReceiverStep) fail(`no workflow step routes to the receiver unit ${receiver.id}; the receiver would never see the case`);
  return {
    contract,
    workflow: {
      id: workflow.id,
      name: workflow.name,
      recordType: workflow.recordType,
      openRole: workflow.open.role,
      steps: workflow.steps.map(step => ({ id: step.id, role: step.role, unitTypes: step.unitTypes })),
    },
    sender: { unit: sender.id, group: workflow.open.role, username: senderKey },
    receiver: {
      unit: receiver.id,
      group: firstReceiverStep?.group ?? null,
      username: firstReceiverStep?.username ?? null,
    },
    steps,
    open: {
      recordType: workflow.recordType,
      receiverUnit: receiver.id,
      subject: `Hồ sơ nghiệm thu ${packName} ${runId}`,
      input: openInput,
    },
    reasoned: {
      stepKey: reasoned.step.id,
      username: reasonedKey,
      decision: reasoned.decision.id,
      reason: `Lý do nghiệm thu ${reasoned.step.id} ${runId}`,
      form: formValues(reasoned.step.form?.fields, runId),
    },
    publisher: contract.publisher ? { ...contract.publisher, username: publisherKey } : null,
    users: userPlan,
  };
}

async function installAndSelect({ stack, tenant, packDir, config }) {
  const read = await readPack(packDir);
  if (!read.ok) fail(`the mounted pack is not readable: ${read.errors.map(error => error.code).join(", ")}`);
  const planned = await planPackInstall(packDir);
  if (!planned.ok) fail(`the pack plan failed: ${planned.errors.map(error => error.code).join(", ")}`);
  const executable = buildExecutablePlan({ plan: planned, pack: read.pack, tenant });
  await installPack({
    plan: executable.plan,
    config,
    log: message => console.log(`  pack: ${message}`),
  });
  const packId = read.pack.manifest.id;
  const version = read.pack.manifest.version;
  const contentHash = packContentHash(read.pack);
  await selectPackVersion({
    packId,
    version,
    contentHash,
    config,
    log: message => console.log(`  select: ${message}`),
  });
  return { pack: read.pack, contentHash };
}

async function createAppAndEnrollment({ stack, tenant, args }) {
  const clientId = `${APP_CLIENT_PREFIX}${args["run-id"].toLowerCase()}`;
  const owner = await createAcceptanceAdmin(stack, { tenant, args });
  // The approval command refuses the owner as approver, so keep a second disposable subject.
  const approver = await createAcceptanceAdmin(stack, { tenant, args });
  const client = await ensureClient(stack, {
    clientId,
    tenant,
    redirectUri: REDIRECT_URI,
    portalOrigin: args["portal-origin"],
  });
  const appId = await enrollApplication(stack, {
    clientId,
    tenant,
    owner: { ...owner, subject: owner.id, serviceSubject: client.serviceSubject },
    approver,
  });
  const portalEnv = args["portal-env"];
  const base = stack.base.replace(/\/+$/, "");
  const lines = [
    `JUNCTURA_URL=${base}`,
    `JUNCTURA_APP_CLIENT_ID=${clientId}`,
    `JUNCTURA_APP_CLIENT_SECRET=${client.clientSecret}`,
    `JUNCTURA_TENANT=${tenant}`,
    `OIDC_ISSUER=${stack.issuer}`,
    `OIDC_KEYS_URL=${stack.issuer}`,
    "OIDC_PORTAL_MODE=same-client",
    `OIDC_PORTAL_ORIGIN=${args["portal-origin"]}`,
    `OIDC_PORTAL_REDIRECT_URI=${args["portal-origin"]}/`,
    "",
  ];
  await mkdir(join(args["secret-dir"]), { recursive: true, mode: 0o700 });
  const { writeFile, chmod } = await import("node:fs/promises");
  await writeFile(portalEnv, lines.join("\n"), { mode: 0o600 });
  await chmod(portalEnv, 0o600);
  const publicConfig = {
    juncturaUrl: "",
    issuer: stack.issuer,
    clientId,
    oidcMode: "same-client",
  };
  await writeFile(join(args["secret-dir"], "config.json"), `${JSON.stringify(publicConfig, null, 2)}\n`, { mode: 0o644 });
  const bootstrap = {
    tenant,
    baseUrl: stack.base,
    issuer: stack.issuer,
    clientId,
    appId,
    redirectUri: REDIRECT_URI,
    providerOrigin: PROVIDER_ORIGIN,
    operator: owner.username,
    approver: approver.username,
  };
  await writePublicJson(join(args["state-dir"], "bootstrap.json"), bootstrap);
  await writePrivateJson(join(args["secret-dir"], "bootstrap.secret.json"), {
    appClientSecret: client.clientSecret,
    operators: {
      [owner.username]: { password: owner.password, otpSecret: owner.otpSecret },
      [approver.username]: { password: approver.password, otpSecret: approver.otpSecret },
    },
  });
  console.log(`bootstrap: application ${appId} is active; portal env written`);
  return bootstrap;
}

async function setupPack({ stack, tenant, args }) {
  const bootstrap = await readJsonFile(join(args["state-dir"], "bootstrap.json"));
  const secret = await readJsonFile(join(args["secret-dir"], "bootstrap.secret.json"));
  const operator = secret.operators[bootstrap.operator];
  let operatorToken = await consoleToken(stack.issuer, bootstrap.operator, operator.password, await freshTotp(operator.otpSecret));
  const refreshOperator = async () => consoleToken(stack.issuer, bootstrap.operator, operator.password, await freshTotp(operator.otpSecret));
  const config = readLifecycleConfig({
    JUNCTURA_URL: stack.base,
    JUNCTURA_TENANT: tenant,
    JUNCTURA_APP_CLIENT_ID: bootstrap.clientId,
    JUNCTURA_APP_CLIENT_SECRET: secret.appClientSecret,
    JUNCTURA_OPERATOR_TOKEN: operatorToken,
  });
  const { pack, contentHash } = await installAndSelect({ stack, tenant, packDir: args["pack-dir"], config });
  operatorToken = await refreshOperator();
  const definitions = await call(stack.base, "/v1/workflows/definitions", { token: operatorToken, expected: [200] });
  const scenario = deriveScenario(pack, {
    runId: args["run-id"],
    packName: pack.manifest.id,
    senderUnit: args["sender-unit"],
    receiverUnit: args["receiver-unit"],
    workflowId: args["workflow-id"],
  });
  const contract = scenario.contract;
  const definition = definitions.value.items.find(item => item.key === contract.workflowId);
  if (!definition) fail(`the installed definitions do not carry ${contract.workflowId}`);
  const units = (pack.units.units ?? []).map(unit => unit.id);
  await patchDeploymentUnits(stack, bootstrap.appId, operatorToken, {
    ownerUnit: contract.senderUnit,
    units,
  });
  if (contract.publisher) {
    await directoryPut(stack, operatorToken, `units/${contract.publisher.unit}/groups/ban-tin`, { name: "Bảng tin" }, [200, 201]);
  }
  const users = new Map();
  const realmRoleNames = ["core-reader", "core-writer"];
  const userSecrets = {};
  for (const planned of scenario.users) {
    const user = await ensureUser(stack, {
      username: planned.username,
      tenant,
      roles: planned.roles,
      realmRoleNames,
    });
    await directoryPut(stack, operatorToken, `units/${planned.unit}/members/${user.id}`, { groups: [planned.group] });
    await assignApp(stack, bootstrap.appId, operatorToken, {
      unit: planned.unit,
      subject: user.id,
      role: planned.kind === "viewer" ? "viewer" : "editor",
    });
    users.set(planned.key, { ...user, subject: user.id, unit: planned.unit, group: planned.group });
    userSecrets[planned.username] = { password: user.password, unit: planned.unit, group: planned.group, roles: planned.roles };
    console.log(`  user ${planned.username} ready in ${planned.unit}/${planned.group}`);
  }
  const auditor = users.get(scenario.steps[0].username);
  await putAuditPrincipal(stack, { tenant, subject: auditor.id, clientId: bootstrap.clientId });
  const policyUsers = scenario.steps.map(step => ({ ...step, user: users.get(step.username) }));
  for (const step of policyUsers) {
    if (!step.user) fail(`the step user ${step.username} is missing`);
  }

  const definitionId = definition.id;
  const defaultUnit = contract.receiverUnit;
  const allowedUnits = [...new Set([contract.senderUnit, contract.receiverUnit, ...units])];
  await stack.sql(`INSERT INTO app_private.workflow_definition_policies(tenant_id,definition_id,default_unit,allowed_units)
    VALUES(${stack.q(tenant)},${stack.q(definitionId)},${stack.q(defaultUnit)},ARRAY[${allowedUnits.map(stack.q).join(",")}]::text[])
    ON CONFLICT (tenant_id,definition_id) DO UPDATE SET default_unit=EXCLUDED.default_unit,allowed_units=EXCLUDED.allowed_units;`);
  await stack.sql(`INSERT INTO app_private.workflow_delegated_policies
    (tenant_id,app_id,oauth_client_id,definition_id,sender_unit,sender_group,default_unit,allowed_units)
    VALUES(${stack.q(tenant)},${stack.q(bootstrap.appId)},${stack.q(bootstrap.clientId)},${stack.q(definitionId)},
      ${stack.q(contract.senderUnit)},${stack.q(scenario.workflow.openRole)},${stack.q(defaultUnit)},
      ARRAY[${allowedUnits.map(stack.q).join(",")}]::text[])
    ON CONFLICT (tenant_id,app_id,definition_id,sender_unit) DO UPDATE
      SET sender_group=EXCLUDED.sender_group,default_unit=EXCLUDED.default_unit,allowed_units=EXCLUDED.allowed_units,
          updated_at=clock_timestamp();`);

  const serviceToken = await clientCredentials(stack.issuer, { clientId: bootstrap.clientId, clientSecret: secret.appClientSecret });
  const receiverUser = users.get(scenario.receiver.username);
  if (!receiverUser) fail("the receiving participant is missing");
  const noticeId = await seedNotice(stack, {
    serviceToken,
    app: { clientId: bootstrap.clientId, clientSecret: secret.appClientSecret, redirectUri: REDIRECT_URI },
    user: { username: receiverUser.username, password: receiverUser.password },
    pack,
    runId: args["run-id"],
    authorUnit: receiverUser.unit,
    audience: { kind: "all" },
  });

  const state = {
    runId: args["run-id"],
    tenant,
    baseUrl: stack.base,
    issuer: stack.issuer,
    portalOrigin: args["portal-origin"],
    app: { appId: bootstrap.appId, clientId: bootstrap.clientId, redirectUri: REDIRECT_URI },
    pack: {
      id: pack.manifest.id,
      version: pack.manifest.version,
      contentHash,
      dir: args["pack-dir"],
      definitionId,
      workflowId: contract.workflowId,
    },
    scenario,
    seededNoticeId: noticeId,
    users: Object.fromEntries([...users.entries()].map(([key, user]) => [key, {
      username: user.username,
      subject: user.subject,
      unit: user.unit,
      group: user.group,
      roles: user.roles,
    }])),
    steps: scenario.steps.map(step => ({
      ...step,
      username: step.username,
      usernameOf: step.username,
      subject: users.get(step.username).subject,
    })),
    reasoned: { ...scenario.reasoned, subject: users.get(scenario.reasoned.username).subject },
    publisher: scenario.publisher ? { ...scenario.publisher, subject: users.get(scenario.publisher.username).subject } : null,
    generatedAt: new Date().toISOString(),
  };
  await writePublicJson(join(args["state-dir"], `state-${pack.manifest.id}.json`), state);
  await writePrivateJson(join(args["secret-dir"], `users-${pack.manifest.id}.json`), userSecrets);
  await writePrivateJson(join(args["secret-dir"], `app-${pack.manifest.id}.json`), {
    clientId: bootstrap.clientId,
    clientSecret: secret.appClientSecret,
    redirectUri: REDIRECT_URI,
  });
  console.log(`pack ${pack.manifest.id} ${pack.manifest.version}: ready (definition ${definitionId})`);
  return state;
}

async function bumpPack({ stack, tenant, args }) {
  const bootstrap = await readJsonFile(join(args["state-dir"], "bootstrap.json"));
  const secret = await readJsonFile(join(args["secret-dir"], "bootstrap.secret.json"));
  const previous = await readJsonFile(join(args["state-dir"], `state-${args["pack-name"]}.json`));
  const operator = secret.operators[bootstrap.operator];
  const operatorToken = await consoleToken(stack.issuer, bootstrap.operator, operator.password, await freshTotp(operator.otpSecret));
  const [major, minor, patch] = previous.pack.version.split("-", 1)[0].split(".").map(Number);
  const nextVersion = `${major}.${minor}.${patch + 1}`;
  const target = join(args["state-dir"], "packs", `${previous.pack.id}-${nextVersion}`);
  await cp(args["pack-dir"], target, { recursive: true });
  const { readFile, writeFile } = await import("node:fs/promises");
  const manifestPath = join(target, "pack.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.version = nextVersion;
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const config = readLifecycleConfig({
    JUNCTURA_URL: stack.base,
    JUNCTURA_TENANT: tenant,
    JUNCTURA_APP_CLIENT_ID: bootstrap.clientId,
    JUNCTURA_APP_CLIENT_SECRET: secret.appClientSecret,
    JUNCTURA_OPERATOR_TOKEN: operatorToken,
  });
  const { pack, contentHash } = await installAndSelect({ stack, tenant, packDir: target, config });
  // A bump keeps the existing scenario and its users, so an override may only
  // repeat the units the first run already recorded; changing them here would
  // leave the saved state pointing at units the run never provisioned.
  if (args["sender-unit"] || args["receiver-unit"] || args["workflow-id"]) {
    const selected = selectContract(pack, {
      packName: pack.manifest.id,
      senderUnit: args["sender-unit"],
      receiverUnit: args["receiver-unit"],
      workflowId: args["workflow-id"],
    });
    const previousContract = previous.scenario?.contract;
    if (!previousContract) fail("the saved state has no acceptance contract to compare the bump overrides with");
    for (const field of ["workflowId", "recordType", "senderUnit", "receiverUnit"]) {
      if (selected.contract[field] !== previousContract[field]) {
        fail(`bump override ${field}=${selected.contract[field]} does not match the provisioned ${previousContract[field]}; bump keeps the first run's scenario`);
      }
    }
  }
  const refreshedOperator = await consoleToken(stack.issuer, bootstrap.operator, operator.password, await freshTotp(operator.otpSecret));
  const definitions = await call(stack.base, "/v1/workflows/definitions", { token: refreshedOperator, expected: [200] });
  const definition = definitions.value.items.find(item => item.key === previous.pack.workflowId);
  if (!definition) fail(`the installed definitions do not carry ${previous.pack.workflowId}`);
  const state = {
    ...previous,
    pack: { ...previous.pack, version: pack.manifest.version, contentHash, dir: target, definitionId: definition.id },
    previousVersion: previous.pack.version,
    bumpedAt: new Date().toISOString(),
  };
  await writePublicJson(join(args["state-dir"], `state-${args["pack-name"]}-bump.json`), state);
  console.log(`pack ${pack.manifest.id} bumped to ${pack.manifest.version} and selected`);
  return state;
}

async function clientCredentials(issuer, { clientId, clientSecret }) {
  const response = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId, client_secret: clientSecret }),
    signal: AbortSignal.timeout(30_000),
  });
  const value = await callJson(response, "Application client-credentials grant");
  if (typeof value?.access_token !== "string" || !value.access_token) fail("the application token is missing");
  return value.access_token;
}

async function callJson(response, label) {
  const text = await response.text();
  if (!response.ok) fail(`${label} failed (${response.status})`);
  try {
    return JSON.parse(text);
  } catch {
    fail(`${label} returned no JSON`);
  }
}

async function seedNotice(stack, { serviceToken, app, user, pack, runId, authorUnit, audience }) {
  await call(stack.base, "/v2/data-schemas/ws_notices", { method: "PUT", token: serviceToken, expected: [200, 201], body: WS_NOTICES_SCHEMA });
  const sourceToken = await appToken(stack.issuer, {
    clientId: app.clientId,
    clientSecret: app.clientSecret,
    username: user.username,
    password: user.password,
    redirectUri: app.redirectUri,
  });
  const exchanged = await call(stack.base, "/v1/token-exchange", {
    method: "POST",
    token: serviceToken,
    expected: [200],
    body: { subjectToken: sourceToken },
  });
  const delegated = exchanged.value?.access_token;
  if (typeof delegated !== "string" || !delegated) fail("the notice seed could not obtain a delegated bearer");
  const audienceKey = audience.kind === "all" ? "all" : `unit/${audience.unit}`;
  const created = await call(stack.base, "/v2/data/ws_notices", {
    method: "POST",
    token: delegated,
    expected: [201],
    headers: { "Idempotency-Key": randomUUID() },
    body: {
      data: {
        title: `Nghiệm thu ${pack.manifest.id} ${runId}`,
        body: `Dữ liệu nghiệm thu thật cho gói ${pack.manifest.name} trên stack tạm.`,
        author: { displayName: "Điều phối nghiệm thu", unit: authorUnit },
        pinned: false,
        audienceKey,
      },
    },
  });
  if (typeof created.value?.id !== "string") fail("the seeded notice has no id");
  return created.value.id;
}

export async function main(argv = process.argv.slice(2), { env = process.env } = {}) {
  const { values } = parseArgs({ args: argv, options: OPTIONS });
  if (values.help) {
    console.log("Usage: node --env-file=.env scripts/acceptance-setup.mjs --mode bootstrap|pack|bump|cleanup ...");
    console.log("  --sender-unit ID --receiver-unit ID --workflow-id KEY override the per-pack sample contract (pack/bump modes)");
    return 0;
  }
  for (const required of ["mode", "run-id", "state-dir", "secret-dir", "pack-dir", "portal-env", "portal-origin", "dxos-dir"]) {
    if (!values[required]) fail(`--${required} is required`);
  }
  if (values.tenant !== "production" && values.tenant !== "demo") {
    fail("--tenant must be production or demo for the provisioned demo accounts");
  }
  if (!/^[A-Za-z0-9-]{1,32}$/.test(values["run-id"] ?? "")) fail("--run-id must be 1-32 letters, digits or hyphens");
  if (["pack", "bump"].includes(values.mode) && !values["pack-name"]) fail("--pack-name is required for pack and bump modes");
  const dxos = values["dxos-dir"];
  const helpers = await import(pathToFileURL(join(dxos, "scripts", "lib", "demo-stack.mjs")).href);
  const base = values["base-url"] ?? env.PUBLIC_URL ?? `http://127.0.0.1:8080`;
  const stack = await helpers.connectDemoStack({ tenant: values.tenant, base });
  stack.q = helpers.q;
  if (values.mode === "bootstrap") {
    await createAppAndEnrollment({ stack, tenant: values.tenant, args: values });
  } else if (values.mode === "pack") {
    await setupPack({ stack, tenant: values.tenant, args: values });
  } else if (values.mode === "bump") {
    await bumpPack({ stack, tenant: values.tenant, args: values });
  } else if (values.mode === "cleanup") {
    await cleanupAdmins({ stack, args: values });
  } else {
    fail(`unknown mode ${values.mode}`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const code = await main();
    process.exitCode = code;
  } catch (error) {
    console.error(`acceptance setup: ${error.message}`);
    process.exitCode = 1;
  }
}
