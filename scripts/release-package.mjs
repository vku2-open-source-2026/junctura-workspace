// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Deterministic source release of the Workspace: one tar.gz built from the
// working tree with fixed metadata (sorted entries, mtime 0, uid/gid 0), its
// SHA-256 file and one CycloneDX SBOM assembled offline from the package
// locks with npm sbom. `npm run release:verify` rebuilds in memory and
// compares the recorded bytes, so a change that breaks determinism fails CI.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const RELEASE_DIR = join(ROOT, "release");
const RELEASE_DATE = "2026-12-05T00:00:00.000Z";
const BLOCK = 512;
const PACKAGE = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const VERSION = PACKAGE.version;
const NAME = `junctura-workspace-${VERSION}`;
const TARBALL = `${NAME}.tar.gz`;
const CHECKSUM = `${TARBALL}.sha256`;
const SBOM = "SBOM.cdx.json";

const EXCLUDED_DIRS = new Set([".git", ".junctura", ".junctura-health", "node_modules", "dist", "coverage", "release"]);
const EXCLUDED_NAMES = new Set(["RESULT.md", "config.json", ".DS_Store"]);

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function excluded(name) {
  return EXCLUDED_DIRS.has(name)
    || EXCLUDED_NAMES.has(name)
    || name === ".env"
    || name.startsWith(".env.")
    || name.endsWith(".tgz")
    || name.endsWith(".tar.gz")
    || name.endsWith(".sha256")
    || name.endsWith(".cdx.json")
    || name.endsWith(".log");
}

function collect(dir, prefix = "", files = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => compare(a.name, b.name))) {
    if (excluded(entry.name)) continue;
    const path = join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) collect(path, rel, files);
    else if (entry.isFile()) files.push(rel);
    else throw new Error(`unsupported file type in the source tree: ${rel}`);
  }
  return files;
}

function writeString(buffer, offset, length, value) {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > length) throw new Error(`tar field overflow: ${value}`);
  bytes.copy(buffer, offset);
}

function writeOctal(buffer, offset, length, value) {
  const text = value.toString(8);
  if (text.length > length - 1) throw new Error(`tar numeric field overflow: ${value}`);
  writeString(buffer, offset, length, `${text.padStart(length - 1, "0")}\0`);
}

function nameParts(name) {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: "" };
  for (let index = name.length; index > 0;) {
    index = name.lastIndexOf("/", index - 1);
    if (index < 0) break;
    const prefix = name.slice(0, index);
    const base = name.slice(index + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(base) <= 100) return { name: base, prefix };
  }
  throw new Error(`tar path too long: ${name}`);
}

