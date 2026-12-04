// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ProvenanceLink, provenanceHref } from "../src";

const config = {
  consoleUrl: " https://console.example.test/portal///?old=1#other ",
  ownerAppId: "00000000-0000-4000-8000-000000000001",
  collection: "example_records",
};

it("uses the Console route and encodes the Core record ID", () => {
  const recordId = "đ /+?&#";
  render(<ProvenanceLink {...config} recordId={recordId} />);
  const link = screen.getByRole("link", { name: `Xem nguồn gốc của ${recordId}` });
  expect(link.textContent).toBe("Xem nguồn gốc");
  expect(link.getAttribute("href")).toBe(
    `https://console.example.test/portal/#/lineage?ownerAppId=${config.ownerAppId}&collection=example_records&id=%C4%91+%2F%2B%3F%26%23`,
  );
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
});

it("strips a very long run of trailing slashes without backtracking", () => {
  const start = performance.now();
  const href = provenanceHref({ ...config, consoleUrl: `https://console.example.test/${"/".repeat(200_000)}`, id: "r1" });
  expect(href).toBe(`https://console.example.test/#/lineage?ownerAppId=${config.ownerAppId}&collection=example_records&id=r1`);
  expect(performance.now() - start).toBeLessThan(1000);
});

it.each([
  { consoleUrl: undefined },
  { ownerAppId: undefined },
  { consoleUrl: "javascript:alert(1)" },
  { ownerAppId: "client-id" },
  { collection: "Invalid collection" },
  { id: "" },
])("omits invalid targets (%j)", overrides => {
  const { id, ...target } = { ...config, id: "record-1", ...overrides };
  expect(provenanceHref({ ...target, id })).toBeNull();
  render(<ProvenanceLink {...target} recordId={id} />);
  expect(screen.queryByRole("link")).toBeNull();
});
