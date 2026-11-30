// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Focused checks for the acceptance helper that keeps the units of installed
// packs when the application is switched to another pack.
import assert from "node:assert/strict";
import { test } from "node:test";
import { mergeDeploymentUnits } from "../acceptance-lib.mjs";

test("deployment units keep every installed pack unit, sorted and deduplicated", () => {
  assert.deepEqual(mergeDeploymentUnits(undefined, ["b", "a"]), ["a", "b"]);
  assert.deepEqual(mergeDeploymentUnits(["b", "a"], ["c", "a"]), ["a", "b", "c"]);
  assert.deepEqual(mergeDeploymentUnits(["a", 1, "", null], ["b"]), ["a", "b"]);
  assert.deepEqual(mergeDeploymentUnits("a", "b"), []);
});
