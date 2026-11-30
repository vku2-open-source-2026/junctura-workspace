// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Shared helpers of the real-stack acceptance script (issue #27): HTTP calls,
// Keycloak sign-in, retries and bounded logging. Nothing here prints or stores
// an access token or a password outside the caller-provided private directory.
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

export { randomUUID };

export const json = async (response, expected, label) => {
  const text = await response.text();
  if (!expected.includes(response.status)) {
    let detail = "";
    try {
      const parsed = JSON.parse(text);
      detail = typeof parsed?.error === "string" ? ` ${parsed.error}` : "";
    } catch { /* the body is optional */ }
    throw new Error(`${label}: HTTP ${response.status}${detail}`);
  }
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label}: the response is not JSON`);
  }
};

export async function call(base, path, { method = "GET", token, body, headers = {}, expected = [200] } = {}) {
  const response = await fetch(new URL(path, base), {
    method,
    redirect: "error",
    headers: {
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(60_000),
  });
  return { response, value: await json(response, expected, `${method} ${new URL(path, base).pathname}`) };
}

export const bearer = token => ({ Authorization: `Bearer ${token}` });

/** Deployment units to keep: the recorded set plus the newly installed pack's units. */
export function mergeDeploymentUnits(existing, units) {
  const values = [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(units) ? units : [])]
    .filter(unit => typeof unit === "string" && unit);
  return [...new Set(values)].sort();
}

/** RFC 6238 TOTP over the stored Keycloak secret; the console admin flow requires it. */
/**
 * Keycloak rejects a TOTP code that was already accepted for the same user, and
 * the acceptance steps run as separate processes, so the last code used per
 * secret is remembered in the temp directory and reused codes wait for the next
 * 30-second window.
 */
export async function freshTotp(secret) {
  const { createHash } = await import("node:crypto");
  const { readFileSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const marker = `${tmpdir()}/junctura-acceptance-totp-${createHash("sha256").update(secret).digest("hex").slice(0, 16)}`;
  let last = "";
  try { last = readFileSync(marker, "utf8"); } catch { /* first use */ }
  let code = totp(secret);
  while (code === last) {
    await new Promise(resolve => setTimeout(resolve, 30_000 - (Date.now() % 30_000) + 500));
    code = totp(secret);
  }
  writeFileSync(marker, code, { mode: 0o600 });
  return code;
}

export function totp(secret, now = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const digest = createHmac("sha1", secret).update(counter).digest();
  const offset = digest.at(-1) & 0xf;
  return ((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, "0");
}

/** Password grant of the Console client; the console-admin role requires a valid OTP. */
export async function consoleToken(issuer, username, password, otp) {
  const response = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "password",
      client_id: "junctura-console",
      username,
      password,
      ...(otp ? { otp } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const value = await json(response, [200], "Console password grant");
  if (typeof value?.access_token !== "string" || !value.access_token) throw new Error("Console password grant returned no token");
  return value.access_token;
}

/**
 * Authorization-code + PKCE sign-in through the application OIDC client. The
 * app is registered for the test stack; the returned token carries the app as
 * `azp`, which is what the Workspace verifier and DX-OS token exchange expect.
 */
export async function appToken(issuer, { clientId, clientSecret, username, password, redirectUri }) {
  const verifier = randomBytes(32).toString("base64url");
  const query = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    scope: "openid",
    redirect_uri: redirectUri,
    code_challenge_method: "S256",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
  });
  const page = await fetch(`${issuer}/protocol/openid-connect/auth?${query}`, { redirect: "manual" });
  if (page.status !== 200 || !page.headers.get("set-cookie")) throw new Error(`Sign-in page failed (${page.status})`);
  const cookies = page.headers.getSetCookie().map(value => value.split(";", 1)[0]).join("; ");
  const action = (await page.text()).match(/<form[^>]*action="([^"]+)"/);
  if (!action) throw new Error("Sign-in form not found");
  const signed = await fetch(action[1].replaceAll("&amp;", "&"), {
    method: "POST",
    redirect: "manual",
    headers: { Cookie: cookies },
    body: new URLSearchParams({ username, password, credentialId: "" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (signed.status !== 302 || !signed.headers.get("location")) throw new Error(`Sign-in failed (${signed.status})`);
  const code = new URL(signed.headers.get("location")).searchParams.get("code");
  if (!code) throw new Error("Sign-in returned no authorization code");
  const token = await fetch(`${issuer}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const value = await json(token, [200], "Authorization-code exchange");
  if (typeof value?.access_token !== "string" || !value.access_token) throw new Error("Authorization-code exchange returned no token");
  return value.access_token;
}

/** One user's session, renewed by signing in again when the short-lived token expires. */
export function sessionFor({ issuer, clientId, clientSecret, redirectUri, username, password }) {
  let token = null;
  return {
    username,
    async token() {
      token ??= await appToken(issuer, { clientId, clientSecret, username, password, redirectUri });
      return token;
    },
    clear() {
      token = null;
    },
  };
}

export async function waitFor(label, run, { timeoutMs = 45_000, intervalMs = 500 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    try {
      const value = await run();
      if (value) return value;
      last = null;
    } catch (error) {
      last = error;
    }
    if (Date.now() >= deadline) {
      throw new Error(`${label}: timed out${last ? ` (${last.message})` : ""}`);
    }
    await new Promise(resolve => setTimeout(resolve, intervalMs));
  }
}

export async function writePrivateJson(path, value) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export async function writePublicJson(path, value) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644 });
}

export async function readJsonFile(path) {
  return JSON.parse(await readFile(path, "utf8"));
}

/** A stable, non-sensitive identifier for log titles and fixture subjects. */
export const uniqueLabel = prefix => `${prefix}-${new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}`;

/** Bounded evidence line: never pass a token, password or raw env value here. */
export function evidenceLine(check, outcome, detail) {
  return { check, outcome, detail: String(detail ?? "").slice(0, 500) };
}