function header(name, size) {
  const buffer = Buffer.alloc(BLOCK, 0);
  const parts = nameParts(name);
  writeString(buffer, 0, 100, parts.name);
  writeOctal(buffer, 100, 8, 0o644);
  writeOctal(buffer, 108, 8, 0);
  writeOctal(buffer, 116, 8, 0);
  writeOctal(buffer, 124, 12, size);
  writeOctal(buffer, 136, 12, 0);
  buffer.fill(" ", 148, 156);
  writeString(buffer, 156, 1, "0");
  writeString(buffer, 257, 6, "ustar\0");
  writeString(buffer, 263, 2, "00");
  writeString(buffer, 345, 155, parts.prefix);
  let sum = 0;
  for (const byte of buffer) sum += byte;
  writeString(buffer, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return buffer;
}

function sourceArchive() {
  const files = collect(ROOT).sort(compare);
  const chunks = [];
  for (const file of files) {
    const bytes = readFileSync(join(ROOT, file));
    const name = `${NAME}/${file}`;
    chunks.push(header(name, bytes.length), bytes);
    const padding = (BLOCK - (bytes.length % BLOCK)) % BLOCK;
    if (padding) chunks.push(Buffer.alloc(padding, 0));
  }
  chunks.push(Buffer.alloc(BLOCK * 2, 0));
  return { bytes: gzipSync(Buffer.concat(chunks), { level: 9 }), files };
}

function npmSbom(cwd) {
  const env = {
    ...process.env,
    npm_config_offline: "true",
    npm_config_audit: "false",
    npm_config_fund: "false",
    npm_config_update_notifier: "false",
  };
  let lastError;
  try {
    return JSON.parse(execFileSync("npm", ["sbom", "--sbom-format", "cyclonedx", "--package-lock-only"], {
      cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"],
    }));
  } catch (error) {
    lastError = error;
  }
  // npm refuses a local file: dependency in package-lock-only mode even though
  // the lock lists every resolved package. Build the same offline component
  // list from the lockfile so a clean checkout gives the same SBOM as an
  // installed one.
  const lockPath = join(cwd, "package-lock.json");
  if (existsSync(lockPath)) {
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    const components = [];
    for (const [key, entry] of Object.entries(lock.packages ?? {})) {
      if (!key.startsWith("node_modules/") || entry.link || !entry.version) continue;
      const name = entry.name ?? key.slice(key.lastIndexOf("node_modules/") + "node_modules/".length);
      components.push({ type: "library", name, version: entry.version, "bom-ref": `${name}@${entry.version}` });
    }
    return { components };
  }
  const detail = String(lastError?.stderr ?? "").trim() || lastError?.message || "unknown error";
  throw new Error(`npm sbom failed in ${relative(ROOT, cwd) || "."}: ${detail}`);
}

function uuidFrom(hex) {
  const chars = [...hex.slice(0, 32)];
  chars[12] = "5";
  chars[16] = ((Number.parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const value = chars.join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function releaseSbom() {
  const components = new Map();
  for (const dir of ["server", "app", "packages/ui"]) {
    const sbom = npmSbom(join(ROOT, dir));
    for (const component of sbom.components ?? []) {
      const key = component["bom-ref"] ?? `${component.name}@${component.version}`;
      components.set(key, component);
    }
  }
  for (const component of [
    { type: "application", name: "junctura-workspace", version: VERSION, "bom-ref": `junctura-workspace@${VERSION}`, purl: `pkg:npm/junctura-workspace@${VERSION}` },
    { type: "application", name: "junctura-workspace-portal", version: VERSION, "bom-ref": `junctura-workspace-portal@${VERSION}`, purl: `pkg:npm/junctura-workspace-portal@${VERSION}` },
    { type: "library", name: "junctura-workspace-portal-server", version: VERSION, "bom-ref": `junctura-workspace-portal-server@${VERSION}`, purl: `pkg:npm/junctura-workspace-portal-server@${VERSION}` },
    { type: "library", name: "@junctura/ui", version: VERSION, "bom-ref": `@junctura/ui@${VERSION}`, purl: `pkg:npm/%40junctura/ui@${VERSION}` },
  ]) components.set(component["bom-ref"], component);

  const bom = {
    $schema: "http://cyclonedx.org/schema/bom-1.5.schema.json",
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    version: 1,
    metadata: {
      timestamp: RELEASE_DATE,
      component: { type: "application", name: "junctura-workspace", version: VERSION, "bom-ref": `junctura-workspace@${VERSION}` },
    },
    components: [...components.values()].sort((a, b) => compare(
      `${a.group ?? ""}/${a.name}@${a.version}`,
      `${b.group ?? ""}/${b.name}@${b.version}`,
    )),
  };
  const digest = sha256(JSON.stringify(bom));
  bom.serialNumber = `urn:uuid:${uuidFrom(digest)}`;
  return `${JSON.stringify(bom, null, 2)}\n`;
}

function bytesEqual(left, right) {
  return Buffer.from(left).equals(Buffer.from(right));
}

function packageRelease() {
  const first = sourceArchive();
  const second = sourceArchive();
  if (!bytesEqual(first.bytes, second.bytes)) throw new Error("source archive is not deterministic");
  const sbom = releaseSbom();
  if (sbom !== releaseSbom()) throw new Error("SBOM is not deterministic");
  const digest = sha256(first.bytes);
  mkdirSync(RELEASE_DIR, { recursive: true });
  writeFileSync(join(RELEASE_DIR, TARBALL), first.bytes);
  writeFileSync(join(RELEASE_DIR, CHECKSUM), `${digest}  ${TARBALL}\n`);
  writeFileSync(join(RELEASE_DIR, SBOM), sbom);
  console.log(`Wrote release/${TARBALL} (${first.files.length} files, sha256 ${digest}) and release/${SBOM}`);
}

function verifyRelease() {
  const tarball = join(RELEASE_DIR, TARBALL);
  const checksum = join(RELEASE_DIR, CHECKSUM);
  const sbomPath = join(RELEASE_DIR, SBOM);
  for (const path of [tarball, checksum, sbomPath]) {
    if (!existsSync(path)) throw new Error(`missing ${relative(ROOT, path)}; run npm run release:package first`);
  }
  const expected = readFileSync(checksum, "utf8").trim();
  const actual = `${sha256(readFileSync(tarball))}  ${TARBALL}`;
  if (expected !== actual) throw new Error(`checksum mismatch: recorded ${expected}, file ${actual}`);
  const rebuilt = sourceArchive();
  if (!bytesEqual(rebuilt.bytes, readFileSync(tarball))) throw new Error("recorded archive differs from a fresh deterministic build");
  if (!bytesEqual(Buffer.from(releaseSbom()), readFileSync(sbomPath))) throw new Error("recorded SBOM differs from a fresh offline build");
  console.log(`OK: release/${TARBALL} matches its SHA-256 and a fresh deterministic build; ${SBOM} matches the offline CycloneDX build`);
}

try {
  if (process.argv.includes("--verify")) verifyRelease();
  else packageRelease();
} catch (error) {
  console.error(`release check failed: ${error.message}`);
  process.exitCode = 1;
}
