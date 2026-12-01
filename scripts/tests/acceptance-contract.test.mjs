// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Focused checks for the acceptance contract selector: the historical sample
// defaults stay intact, and --sender-unit/--receiver-unit/--workflow-id target a
// real pack that ships different units.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PACK_CONTRACT, selectContract } from "../acceptance-contract.mjs";

const workflow = {
  id: "chuyentuyen",
  recordType: "chuyen-tuyen",
  senderUnitTypes: ["tram-y-te"],
  receiverUnitTypes: ["benh-vien", "tram-y-te"],
  open: { role: "y-ta" },
  steps: [
    { id: "tiep-nhan-benh-nhan", role: "y-ta", unitTypes: ["benh-vien"] },
    { id: "kham-va-chi-dinh", role: "bac-si", unitTypes: ["benh-vien"] },
    { id: "phan-hoi-ket-qua", role: "bac-si", unitTypes: ["tram-y-te"] },
  ],
};

const healthPack = {
  manifest: { id: "health", workflows: [workflow] },
  units: {
    units: [
      { id: "so-y-te-x", unitType: "so-y-te" },
      { id: "benh-vien-x", unitType: "benh-vien" },
      { id: "tram-y-te-y", unitType: "tram-y-te" },
    ],
  },
};

test("the sample defaults are unchanged", () => {
  assert.equal(PACK_CONTRACT.health.senderUnit, "phong-kham-xa-b");
  assert.equal(PACK_CONTRACT.health.receiverUnit, "benh-vien-huyen-a");
});

test("overrides select real pack units that match the workflow rules", () => {
  const selected = selectContract(healthPack, {
    packName: "health",
    senderUnit: "tram-y-te-y",
    receiverUnit: "benh-vien-x",
  });
  assert.equal(selected.contract.senderUnit, "tram-y-te-y");
  assert.equal(selected.contract.receiverUnit, "benh-vien-x");
  assert.equal(selected.contract.workflowId, "chuyentuyen");
  assert.equal(selected.contract.recordType, "chuyen-tuyen");
  assert.equal(selected.sender.id, "tram-y-te-y");
  assert.equal(selected.receiver.id, "benh-vien-x");
});

test("a workflow override selects the new workflow record type", () => {
  const payment = {
    id: "thanhtoan",
    recordType: "thanh-toan",
    senderUnitTypes: ["benh-vien"],
    receiverUnitTypes: ["so-y-te"],
    open: { role: "tai-chinh" },
    steps: [
      { id: "lap-ho-so-chi", role: "tai-chinh", unitTypes: ["benh-vien"] },
      { id: "duyet-thanh-toan", role: "lanh-dao", unitTypes: ["so-y-te"] },
    ],
  };
  const pack = { manifest: { id: "health", workflows: [workflow, payment] }, units: healthPack.units };
  const selected = selectContract(pack, {
    packName: "health",
    workflowId: "thanhtoan",
    senderUnit: "benh-vien-x",
    receiverUnit: "so-y-te-x",
  });
  assert.equal(selected.contract.workflowId, "thanhtoan");
  assert.equal(selected.contract.recordType, "thanh-toan");
});

test("an unknown pack requires explicit units and workflow", () => {
  assert.throws(() => selectContract(healthPack, { packName: "unknown" }), /--workflow-id/);
  assert.throws(
    () => selectContract(healthPack, { packName: "unknown", workflowId: "chuyentuyen" }),
    /--sender-unit/,
  );
});

test("invalid overrides fail with a clear error", () => {
  assert.throws(
    () => selectContract(healthPack, { packName: "health", senderUnit: "khong-co", receiverUnit: "benh-vien-x" }),
    /not in the pack units\.json/,
  );
  assert.throws(
    () => selectContract(healthPack, { packName: "health", senderUnit: "tram-y-te-y", receiverUnit: "so-y-te-x" }),
    /receive rules/,
  );
  assert.throws(
    () => selectContract(healthPack, { packName: "health", senderUnit: "benh-vien-x", receiverUnit: "tram-y-te-y" }),
    /open rules/,
  );
  assert.throws(
    () => selectContract(healthPack, { packName: "health", senderUnit: "tram-y-te-y", receiverUnit: "tram-y-te-y" }),
    /must differ/,
  );
  assert.throws(
    () => selectContract(healthPack, { packName: "health", workflowId: "khong-co", senderUnit: "tram-y-te-y", receiverUnit: "benh-vien-x" }),
    /no workflow khong-co/,
  );
});
