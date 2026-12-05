// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { copyFileSync, mkdirSync } from "node:fs";

for (const family of ["inter", "jetbrains-mono"]) {
  const destination = `dist/notices/fontsource-variable__${family}`;
  mkdirSync(destination, { recursive: true });
  copyFileSync(`./node_modules/@fontsource-variable/${family}/LICENSE`, `${destination}/LICENSE`);
}
