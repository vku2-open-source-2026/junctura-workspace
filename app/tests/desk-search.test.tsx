// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { deskPageFor, type DeskApi } from "../src/desk";
import type { SearchItem } from "../src/desk/data";
import { readHash } from "../src/router";
import { SearchPage } from "../src/desk/search";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, renderDeskPack } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const NOTICE_ID = "aa0b1c2d-3333-4444-8555-666677778899";
const DOCUMENT_ID = "6f7a8b9c-1111-4222-8333-444455556677";

const items: SearchItem[] = [
  {
    type: "case",
    id: CASE_ID,
    title: "Chuyển trường cho em An",
    subtitle: "Chuyển trường",
    target: { kind: "case", caseId: CASE_ID, executionId: "chuyen-truong:12:1" },
  },
  {
    type: "notice",
    id: NOTICE_ID,
    title: "Chuẩn bị số liệu",
    subtitle: "Các đơn vị gửi số liệu trước ngày 30/11.",
    target: { kind: "notice", noticeId: NOTICE_ID },
  },
  {
    type: "document",
    id: DOCUMENT_ID,
    title: "ke-hoach.pdf",
    subtitle: "ke-hoach",
    target: { kind: "document", documentId: DOCUMENT_ID },
  },
];

function makeApi(handler: (url: URL) => unknown) {
  const gets: string[] = [];
  const api: DeskApi = {
    getJson: async (path: string) => {
      gets.push(path);
      return handler(new URL(path, "http://portal.local")) as never;
    },
    postJson: async () => null,
    patchJson: async () => null as never,
    getBlob: async () => new Blob(),
    postBytes: async () => null as never,
    postForm: async () => null as never,
  };
  return { api, gets };
}

const renderSearch = (api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <SearchPage />, api, () => {}, true);

const search = (query: string) => {
  fireEvent.change(screen.getByLabelText(s.search.label), { target: { value: query } });
  fireEvent.click(screen.getByRole("button", { name: s.search.submit }));
};

describe("unified search", () => {
  it("opens the old hash route with a breadcrumb and no search menu item", () => {
    window.location.hash = "#/lam-viec/tim-kiem";
    const fake = makeApi(() => ({ items: [], nextCursor: null }));
    renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, deskPageFor(readHash()), fake.api, () => {}, true);
    expect(screen.getByRole("heading", { name: s.search.title })).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Vị trí hiện tại" })).getByText(s.search.title)).toBeTruthy();
    expect(within(screen.getByRole("navigation", { name: "Chức năng chính" })).queryByText(s.search.title)).toBeNull();
  });

  it("shows the empty state when nothing matches", async () => {
    const fake = makeApi(() => ({ items: [], nextCursor: null }));
    renderSearch(fake.api);
    search("không có");
    await screen.findByText(s.search.empty);
    const url = new URL(fake.gets.find(path => path.startsWith("/api/search?")) ?? "", "http://portal.local");
    expect(url.searchParams.get("q")).toBe("không có");
  });

  it("lists cases, notices and documents with links to their source records", async () => {
    const fake = makeApi(() => ({ items, nextCursor: null }));
    renderSearch(fake.api);
    search("chuyển");
    await screen.findByText("Chuyển trường cho em An");
    expect(screen.getByText("Chuẩn bị số liệu")).toBeTruthy();
    expect(screen.getByText("ke-hoach.pdf")).toBeTruthy();
    expect(screen.getAllByText(s.search.types.case).length).toBeGreaterThan(0);
    expect(screen.getAllByText(s.search.types.notice).length).toBeGreaterThan(0);
    expect(screen.getAllByText(s.search.types.document).length).toBeGreaterThan(0);
    const links = screen.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href")).filter(href => href?.startsWith("#/"))).toEqual([
      `#/ho-so/${CASE_ID}`,
      `#/lam-viec/bang-tin/${NOTICE_ID}`,
      `#/lam-viec/tai-lieu/${DOCUMENT_ID}`,
    ]);
  });

  it("filters by source and pages through the cursor", async () => {
    const fake = makeApi(url => {
      if (url.searchParams.get("type") === "document") {
        return url.searchParams.get("cursor") === "next"
          ? { items: [items[2]], nextCursor: null }
          : { items: [], nextCursor: "next" };
      }
      return { items, nextCursor: null };
    });
    renderSearch(fake.api);
    search("ke");
    await screen.findByText("Chuyển trường cho em An");
    fireEvent.click(screen.getByRole("tab", { name: s.search.types.document }));
    await screen.findByText(s.search.empty);
    fireEvent.click(screen.getByRole("button", { name: s.search.loadMore }));
    await screen.findByText("ke-hoach.pdf");
    expect(fake.gets.some(path => path.includes("type=document"))).toBe(true);
    expect(fake.gets.some(path => path.includes("cursor=next"))).toBe(true);
  });

  it("shows the answer of the latest query even when an earlier request is slower", async () => {
    let release: (value: unknown) => void = () => {};
    const pending = new Promise(resolve => { release = resolve; });
    const fake = makeApi(url => {
      if (url.searchParams.get("q") === "chậm") return pending;
      return { items: [items[0]], nextCursor: null };
    });
    renderSearch(fake.api);
    search("nhanh");
    await screen.findByText("Chuyển trường cho em An");
    fireEvent.change(screen.getByLabelText(s.search.label), { target: { value: "chậm" } });
    fireEvent.click(screen.getByRole("button", { name: s.search.submit }));
    release({ items: [items[1]], nextCursor: null });
    await screen.findByText("Chuẩn bị số liệu");
    expect(screen.queryByText("Chuyển trường cho em An")).toBeNull();
  });
});
