// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Pure acceptance contract selection: the sample packs keep their historical
// default units, while `--sender-unit`, `--receiver-unit` and `--workflow-id`
// let the same run target a real pack that ships different units.

/** The specific workflow and units this acceptance proves when no override is given. */
export const PACK_CONTRACT = Object.freeze({
  education: Object.freeze({
    workflowId: "chuyentruong",
    recordType: "chuyen-truong",
    senderUnit: "truong-tieu-hoc-a1",
    receiverUnit: "phong-giao-duc-huyen-a",
    publisher: null,
  }),
  health: Object.freeze({
    workflowId: "chuyentuyen",
    recordType: "chuyen-tuyen",
    senderUnit: "phong-kham-xa-b",
    receiverUnit: "benh-vien-huyen-a",
    publisher: null,
  }),
});

/**
 * Resolve the workflow and the sending/receiving units of an acceptance run.
 * Overrides replace the per-pack defaults; without them the historical sample
 * contract is used. Every selection is checked against the pack itself.
 */
export function selectContract(pack, { packName, senderUnit, receiverUnit, workflowId } = {}) {
  const base = PACK_CONTRACT[packName] ?? null;
  const selectedWorkflowId = workflowId ?? base?.workflowId;
  if (!selectedWorkflowId) {
    throw new Error(`no acceptance contract for pack ${packName}; pass --workflow-id with --sender-unit and --receiver-unit`);
  }
  const workflow = pack.manifest.workflows.find(entry => entry.id === selectedWorkflowId);
  if (!workflow) throw new Error(`the pack has no workflow ${selectedWorkflowId}`);
  const sameAsDefault = base !== null && selectedWorkflowId === base.workflowId;
  const recordType = sameAsDefault ? base.recordType : workflow.recordType;
  if (workflow.recordType !== recordType) {
    throw new Error(`workflow ${workflow.id} does not carry the expected record type ${recordType}`);
  }

  const selectedSender = senderUnit ?? base?.senderUnit;
  const selectedReceiver = receiverUnit ?? base?.receiverUnit;
  if (!selectedSender) throw new Error(`no sender unit for pack ${packName}; pass --sender-unit`);
  if (!selectedReceiver) throw new Error(`no receiver unit for pack ${packName}; pass --receiver-unit`);
  const units = new Map((pack.units.units ?? []).map(unit => [unit.id, unit]));
  const sender = units.get(selectedSender);
  if (!sender) throw new Error(`sender unit ${selectedSender} is not in the pack units.json`);
  const receiver = units.get(selectedReceiver);
  if (!receiver) throw new Error(`receiver unit ${selectedReceiver} is not in the pack units.json`);
  if (sender.id === receiver.id) throw new Error("the sender and receiver units must differ");

  const openTypes = workflow.open?.unitTypes ?? workflow.senderUnitTypes;
  if (!workflow.senderUnitTypes.includes(sender.unitType) || !openTypes.includes(sender.unitType)) {
    throw new Error(`sender unit ${sender.id} (${sender.unitType}) does not match the workflow open rules [${openTypes.join(", ")}]`);
  }
  if (!workflow.receiverUnitTypes.includes(receiver.unitType)) {
    throw new Error(`receiver unit ${receiver.id} (${receiver.unitType}) does not match the workflow receive rules [${workflow.receiverUnitTypes.join(", ")}]`);
  }
  for (const step of workflow.steps ?? []) {
    const types = step.unitTypes ?? [];
    if (!types.includes(sender.unitType) && !types.includes(receiver.unitType)) {
      throw new Error(`step ${step.id} routes to unit types [${types.join(", ")}] but neither the sender (${sender.unitType}) nor the receiver (${receiver.unitType}) matches`);
    }
  }

  return {
    contract: Object.freeze({
      workflowId: workflow.id,
      recordType,
      senderUnit: sender.id,
      receiverUnit: receiver.id,
      publisher: base?.publisher ?? null,
    }),
    workflow,
    sender,
    receiver,
  };
}
