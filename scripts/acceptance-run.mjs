// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// User-level acceptance of the Workspace portal on the disposable real stack
// (issue #27). The script drives the same HTTP routes the portal UI uses, with
// per-user OIDC tokens from the acceptance application client: open a
// cross-unit case, see it and process every step at the receiving/sending
// units, record a decision with a reason, notes and a scanned attachment,
// today's tasks, the notice board, the unit document library with a
// read-only share, unified search, the operations aggregate against the case
// list, and the audit chain. A second invocation can compare the same data
// after the portal containers are recreated or the selected pack version is
// bumped. It never prints a token or password.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { call, randomUUID, readJsonFile, sessionFor, waitFor, writePrivateJson, writePublicJson } from "./acceptance-lib.mjs";
import { operationKey } from "../server/pack-lifecycle.mjs";

const OPTIONS = {
  phase: { type: "string", default: "full" },
  base: { type: "string" },
  state: { type: "string" },
  users: { type: "string" },
  session: { type: "string" },
  evidence: { type: "string" },
  label: { type: "string" },
  help: { type: "boolean", default: false },
};

const PDF = Buffer.from("%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Count 0>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n", "utf8");

class Portal {
  constructor(base, issuer, app, users) {
    this.base = base;
    this.issuer = issuer;
    this.app = app;
    this.users = users;
    this.sessions = new Map();
  }

  session(key) {
    const user = this.users[key];
    if (!user) throw new Error(`no acceptance user for ${key}`);
    if (!this.sessions.has(key)) {
      this.sessions.set(key, sessionFor({
        issuer: this.issuer,
        clientId: this.app.clientId,
        clientSecret: this.app.clientSecret,
        redirectUri: this.app.redirectUri,
        username: user.username,
        password: user.password,
      }));
    }
    return this.sessions.get(key);
  }

  async raw(key, path, init = {}) {
    const session = this.session(key);
    const send = async () => fetch(new URL(path, this.base), {
      ...init,
      redirect: "error",
      headers: {
        ...(init.body instanceof FormData || init.body instanceof Uint8Array ? {} : init.body === undefined ? {} : { "content-type": "application/json" }),
        authorization: `Bearer ${await session.token()}`,
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(120_000),
    });
    let response = await send();
    if (response.status === 401) {
      session.clear();
      response = await send();
    }
    return response;
  }

  async json(key, path, { method = "GET", body, headers = {}, expected = [200] } = {}) {
    const response = await this.raw(key, path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      headers,
    });
    const text = await response.text();
    if (!expected.includes(response.status)) {
      let code = "";
      try {
        const parsed = JSON.parse(text);
        code = typeof parsed?.error === "string" ? ` ${parsed.error}` : "";
      } catch { /* optional error body */ }
      throw new Error(`${method} ${new URL(path, this.base).pathname}: HTTP ${response.status}${code}`);
    }
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${method} ${new URL(path, this.base).pathname}: non-JSON response`);
    }
  }

  async bytes(key, path, expected = [200]) {
    const response = await this.raw(key, path);
    if (!expected.includes(response.status)) throw new Error(`GET ${path}: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }

  async upload(key, path, fields, { method = "POST", expected = [201], headers = {} } = {}) {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) {
      if (value && typeof value === "object" && value.bytes) {
        form.append(name, new Blob([value.bytes], { type: value.type }), value.name);
      } else if (value !== undefined) {
        form.append(name, String(value));
      }
    }
    const response = await this.raw(key, path, { method, body: form, headers });
    const text = await response.text();
    if (!expected.includes(response.status)) {
      let code = "";
      try {
        const parsed = JSON.parse(text);
        code = typeof parsed?.error === "string" ? ` ${parsed.error}` : "";
      } catch { /* optional error body */ }
      throw new Error(`${method} ${new URL(path, this.base).pathname}: HTTP ${response.status}${code}`);
    }
    return text ? JSON.parse(text) : null;
  }
}

function userSecrets(state, secrets) {
  const byUsername = new Map(Object.entries(secrets).map(([username, value]) => [username, value]));
  const users = {};
  for (const [key, user] of Object.entries(state.users)) {
    const secret = byUsername.get(user.username);
    if (!secret) throw new Error(`the private users file does not describe ${user.username}`);
    users[key] = { ...user, password: secret.password };
  }
  return users;
}

