// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { expect, it, vi } from "vitest";
import { loadConfig } from "../src/config";

const config = {
  juncturaUrl: "https://gateway.example.test",
  issuer: "https://gateway.example.test/identity/realms/junctura",
  clientId: "workspace-test",
  oidcMode: "same-client",
};
const provenance = {
  consoleUrl: "https://console.example.test",
  ownerAppId: "00000000-0000-4000-8000-000000000001",
};

it("loads the optional provenance settings from the public config", async () => {
  const fetchJson = vi.fn<typeof fetch>(async () => Response.json({ ...config, provenance }));
  await expect(loadConfig(fetchJson)).resolves.toEqual({ ...config, provenance });
  expect(fetchJson).toHaveBeenCalledWith("config.json", { cache: "no-store" });
});

it.each([
  undefined,
  null,
  { consoleUrl: provenance.consoleUrl },
  { ownerAppId: provenance.ownerAppId },
  { ...provenance, consoleUrl: "ftp://console.example.test" },
  { ...provenance, consoleUrl: "https://" },
  { ...provenance, ownerAppId: "workspace-client" },
  { consoleUrl: "", ownerAppId: "" },
])("keeps the remaining config when provenance is missing or invalid (%j)", async value => {
  const fetchJson = vi.fn<typeof fetch>(async () => Response.json({ ...config, provenance: value }));
  await expect(loadConfig(fetchJson)).resolves.toEqual(config);
});
