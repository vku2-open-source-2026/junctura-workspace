// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { isProvenanceConfig } from "@junctura/ui";

/** Runtime configuration, loaded from /config.json at startup (no secret is baked in). */
export interface PortalConfig {
  /** Base URL of the Junctura stack; empty means same origin (reverse proxy deployment). */
  juncturaUrl: string;
  /** OIDC issuer of the realm, for example https://<host>/identity/realms/junctura. */
  issuer: string;
  /** Public PKCE client of the portal; in same-client mode this must exactly equal JUNCTURA_APP_CLIENT_ID (the built-in fallback is only a placeholder; set it in config.json). */
  clientId: string;
  oidcMode?: "same-client";
  provenance?: { consoleUrl: string; ownerAppId: string };
}

const CLIENT_ID = /^[a-z0-9][a-z0-9_-]{0,62}$/;

/** Safe defaults for local development without a config.json (dev server proxies /v1 and /identity). */
export function fallbackConfig(origin = globalThis.location?.origin ?? ""): PortalConfig {
  return { juncturaUrl: "", issuer: `${origin}/identity/realms/junctura`, clientId: "workspace-portal-web" };
}

function valid(value: unknown): PortalConfig | null {
  if (!value || typeof value !== "object") return null;
  const { juncturaUrl, issuer, clientId, oidcMode, provenance } = value as Record<string, unknown>;
  if (oidcMode !== undefined && oidcMode !== "same-client") return null;
  if (typeof issuer !== "string" || !/^https?:\/\/.+/.test(issuer) || issuer.endsWith("/")) return null;
  if (typeof clientId !== "string" || !CLIENT_ID.test(clientId)) return null;
  if (juncturaUrl !== undefined && (typeof juncturaUrl !== "string" || (juncturaUrl !== "" && !/^https?:\/\/.+/.test(juncturaUrl)))) return null;
  const config: PortalConfig = { juncturaUrl: juncturaUrl ?? "", issuer, clientId, ...(oidcMode === "same-client" ? { oidcMode } : {}) };
  if (isProvenanceConfig(provenance)) {
    config.provenance = { consoleUrl: provenance.consoleUrl, ownerAppId: provenance.ownerAppId };
  }
  return config;
}

/** Reads /config.json; a missing or broken file falls back to the local defaults. */
export async function loadConfig(fetchJson: typeof fetch = fetch): Promise<PortalConfig> {
  try {
    const response = await fetchJson("config.json", { cache: "no-store" });
    if (response.ok) return valid(await response.json()) ?? fallbackConfig();
  } catch { /* fall through to defaults */ }
  return fallbackConfig();
}