async function entries(client, key, path, { limit = 100 } = {}) {
  const items = [];
  let cursor = null;
  for (let page = 0; page < 30; page++) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    const value = await client.json(key, `${path}${path.includes("?") ? "&" : "?"}${query}`);
    if (!Array.isArray(value?.items)) throw new Error(`${path}: no item array`);
    items.push(...value.items);
    cursor = value.nextCursor;
    if (!cursor) return items;
  }
  throw new Error(`${path}: more than 30 pages`);
}

class Report {
  constructor(label) {
    this.label = label;
    this.checks = [];
    this.startedAt = new Date().toISOString();
  }

  async check(name, run, { required = true } = {}) {
    const start = Date.now();
    try {
      const detail = await run();
      const check = { check: name, outcome: "PASS", detail: typeof detail === "string" ? detail : JSON.stringify(detail ?? null), ms: Date.now() - start };
      this.checks.push(check);
      console.log(`PASS  ${name}${check.detail && check.detail !== "null" ? ` — ${check.detail}` : ""}`);
      return detail;
    } catch (error) {
      const check = { check: name, outcome: "FAIL", detail: error.message, ms: Date.now() - start };
      this.checks.push(check);
      console.log(`FAIL  ${name} — ${error.message}`);
      if (required) {
        error.report = this;
        throw error;
      }
      return undefined;
    }
  }

  skip(name, reason) {
    this.checks.push({ check: name, outcome: "SKIP", detail: reason, ms: 0 });
    console.log(`SKIP  ${name} — ${reason}`);
  }

  async write(evidenceDir, filename) {
    const body = {
      label: this.label,
      startedAt: this.startedAt,
      finishedAt: new Date().toISOString(),
      checks: this.checks,
    };
    await mkdir(evidenceDir, { recursive: true });
    await writePublicJson(join(evidenceDir, `${filename}.json`), body);
    const lines = [
      `### ${this.label}`,
      "",
      "| Kiểm tra | Kết quả | Chi tiết | Thời gian |",
      "| --- | --- | --- | --- |",
      ...this.checks.map(check => `| ${check.check.replaceAll("|", "\\|")} | ${check.outcome} | ${String(check.detail).replaceAll("|", "\\|").slice(0, 300)} | ${check.ms} ms |`),
      "",
    ];
    await writeFile(join(evidenceDir, `${filename}.md`), lines.join("\n"));
    return body;
  }
}

async function openCase(client, state, extra = {}) {
  const sender = state.scenario.sender.username;
  const key = extra.key ?? randomUUID();
  const body = {
    recordType: state.scenario.open.recordType,
    receiverUnit: state.scenario.open.receiverUnit,
    subject: extra.subject ?? `${state.scenario.open.subject} ${key.slice(0, 8)}`,
    input: { ...state.scenario.open.input, ...(extra.input ?? {}) },
  };
  const created = await client.json(sender, "/api/cases", {
    method: "POST",
    body,
    headers: { "Idempotency-Key": key },
    expected: [201],
  });
  const replay = await client.json(sender, "/api/cases", {
    method: "POST",
    body,
    headers: { "Idempotency-Key": key },
    expected: [201],
  });
  if (created.caseId !== replay.caseId || created.executionId !== replay.executionId) {
    throw new Error("the same case key did not replay the original receipt");
  }
  return { caseId: created.caseId, executionId: created.executionId, key, subject: body.subject };
}

async function taskFor(client, key, executionId, stepKey, { caseId = null, timeoutMs = 90_000 } = {}) {
  return waitFor(`task ${stepKey} at ${key}`, async () => {
    const page = await client.json(key, "/api/tasks?limit=100");
    const task = page?.items?.find(item => item.executionId === executionId && item.stepKey === stepKey);
    if (!task) return null;
    return caseId === null || task.caseId === caseId ? task : null;
  }, { timeoutMs, intervalMs: 750 });
}

async function completeTask(client, key, task, { decision, reason, form }, keyId = randomUUID()) {
  const body = {
    taskRef: task.taskRef,
    decision,
    ...(reason ? { reason } : {}),
    ...(form && Object.keys(form).length ? { form } : {}),
  };
  const receipt = await client.json(key, `/api/tasks/${encodeURIComponent(task.taskId)}/complete`, {
    method: "POST",
    body,
    headers: { "Idempotency-Key": keyId },
    expected: [202],
  });
  if (receipt?.taskId !== task.taskId || receipt?.completionStatus !== "pending") throw new Error("the completion receipt is malformed");
  return keyId;
}

