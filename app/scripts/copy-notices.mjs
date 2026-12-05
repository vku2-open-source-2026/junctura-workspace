// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const destination = "dist/notices";
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const sections = ["Junctura browser assets: third-party copyright and license notices"];
const noticeName = /^(licen[sc]e|notice|copying|ofl)([.-]|$)/i;
const fontPackages = new Set(["@fontsource-variable/inter", "@fontsource-variable/jetbrains-mono"]);
mkdirSync(destination, { recursive: true });

for (const [directory, entry] of Object.entries(lock.packages).sort()) {
  // Tailwind contributes CSS even when installed as a development dependency.
  if (!directory.startsWith("node_modules/") || (entry.dev && directory !== "node_modules/tailwindcss")) continue;
  if (entry.optional && !existsSync(directory)) continue;
  const { name, version, license } = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
  const notices = readdirSync(directory, { withFileTypes: true })
    .filter(file => file.isFile() && noticeName.test(file.name)).map(file => file.name).sort();
  if (!license || !notices.length) throw new Error(`Missing browser license or notice for ${name}`);
  sections.push(`\n=== ${name} ${version} (${license}) ===`);
  for (const file of notices) sections.push(readFileSync(join(directory, file), "utf8"));

  if (!fontPackages.has(name)) continue;
  const fontDirectory = join(destination, name.slice(1).replace("/", "__"));
  mkdirSync(fontDirectory, { recursive: true });
  for (const file of notices) copyFileSync(join(directory, file), join(fontDirectory, file));
  fontPackages.delete(name);
}

if (fontPackages.size) throw new Error(`Missing font notices: ${[...fontPackages].join(", ")}`);
for (const file of ["LICENSE", "NOTICE"]) copyFileSync(join("..", file), join(destination, file));
writeFileSync(join(destination, "THIRD-PARTY-NOTICES.txt"), `${sections.join("\n")}\n`);
