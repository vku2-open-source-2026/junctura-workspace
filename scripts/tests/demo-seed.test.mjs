// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { seedDemoCases } from "../acceptance-run.mjs";

test("demo seed leaves one case at each step, then replaces only a consumed case", async () => {
  const steps = [
    { username: "intake", unit: "hospital", stepKey: "intake", decision: "approve" },
    { username: "exam", unit: "hospital", stepKey: "exam", decision: "approve" },
    { username: "reply", unit: "clinic", stepKey: "reply", decision: "approve" },
  ];
  const open = { recordType: "chuyen-tuyen", receiverUnit: "hospital", input: {} };
  const state = {
    tenant: "demo",
    pack: { id: "health", workflowId: "chuyentuyen" },
    scenario: { sender: { username: "sender", unit: "clinic" }, open },
    users: Object.fromEntries(["sender", ...steps.map(step => step.username)].map(username => [username, { username }])),
    steps,
  };
  const runs = new Map();
  const client = {
    async json(user, path, request) {
      const { pathname } = new URL(path, "https://workspace.test");
      if (pathname === "/api/cases/options") return {
        senderUnit: { id: "clinic" },
        workflows: [{ id: "chuyentuyen", recordType: open.recordType, receiverUnits: [{ id: open.receiverUnit }] }],
      };
      if (pathname === "/api/cases" && request?.method === "POST") {
        assert.equal(user, "sender");
        const key = request.headers["Idempotency-Key"];
        if (!runs.has(key)) runs.set(key, { caseId: String(runs.size + 1), executionId: key, position: 0,
          subject: request.body.subject, senderUnit: "clinic", receiverUnit: "hospital" });
        return runs.get(key);
      }
      const items = [...runs.values()];
      if (pathname === "/api/cases") return { items };
      if (pathname === "/api/tasks") return { items: items.flatMap(item => {
        const step = steps[item.position];
        return step?.username === user ? [{ ...step, caseId: item.caseId, taskId: item.caseId, taskRef: "ref" }] : [];
      }) };
      const item = items.find(row => row.caseId === pathname.split("/")[3]);
      if (pathname.endsWith("/complete")) {
        assert.equal(user, steps[item.position].username);
        item.position++;
        return { taskId: item.caseId, completionStatus: "pending" };
      }
      if (pathname.endsWith("/history")) return { items: steps.slice(0, item.position) };
      assert.equal(pathname, `/api/cases/${item.caseId}`);
      return { status: item.position === steps.length ? "completed" : "running" };
    },
  };

  const first = await seedDemoCases(client, state, "test");
  assert.deepEqual(first.cases.map(item => item.step), ["intake", "exam", "reply"]);
  assert.deepEqual([...runs.values()].map(item => item.position), [0, 1, 2]);
  assert.deepEqual(await seedDemoCases(client, state, "test"), first);

  [...runs.values()][0].position++;
  const next = await seedDemoCases(client, state, "test");
  assert.equal(runs.size, 4);
  assert.notEqual(next.cases[0].caseId, first.cases[0].caseId);
  assert.deepEqual(next.cases.slice(1), first.cases.slice(1));
});