async function caseOptions(client, state) {
  const value = await client.json(state.scenario.sender.username, "/api/cases/options");
  if (value?.senderUnit?.id !== state.scenario.sender.unit) throw new Error("the sender unit does not match the scenario");
  const workflow = value?.workflows?.find(item => item.id === state.pack.workflowId);
  if (!workflow) throw new Error(`workflow ${state.pack.workflowId} is not openable`);
  if (!workflow.receiverUnits?.some(unit => unit.id === state.scenario.open.receiverUnit)) {
    throw new Error(`receiver ${state.scenario.open.receiverUnit} is not offered`);
  }
  if (workflow.recordType !== state.scenario.open.recordType) throw new Error("record type mapping changed");
  return workflow;
}

/** Prepare one synthetic case per pending step using the same routes as the desk. */
export async function seedDemoCases(client, state, label) {
  if (state.pack.id !== "health" || state.pack.workflowId !== "chuyentuyen" || state.steps.length !== 3) {
    throw new Error("demo seed requires the Health referral scenario with three steps");
  }
  await caseOptions(client, state);
  const { sender, open } = state.scenario;
  const listed = await entries(client, sender.username, `/api/cases?recordType=${encodeURIComponent(open.recordType)}`);
  const existing = new Map(listed.filter(item => item.senderUnit === sender.unit && item.receiverUnit === open.receiverUnit)
    .map(item => [item.subject, item]));
  const cases = [];

  for (const [targetIndex, target] of state.steps.entries()) {
    for (let attempt = 1; ; attempt++) {
      const subject = `DEMO ${label} ${target.stepKey} ${attempt}`;
      const key = operationKey(JSON.stringify([state.tenant, state.pack.id, sender.unit, open.receiverUnit, subject]));
      const opened = existing.get(subject) ?? await openCase(client, state, { subject, key });
      const detailPath = `/api/cases/${encodeURIComponent(opened.caseId)}`;
      if ((await client.json(sender.username, detailPath)).status !== "running") continue;
      for (const [index, step] of state.steps.slice(0, targetIndex + 1).entries()) {
        const position = await waitFor(`demo ${step.stepKey}`, async () => {
          const history = await client.json(sender.username, `${detailPath}/history?limit=100`);
          if (history.items.some(item => item.stepKey === step.stepKey)) return { passed: true };
          const tasks = await entries(client, step.username, "/api/tasks");
          const task = tasks.find(item => item.caseId === opened.caseId && item.stepKey === step.stepKey && item.unit === step.unit);
          return task ? { task } : null;
        });
        if (index === targetIndex) {
          if (!position.passed) cases.push({ subject, caseId: opened.caseId, step: step.stepKey, unit: step.unit, username: state.users[step.username].username });
        } else if (!position.passed) {
          await completeTask(client, step.username, position.task, step, operationKey(`${key}|${position.task.taskId}`));
        }
      }
      if (cases.length === targetIndex + 1) break;
    }
  }
  return { sender: state.users[sender.username].username, open, cases };
}

async function caseUntil(client, key, caseId, predicate, label, timeoutMs = 120_000) {
  return waitFor(label, async () => {
    const value = await client.json(key, `/api/cases/${caseId}`);
    return predicate(value) ? value : null;
  }, { timeoutMs, intervalMs: 1000 });
}

async function reasonedCaseOutcome(client, sender, created, nextStep) {
  return waitFor("reasoned case outcome", async () => {
    const detail = await client.json(sender, `/api/cases/${created.caseId}`);
    if (detail.status !== "running") return { detail };
    if (!nextStep) return null;
    const page = await client.json(nextStep.username, "/api/tasks?limit=100");
    const task = page?.items?.find(item => item.executionId === created.executionId && item.stepKey === nextStep.stepKey);
    return task ? { task } : null;
  }, { timeoutMs: 120_000, intervalMs: 1000 });
}

