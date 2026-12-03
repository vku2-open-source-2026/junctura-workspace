// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// CI guard `check:hygiene`: commit messages and the pull request title/body must
// not carry tool-attribution traces. It reads the commits of `--range <a>..<b>`
// (git log) and the optional PR_TITLE / PR_BODY environment variables; file
// contents are out of scope. Exit 1 lists every offending line.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

/** Case-insensitive traces refused in commit messages and PR text. */
export const forbidden = [
  { name: "Co-Authored-By trailer", pattern: /^\s*co-authored-by\s*:/imu },
  { name: "Implementation by", pattern: /implementation\s+by/iu },
  { name: "OpenCode", pattern: /open\s*code\b/iu },
  { name: "Claude", pattern: /\bclaude\b/iu },
  { name: "Generated with", pattern: /generated\s+(?:with|by)\b/iu },
];

/** @param {{ label: string, text: string }[]} entries */
export function findTraces(entries) {
  const found = [];
  for (const { label, text } of entries) {
    for (const { name, pattern } of forbidden) {
      if (pattern.test(text)) found.push({ label, trace: name });
    }
  }
  return found;
}

function commitsIn(range) {
  const run = spawnSync("git", ["log", "--format=%H%x00%B%x01", range], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git log ${range} failed: ${run.stderr.trim()}`);
  return run.stdout.split("\x01").map(chunk => chunk.replace(/^\n/u, "")).filter(Boolean).map(chunk => {
    const [sha, ...message] = chunk.split("\0");
    return { label: `commit ${sha.slice(0, 12)}`, text: message.join("\0") };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const flag = process.argv.indexOf("--range");
  const entries = flag > -1 ? commitsIn(process.argv[flag + 1]) : [];
  if (process.env.PR_TITLE) entries.push({ label: "pull request title", text: process.env.PR_TITLE });
  if (process.env.PR_BODY) entries.push({ label: "pull request body", text: process.env.PR_BODY });
  const found = findTraces(entries);
  for (const { label, trace } of found) console.error(`${label}: contains "${trace}"`);
  if (found.length > 0) process.exit(1);
  console.log(`Commit hygiene check passed: ${entries.length} message(s) scanned`);
}
