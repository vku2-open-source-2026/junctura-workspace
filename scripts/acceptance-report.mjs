// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Renders one acceptance run into the results block of docs/ACCEPTANCE.md.
// The static sections of that document stay untouched: only the text between
// the two markers is replaced. Inputs are the sanitized evidence files written
// by scripts/acceptance.sh and its helpers — never a token, password or env.
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const START = "<!-- acceptance:results:start -->";
const END = "<!-- acceptance:results:end -->";

const OPTIONS = {
  evidence: { type: "string" },
  doc: { type: "string" },
  "run-id": { type: "string" },
};

const cell = value => String(value ?? "").replaceAll("|", "\\|").replace(/\r?\n/g, " ").slice(0, 500);

async function readOptional(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

async function readJsonFiles(dir, prefix) {
  let names;
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const files = names.filter(name => name.startsWith(prefix) && name.endsWith(".json")).sort();
  const values = [];
  for (const name of files) {
    try {
      values.push({ name, value: JSON.parse(await readFile(join(dir, name), "utf8")) });
    } catch { /* a partial file is reported by its absence */ }
  }
  return values;
}

function stageRows(text) {
  if (!text) return ["| — | — | — | Chưa có kết quả. |"];
  return text.split(/\r?\n/).filter(Boolean).map(line => {
    const [level, role, outcome, detail] = line.split("\t");
    const mark = outcome === "PASS" ? "Đạt" : outcome === "FAIL" ? "**Không đạt**" : "Chưa chạy";
    return `| ${cell(level)} | ${cell(role)} | ${mark} | ${cell(detail)} |`;
  });
}

function checkTable(label, checks) {
  return [
    `#### ${label}`,
    "",
    "| Kiểm tra | Kết quả | Chi tiết | Thời gian |",
    "| --- | --- | --- | --- |",
    ...checks.map(check => {
      const mark = check.outcome === "PASS" ? "Đạt" : check.outcome === "FAIL" ? "**Không đạt**" : "Chưa chạy";
      return `| ${cell(check.check)} | ${mark} | ${cell(check.detail)} | ${cell(check.ms)} ms |`;
    }),
    "",
  ];
}

export async function render({ evidence, runId }) {
  const stages = await readOptional(join(evidence, "results.tsv"));
  const environment = await readOptional(join(evidence, "environment.txt"));
  const level3 = await readOptional(join(evidence, "level3.md"));
  const runs = await readJsonFiles(evidence, "run-");
  const verifies = await readJsonFiles(evidence, "verify-");
  const all = [...runs, ...verifies].flatMap(entry => entry.value.checks ?? []);
  const failed = all.filter(check => check.outcome === "FAIL");
  const skipped = all.filter(check => check.outcome === "SKIP");
  const lines = [
    START,
    "",
    `Lần chạy: \`${runId}\` — ${new Date().toISOString()}`,
    "",
    "### Môi trường",
    "",
    environment
      ? ["```text", environment.trim(), "```"].join("\n")
      : "Chưa có tệp môi trường.",
    "",
    "### Bảng mức và vai trò",
    "",
    "| Mức | Vai trò | Kết quả | Ghi chú |",
    "| --- | --- | --- | --- |",
    ...stageRows(stages),
    "",
    "### Chi tiết kiểm tra",
    "",
    ...(runs.length || verifies.length
      ? [...runs, ...verifies].flatMap(entry => checkTable(entry.value.label ?? entry.name, entry.value.checks ?? []))
      : ["Chưa có bảng kiểm tra chi tiết.", ""]),
    "### Tổng hợp",
    "",
    `- Đạt: ${all.filter(check => check.outcome === "PASS").length}`,
    `- Không đạt: ${failed.length}`,
    `- Chưa chạy: ${skipped.length}`,
    `- Bằng chứng thô (log đã lọc, không có token): \`evidence/${runId}/\``,
    "",
    ...(level3 ? [level3.trim(), ""] : []),
    ...(failed.length
      ? [
        "### Kiểm tra không đạt",
        "",
        ...failed.map(check => `- ${cell(check.check)} — ${cell(check.detail)}`),
        "",
      ]
      : []),
    END,
  ];
  return lines.join("\n");
}

export async function main(argv = process.argv.slice(2)) {
  const { values } = parseArgs({ args: argv, options: OPTIONS });
  for (const required of ["evidence", "doc", "run-id"]) {
    if (!values[required]) throw new Error(`--${required} is required`);
  }
  const document = await readFile(values.doc, "utf8");
  const start = document.indexOf(START);
  const end = document.indexOf(END);
  if (start < 0 || end < start) throw new Error("docs/ACCEPTANCE.md has no results markers");
  const block = await render({ evidence: values.evidence, runId: values["run-id"] });
  const next = `${document.slice(0, start)}${block}${document.slice(end + END.length)}`;
  await writeFile(values.doc, next);
  console.log(`acceptance report: updated ${values.doc}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`acceptance report: ${error.message}`);
    process.exitCode = 1;
  });
}