async function completeReasonedCase(client, state, created) {
  const reasoned = state.reasoned;
  if (!reasoned) throw new Error("the state has no decision that requires a reason");
  const sender = state.scenario.sender.username;
  for (const [index, step] of state.steps.entries()) {
    const usesReason = step.stepKey === reasoned.stepKey;
    const executor = usesReason ? reasoned : step;
    const task = await taskFor(client, executor.username, created.executionId, step.stepKey, { caseId: created.caseId });
    await completeTask(client, executor.username, task, executor);
    if (!usesReason) continue;
    const outcome = await reasonedCaseOutcome(client, sender, created, state.steps[index + 1] ?? null);
    if (outcome.detail) {
      if (outcome.detail.status !== "completed") throw new Error(`the reasoned case ended as ${outcome.detail.status}`);
      return outcome.detail;
    }
  }
  return caseUntil(client, sender, created.caseId, item => item.status === "completed", "reasoned case completion");
}

async function fullRun(client, state, evidenceDir) {
  const report = new Report(`Mức 2 — gói ${state.pack.id} ${state.pack.version}`);
  const sender = state.scenario.sender.username;
  const receiver = state.scenario.receiver.username;

  await report.check("GET /api/pack công khai", async () => {
    const value = await client.json(sender, "/api/pack");
    if (value?.pack?.id !== state.pack.id) throw new Error(`expected pack ${state.pack.id}, got ${value?.pack?.id}`);
    if (value?.pack?.version !== state.pack.version) throw new Error(`expected version ${state.pack.version}, got ${value?.pack?.version}`);
    return `${value.pack.name} ${value.pack.version}`;
  });

  await report.check("GET /api/me xác minh đơn vị/nhóm người gửi", async () => {
    const me = await client.json(sender, "/api/me");
    if (me?.facility !== state.scenario.sender.unit) throw new Error(`sender unit ${me?.facility} != ${state.scenario.sender.unit}`);
    if (!Array.isArray(me?.groups) || !me.groups.includes(`/${state.scenario.sender.unit}/${state.scenario.sender.group}`)) {
      throw new Error("sender role group is not verified");
    }
    return `${me.facility}/${state.scenario.sender.group}`;
  });

  await report.check("GET /api/cases/options theo gói", async () => {
    const workflow = await caseOptions(client, state);
    return `${workflow.name} → ${workflow.receiverUnits.length} đơn vị nhận`;
  });

  const baseline = await report.check("Điều hành: ghi nhận số nền trước khi mở hồ sơ", async () => {
    const summary = await client.json(receiver, "/api/operations/summary");
    if (!Number.isInteger(summary?.total?.count)) throw new Error("the operations baseline has no count");
    return String(summary.total.count);
  }, { required: false });
  const operationsBaseline = baseline === undefined ? null : Number(baseline);

  let happyCase = null;
  await report.check("Mở hồ sơ liên đơn vị + phát lại cùng khóa", async () => {
    happyCase = await openCase(client, state);
    const page = await client.json(sender, "/api/cases?limit=100");
    const matches = page.items.filter(item => item.caseId === happyCase.caseId);
    if (matches.length !== 1) throw new Error(`replay produced ${matches.length} cases`);
    if (matches[0].senderUnit !== state.scenario.sender.unit) throw new Error("the sender unit is wrong");
    if (matches[0].receiverUnit !== state.scenario.open.receiverUnit) throw new Error("the receiver unit is wrong");
    return `caseId ${happyCase.caseId}`;
  });

  await report.check("Bên nhận thấy hồ sơ dưới token của mình", async () => {
    const value = await client.json(receiver, `/api/cases/${happyCase.caseId}`);
    if (value?.caseId !== happyCase.caseId || value?.senderUnit !== state.scenario.sender.unit) throw new Error("the receiver sees a different case");
    return `${value.recordType} / ${value.status}`;
  });

  await report.check("Việc hôm nay: bước đầu trong hộp việc bên nhận", async () => {
    const first = state.steps[0];
    const task = await taskFor(client, first.username, happyCase.executionId, first.stepKey, { caseId: happyCase.caseId });
    if (!task.taskRef) throw new Error("the task has no signed reference");
    if (task.caseId !== happyCase.caseId) throw new Error("the task is not linked to the case");
    return `${task.stepKey} tại ${task.unit}`;
  });

  const historySteps = [];
  for (const step of state.steps) {
    await report.check(`Hoàn tất bước ${step.stepKey} (${step.decision})`, async () => {
      const task = await taskFor(client, step.username, happyCase.executionId, step.stepKey, { caseId: happyCase.caseId });
      if (task.unit !== step.unit) throw new Error(`task unit ${task.unit} != ${step.unit}`);
      await completeTask(client, step.username, task, step);
      await waitFor(`step ${step.stepKey} leaves the inbox`, async () => {
        const page = await client.json(step.username, "/api/tasks?limit=100");
        return page.items.every(item => item.taskId !== task.taskId);
      }, { timeoutMs: 120_000 });
      historySteps.push(step.stepKey);
      return `${task.taskId} @ ${task.unit}`;
    });
  }

  await report.check("Hồ sơ hoàn tất và lịch sử đủ bước", async () => {
    await caseUntil(client, sender, happyCase.caseId, item => item.status === "completed", "case completion");
    const history = await waitFor("case history", async () => {
      const value = await client.json(sender, `/api/cases/${happyCase.caseId}/history?limit=100`);
      const steps = new Set(value.items.map(item => item.stepKey));
      return historySteps.every(stepKey => steps.has(stepKey)) ? value : null;
    }, { timeoutMs: 120_000 });
    return `${history.items.length} bước`;
  });

  await report.check("Ghi chú hồ sơ + phát lại", async () => {
    const text = `Ghi chú nghiệm thu ${state.runId}`;
    const key = randomUUID();
    const note = await client.json(receiver, `/api/cases/${happyCase.caseId}/notes`, {
      method: "POST",
      body: { text },
      headers: { "Idempotency-Key": key },
      expected: [201],
    });
    const replay = await client.json(receiver, `/api/cases/${happyCase.caseId}/notes`, {
      method: "POST",
      body: { text },
      headers: { "Idempotency-Key": key },
      expected: [201],
    });
    if (note.id !== replay.id) throw new Error("note replay created a second record");
    const page = await client.json(sender, `/api/cases/${happyCase.caseId}/notes?limit=100`);
    if (!page.items.some(item => item.id === note.id && item.text === text)) throw new Error("the other participant cannot read the note");
    return note.id;
  });

  const file = await report.check("Tệp hồ sơ: tải lên, quét sạch, tải về", async () => {
    const name = `nghiem-thu-${state.runId}.pdf`;
    const created = await client.upload(receiver, `/api/cases/${happyCase.caseId}/files`, {
      file: { bytes: PDF, type: "application/pdf", name },
      name,
    }, { headers: { "Idempotency-Key": randomUUID() } });
    if (created?.name !== name) throw new Error("upload reply does not name the file");
    const available = await waitFor("case file scan", async () => {
      const page = await client.json(sender, `/api/cases/${happyCase.caseId}/files?limit=100`);
      return page.items.find(item => item.id === created.id) ?? null;
    }, { timeoutMs: 120_000 });
    const bytes = await client.bytes(sender, `/api/tep/${encodeURIComponent(available.id)}`);
    if (bytes.length !== PDF.length) throw new Error("downloaded case file bytes differ");
    return available.id;
  });

  const document = await report.check("Kho tài liệu đơn vị + chia sẻ chỉ đọc", async () => {
    const labels = ["nghiem-thu", `goi-${state.pack.id}`];
    const name = `tai-lieu-${state.runId}.pdf`;
    const created = await client.upload(sender, "/api/documents", {
      file: { bytes: PDF, type: "application/pdf", name },
      name,
      labels: JSON.stringify(labels),
      caseId: happyCase.caseId,
    }, { headers: { "Idempotency-Key": randomUUID() } });
    if (!labels.every(label => created.labels?.includes(label))) throw new Error("document labels were not stored");
    const listed = await waitFor("document scan", async () => {
      const page = await client.json(sender, "/api/documents?limit=100");
      return page.items.find(item => item.id === created.id && item.state === "available") ?? null;
    }, { timeoutMs: 120_000 });
    const shared = await client.json(sender, `/api/documents/${encodeURIComponent(listed.id)}`, {
      method: "PATCH",
      body: { sharedUnit: state.scenario.receiver.unit },
      expected: [200],
    });
    if (shared.sharedWith !== state.scenario.receiver.unit) throw new Error("the document share was not stored");
    const receiverPage = await client.json(receiver, "/api/documents?shared=true&limit=100");
    if (!receiverPage.items.some(item => item.id === listed.id)) throw new Error("the receiving unit cannot see the shared document");
    const receiverDocument = await client.json(receiver, `/api/documents/${encodeURIComponent(listed.id)}`);
    if (receiverDocument.shared !== true || receiverDocument.sharedWith !== state.scenario.receiver.unit) {
      throw new Error("the shared document is not marked read-only for the receiving unit");
    }
    const bytes = await client.bytes(receiver, `/api/tai-lieu/${encodeURIComponent(listed.id)}/tep`);
    if (bytes.length !== PDF.length) throw new Error("shared document bytes differ");
    return listed.id;
  });

  await report.check("Bảng tin: đọc tin đúng người nhận", async () => {
    const page = await client.json(receiver, "/api/notices?limit=100");
    const seeded = page.items.find(item => item.id === state.seededNoticeId);
    if (!seeded) throw new Error(`the seeded notice is not visible to the receiving unit (${page.items.length} visible)`);
    return `${page.items.length} tin`;
  });

  await report.check("Bảng tin: đơn vị khác không thấy tin", async () => {
    const page = await client.json(sender, "/api/notices?limit=100");
    if (page.items.some(item => item.id === state.seededNoticeId)) throw new Error("another unit can read the seeded notice");
    return `${page.items.length} tin`;
  });

  report.skip("Bảng tin: đăng/ghim qua API", "chưa chạy — quyền đăng tin chỉ có khi người quản trị đã cấp vai trò đăng thông báo, mà môi trường nghiệm thu dùng chung cho hai gói chưa cấp vai trò nào; đường đọc bảng tin vẫn được kiểm bằng một tin do chính người nhận ghi qua bearer ủy quyền trong cùng đơn vị.");

  await report.check("Tìm kiếm hợp nhất: hồ sơ, tin, tài liệu", async () => {
    const caseHits = await waitFor("search case", async () => {
      const page = await client.json(sender, `/api/search?q=${encodeURIComponent(happyCase.subject)}&type=case&limit=20`);
      return page.items.find(item => item.target?.caseId === happyCase.caseId) ?? null;
    }, { timeoutMs: 90_000 });
    if (caseHits.type !== "case") throw new Error("the case target is missing");
    const noticeHits = await waitFor("search notice", async () => {
      const page = await client.json(receiver, `/api/search?q=${encodeURIComponent(`Nghiệm thu ${state.pack.id} ${state.runId}`)}&type=notice&limit=20`);
      return page.items.find(item => item.target?.noticeId === state.seededNoticeId) ?? null;
    }, { timeoutMs: 90_000 });
    const documentHits = await waitFor("search document", async () => {
      const page = await client.json(sender, `/api/search?q=${encodeURIComponent(`tai-lieu-${state.runId}`)}&type=document&limit=20`);
      return page.items.find(item => item.target?.documentId === document) ?? null;
    }, { timeoutMs: 90_000 });
    return `${caseHits.title} / ${noticeHits.title} / ${documentHits.title}`;
  });

  await report.check("Đối soát audit: trang sự kiện + xác minh chuỗi", async () => {
    const auditor = state.steps[0].username;
    const page = await client.json(auditor, "/api/audit/events?limit=20");
    if (!Array.isArray(page.items) || page.items.length === 0) throw new Error("the audit page is empty");
    const verification = await client.json(auditor, "/api/audit/verify", { method: "POST", body: {}, expected: [200] });
    if (verification.verified !== true) throw new Error("the audit chain is not verified");
    return `${page.items.length} sự kiện, đầu chuỗi ${verification.headHash}`;
  }, { required: false });

  let reasonedCase = null;
  await report.check("Hồ sơ thứ hai: quyết định kèm lý do", async () => {
    reasonedCase = await openCase(client, state, { subject: `Hồ sơ quyết định kèm lý do ${state.pack.id} ${state.runId}` });
    const decision = state.reasoned;
    const done = await completeReasonedCase(client, state, reasonedCase);
    await waitFor("reasoned decision history", async () => {
      const history = await client.json(sender, `/api/cases/${reasonedCase.caseId}/history?limit=100`);
      const entry = history.items.find(item => item.stepKey === decision.stepKey);
      return entry?.decision === decision.decision && entry?.reason === decision.reason ? entry : null;
    }, { timeoutMs: 120_000 });
    return `caseId ${done.caseId}`;
  });

  if (operationsBaseline === null) {
    report.skip("Điều hành: số tăng đúng và nhóm trạng thái khớp", "bỏ qua so sánh vì số nền không đọc được; lỗi đã ghi ở kiểm tra số nền");
  } else {
    await report.check("Điều hành: số tăng đúng và nhóm trạng thái khớp", async () => {
      const cases = await entries(client, receiver, "/api/cases");
      const caseIds = new Set(cases.map(item => item.caseId));
      if (!caseIds.has(happyCase.caseId) || !caseIds.has(reasonedCase.caseId)) {
        throw new Error("the receiving participant does not see both acceptance cases");
      }
      const summary = await client.json(receiver, "/api/operations/summary");
      if (summary?.total?.count !== operationsBaseline + 2) {
        throw new Error(`aggregate ${summary?.total?.count} != baseline ${operationsBaseline} + 2`);
      }
      const statuses = summary.dimensions.find(dimension => dimension.id === "status");
      const statusTotal = statuses.items.reduce((sum, item) => sum + item.count, 0);
      if (statusTotal !== summary.total.count) throw new Error(`status groups ${statusTotal} != total ${summary.total.count}`);
      const types = summary.dimensions.find(dimension => dimension.id === "recordType");
      if (!types.items.some(item => item.key[0] === state.pack.workflowId || item.key[0] === state.scenario.open.recordType)) {
        throw new Error("the operations report carries no row for the acceptance workflow");
      }
      return `${summary.total.count} hồ sơ (nền ${operationsBaseline}), ${summary.total.source.query}`;
    }, { required: false });
  }

  const session = {
    stateFile: state.runId,
    pack: state.pack,
    runId: state.runId,
    happy: happyCase,
    reasoned: reasonedCase,
    noteFile: { document, file },
    expected: {
      operationsTotal: operationsBaseline === null ? null : operationsBaseline + 2,
      sender: state.scenario.sender.unit,
      receiver: state.scenario.receiver.unit,
    },
  };
  const passed = report.checks.every(check => check.outcome === "PASS" || check.outcome === "SKIP");
  await report.write(evidenceDir, `run-${state.pack.id}`);
  await writePublicJson(join(evidenceDir, `session-${state.pack.id}.json`), session);
  if (!passed) throw new Error("one or more acceptance checks failed");
  return report;
}

