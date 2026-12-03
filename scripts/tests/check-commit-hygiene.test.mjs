// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import assert from "node:assert/strict";
import test from "node:test";
import { findTraces } from "../check-commit-hygiene.mjs";

const scan = text => findTraces([{ label: "m", text }]).map(found => found.trace);

test("ordinary messages pass", () => {
  assert.deepEqual(scan("feat(server): add a request limiter\n\nBounded and per session."), []);
  assert.deepEqual(scan("fix: handle code review feedback"), []);
});

test("attribution traces are found, whatever their case", () => {
  assert.deepEqual(scan("fix\n\nCo-Authored-By: Someone <a@b.c>"), ["Co-Authored-By trailer"]);
  assert.deepEqual(scan("co-authored-by: x"), ["Co-Authored-By trailer"]);
  assert.deepEqual(scan("Implementation by OpenCode"), ["Implementation by", "OpenCode"]);
  assert.deepEqual(scan("written with Claude"), ["Claude"]);
  assert.deepEqual(scan("Generated with a tool"), ["Generated with"]);
});

test("a word that merely contains a trace is not a match", () => {
  assert.deepEqual(scan("the claudette module and the opencodes list"), []);
});