async function verifyRun(client, state, session, evidenceDir, label = null) {
  const report = new Report(`Đối chiếu dữ liệu${label ? ` (${label})` : ""} — gói ${state.pack.id} ${state.pack.version}`);
  const sender = state.scenario.sender.username;
  const receiver = state.scenario.receiver.username;
  const caseId = session?.happy?.caseId;
  const reasonedCaseId = session?.reasoned?.caseId;
  if (!caseId) throw new Error("the full run session has no case id");

  await report.check("Phiên bản gói đang phục vụ", async () => {
    const pack = await client.json(sender, "/api/pack");
    if (pack?.pack?.id !== state.pack.id) throw new Error(`pack ${pack?.pack?.id} != ${state.pack.id}`);
    if (pack?.pack?.version !== state.pack.version) throw new Error(`version ${pack?.pack?.version} != ${state.pack.version}`);
    return `${pack.pack.id} ${pack.pack.version}`;
  });

  await report.check("Hồ sơ cũ còn đọc được ở cả hai bên", async () => {
    const both = await Promise.all([
      client.json(sender, `/api/cases/${caseId}`),
      client.json(receiver, `/api/cases/${caseId}`),
    ]);
    if (both.some(item => item.caseId !== caseId || item.status !== "completed")) throw new Error("the persisted case changed");
    if (reasonedCaseId) {
      const reasoned = await client.json(sender, `/api/cases/${reasonedCaseId}`);
      if (reasoned.status !== "completed") throw new Error("the reasoned case changed");
    }
    return `${both.length} lượt đọc khớp`;
  });

  await report.check("Ghi chú và tệp cũ còn nguyên", async () => {
    const notes = await client.json(sender, `/api/cases/${caseId}/notes?limit=100`);
    const files = await client.json(sender, `/api/cases/${caseId}/files?limit=100`);
    if (!notes.items.some(item => item.text.includes(state.runId))) throw new Error("the acceptance note is missing");
    if (!files.items.some(item => item.name.includes(state.runId))) throw new Error("the acceptance attachment is missing");
    return `${notes.items.length} ghi chú, ${files.items.length} tệp`;
  });

  await report.check("Tài liệu đơn vị và chia sẻ còn nguyên", async () => {
    if (!session.noteFile?.document) throw new Error("the session has no document id");
    const document = await client.json(receiver, `/api/documents/${encodeURIComponent(session.noteFile.document)}`);
    if (document.state !== "available" || document.shared !== true || document.sharedWith !== state.scenario.receiver.unit) {
      throw new Error("the shared document is no longer readable");
    }
    return `${document.name} (${document.state})`;
  });

  await report.check("Bảng tin và tìm kiếm còn khớp", async () => {
    const notices = await client.json(receiver, "/api/notices?limit=100");
    if (!notices.items.some(item => item.id === state.seededNoticeId)) throw new Error("the seeded notice is missing");
    const hits = await client.json(sender, `/api/search?q=${encodeURIComponent(session.happy.subject)}&type=case&limit=20`);
    if (!hits.items.some(item => item.target?.caseId === caseId)) throw new Error("search no longer returns the case");
    return `${notices.items.length} tin, ${hits.items.length} kết quả`;
  });

  await report.check("Điều hành vẫn khớp số đã ghi", async () => {
    if (!Number.isInteger(session.expected.operationsTotal)) throw new Error("the full run recorded no operations baseline");
    const cases = await entries(client, receiver, "/api/cases");
    const caseIds = new Set(cases.map(item => item.caseId));
    if (!caseIds.has(caseId) || (reasonedCaseId && !caseIds.has(reasonedCaseId))) {
      throw new Error("the persisted acceptance cases are missing from the receiver list");
    }
    const summary = await client.json(receiver, "/api/operations/summary");
    if (summary.total.count !== session.expected.operationsTotal) {
      throw new Error(`aggregate ${summary.total.count} != ${session.expected.operationsTotal}`);
    }
    return `${summary.total.count} hồ sơ`;
  });

  await report.check("Chuỗi audit vẫn xác minh", async () => {
    const auditor = state.steps[0].username;
    const verification = await client.json(auditor, "/api/audit/verify", { method: "POST", body: {}, expected: [200] });
    if (verification.verified !== true) throw new Error("the audit chain is no longer verified");
    return `${verification.entries} sự kiện`;
  });

  const passed = report.checks.every(check => check.outcome === "PASS" || check.outcome === "SKIP");
  await report.write(evidenceDir, `verify-${state.pack.id}${label ? `-${label}` : ""}`);
  if (!passed) throw new Error("one or more persistence checks failed");
  return report;
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: OPTIONS });
  if (values.help) {
    console.log("Usage: node scripts/acceptance-run.mjs --phase full|verify|seed-demo --base URL --state FILE --users FILE --evidence DIR [--session FILE] [--label NAME]");
    return 0;
  }
  for (const required of ["base", "state", "users", "evidence"]) if (!values[required]) throw new Error(`--${required} is required`);
  const label = values.label ?? null;
  if (label !== null && !/^[a-z0-9-]{1,32}$/.test(label)) throw new Error("--label must be 1-32 lowercase letters, digits or hyphens");
  const state = await readJsonFile(values.state);
  const secrets = await readJsonFile(values.users);
  // The app credentials sit next to the users file in the private directory.
  const appFile = join(dirname(values.users), `app-${state.pack.id}.json`);
  const appSecrets = await readJsonFile(appFile).catch(() => null);
  if (!appSecrets?.clientId || !appSecrets?.clientSecret) throw new Error("the application client secret file is missing");
  const users = userSecrets(state, secrets);
  const client = new Portal(values.base, state.issuer, {
    clientId: appSecrets.clientId,
    clientSecret: appSecrets.clientSecret,
    redirectUri: appSecrets.redirectUri,
  }, users);
  try {
    if (values.phase === "full") {
      await fullRun(client, state, values.evidence);
    } else if (values.phase === "verify") {
      if (!values.session) throw new Error("--session is required for verify");
      const session = await readJsonFile(values.session);
      await verifyRun(client, state, session, values.evidence, label);
    } else if (values.phase === "seed-demo") {
      if (!label) throw new Error("--label is required for seed-demo");
      const demo = await seedDemoCases(client, state, label);
      await writePrivateJson(join(values.evidence, `demo-${label}.json`), demo);
      console.log(`Prepared ${demo.cases.length} Workspace demo cases.`);
    } else {
      throw new Error(`unknown phase ${values.phase}`);
    }
  } catch (error) {
    const reportName = values.phase === "full" ? `run-${state.pack.id}` : `verify-${state.pack.id}${label ? `-${label}` : ""}`;
    if (error.report) await error.report.write(values.evidence, reportName);
    throw error;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const code = await main();
    process.exitCode = code;
  } catch (error) {
    console.error(`acceptance run: ${error.message}`);
    process.exitCode = 1;
  }
}
