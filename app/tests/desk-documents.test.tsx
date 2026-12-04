// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DeskApi } from "../src/desk";
import { DocumentsPage } from "../src/desk/documents";
import type { UnitDocument } from "../src/desk/data";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const failure = (status: number, code: string | null = null) => Object.assign(new Error("api"), { status, code });

const owned = (overrides: Partial<UnitDocument> = {}): UnitDocument => ({
  id: "6f7a8b9c-1111-4222-8333-444455556677",
  name: "ke-hoach.pdf",
  mediaType: "application/pdf",
  size: 184320,
  labels: ["ke-hoach"],
  ownerUnit: "truong",
  shared: false,
  sharedWith: null,
  record: null,
  uploadedBy: { displayName: "Nguyễn Văn A", unit: "truong" },
  uploadedAt: "2026-11-30T09:00:00Z",
  state: "available",
  ...overrides,
});

const shared = owned({
  id: "7a8b9c0d-1111-4222-8333-444455556677",
  name: "thong-bao.pdf",
  labels: ["thong-bao"],
  ownerUnit: "phong-giao-duc",
  shared: true,
  sharedWith: "truong",
});

const page = (items: readonly UnitDocument[], nextCursor: string | null = null) => ({ items, nextCursor });

function makeApi({ ownedPage = page([owned()]), ownedNext = page([owned({ id: "8b9c0d1e-1111-4222-8333-444455556677", name: "phu-luc.pdf" })], null), sharedPage = page([shared]), detail, postForm, patch}: {
  ownedPage?: ReturnType<typeof page>;
  ownedNext?: ReturnType<typeof page>;
  sharedPage?: ReturnType<typeof page>;
  detail?: UnitDocument;
  postForm?: (form: FormData, headers: Record<string, string>) => unknown;
  patch?: (path: string, body: unknown) => unknown;
} = {}) {
  const gets: string[] = [];
  const forms: { form: FormData; headers: Record<string, string> }[] = [];
  const patches: { path: string; body: unknown }[] = [];
  const api: DeskApi = {
    getJson: async path => {
      gets.push(path);
      if (path === "/api/unit-names") {
        return { items: [{ id: shared.ownerUnit, name: "Phòng Điều hành" }] } as never;
      }
      if (path === "/api/cases?limit=100") {
        return { items: [{ caseId: "9f1d2c3a-1111-4222-8333-444455556666", subject: "Hồ sơ mẫu" }], nextCursor: null } as never;
      }
      if (detail && path === `/api/documents/${detail.id}`) return detail as never;
      const url = new URL(path, "http://portal.local");
      if (url.searchParams.get("shared") === "true") return sharedPage as never;
      if (url.searchParams.get("cursor") === "next") return ownedNext as never;
      return ownedPage as never;
    },
    postJson: async () => { throw new Error("not used here"); },
    patchJson: async (path, body) => {
      patches.push({ path, body });
      const result = patch?.(path, body);
      if (result instanceof Error) throw result;
      return (result ?? owned()) as never;
    },
    getBlob: async () => new Blob(["pdf"], { type: "application/pdf" }),
    postBytes: async () => { throw new Error("not used here"); },
    postForm: async (_path, form, headers) => {
      forms.push({ form, headers });
      const result = postForm?.(form, headers);
      if (result instanceof Error) throw result;
      return (result ?? owned({ name: "moi.pdf" })) as never;
    },
  };
  return { api, gets, forms, patches };
}

const renderDocs = (api: DeskApi, staff = EDUCATION_OFFICER) =>
  renderDeskPack(EDUCATION_PACK, staff, <DocumentsPage />, api, () => {}, true);

describe("unit document library", () => {
  it("links only the opened document, using its own ID when it references a case", async () => {
    const detail = owned({
      record: { caseId: "9f1d2c3a-1111-4222-8333-444455556666", executionId: "linked-execution" },
    });
    const fake = makeApi({ detail, ownedPage: page([detail, shared]) });
    const provenance = { consoleUrl: "https://console.example.test", ownerAppId: "00000000-0000-4000-8000-000000000001" };
    renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <DocumentsPage focusId={detail.id} />, fake.api, () => {}, true, provenance);
    const links = await screen.findAllByRole("link", { name: /Xem nguồn gốc/ });
    expect(links.map(link => link.getAttribute("aria-label"))).toEqual([`Xem nguồn gốc của ${detail.id}`]);
    expect(links[0].getAttribute("href")).toBe(
      `https://console.example.test/#/lineage?ownerAppId=${provenance.ownerAppId}&collection=ws_unit_documents&id=${detail.id}`,
    );
    expect(fake.gets).toContain(`/api/documents/${detail.id}`);
  });

  it("hides provenance from the library and from an unconfigured document detail", async () => {
    const detail = owned();
    const fake = makeApi({ detail });
    const provenance = { consoleUrl: "https://console.example.test", ownerAppId: "00000000-0000-4000-8000-000000000001" };
    const library = renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <DocumentsPage />, fake.api, () => {}, true, provenance);
    await screen.findByText(detail.name);
    expect(screen.queryByRole("link", { name: /Xem nguồn gốc/ })).toBeNull();
    library.unmount();

    const focused = { ...detail, name: "chi-tiet.pdf" };
    const detailApi = makeApi({ detail: focused });
    renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <DocumentsPage focusId={focused.id} />, detailApi.api, () => {}, true);
    await screen.findByText(focused.name);
    expect(screen.queryByRole("link", { name: /Xem nguồn gốc/ })).toBeNull();
  });

  it("lists scanned documents, filters by label and pages through the cursor", async () => {
    const fake = makeApi({ ownedPage: page([owned()], "next") });
    renderDocs(fake.api);
    await screen.findByText("ke-hoach.pdf");
    expect(screen.getByText(s.documents.scanned)).toBeTruthy();
    expect(screen.getByText("ke-hoach")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(s.documents.labelFilter), { target: { value: "ke-hoach" } });
    fireEvent.click(screen.getByRole("button", { name: s.documents.filter }));
    await waitFor(() => expect(fake.gets.some(path => path.includes("label=ke-hoach"))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: s.documents.loadMore }));
    await screen.findByText("phu-luc.pdf");
    expect(fake.gets.some(path => path.includes("cursor=next"))).toBe(true);
  });

  it("shows shared documents without owner controls and reads them from the shared scope", async () => {
    const fake = makeApi();
    renderDocs(fake.api);
    await screen.findByText("ke-hoach.pdf");
    fireEvent.click(screen.getByRole("tab", { name: s.documents.tabShared }));
    await screen.findByText("thong-bao.pdf");
    expect(fake.gets.some(path => path.includes("shared=true"))).toBe(true);
    expect(screen.queryByRole("button", { name: s.documents.editLabels })).toBeNull();
    expect(await screen.findByText(new RegExp(`${s.documents.fromUnit} Phòng Điều hành`))).toBeTruthy();
  });

  it("uploads the file with labels, a linked case and a stable idempotency key", async () => {
    const fake = makeApi();
    renderDocs(fake.api);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["%PDF-1.7"], "ke-hoach.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText(s.documents.labelsLabel), { target: { value: "ke-hoach, nam-2026" } });
    await screen.findByRole("option", { name: /Hồ sơ mẫu/ });
    fireEvent.change(screen.getByLabelText(s.documents.recordLabel), { target: { value: "9f1d2c3a-1111-4222-8333-444455556666" } });
    fireEvent.click(screen.getByRole("button", { name: s.documents.submit }));
    await screen.findByText(s.documents.uploaded);
    expect(fake.forms.length).toBe(1);
    expect(fake.forms[0]?.headers["Idempotency-Key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(fake.forms[0]?.form.get("name")).toBe("ke-hoach.pdf");
    expect(fake.forms[0]?.form.get("labels")).toBe('["ke-hoach","nam-2026"]');
    expect(fake.forms[0]?.form.get("caseId")).toBe("9f1d2c3a-1111-4222-8333-444455556666");
  });

  it("tells a scan rejection in plain Vietnamese", async () => {
    const fake = makeApi({ postForm: () => failure(422, "malware_detected") });
    renderDocs(fake.api);
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "x.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: s.documents.submit }));
    await screen.findByText(s.documents.malware);
  });

  it("edits labels and the read share as the owning unit", async () => {
    const fake = makeApi({ patch: (_path, body) => {
      const input = body as { labels?: string[]; sharedUnit?: string | null };
      return input.labels ? owned({ labels: input.labels }) : owned({ sharedWith: input.sharedUnit ?? null });
    } });
    renderDocs(fake.api);
    await screen.findByText("ke-hoach.pdf");
    const item = screen.getByRole("listitem");

    fireEvent.click(within(item).getByRole("button", { name: s.documents.editLabels }));
    fireEvent.change(within(item).getByLabelText(s.documents.labelsLabel), { target: { value: "moi" } });
    fireEvent.click(within(item).getByRole("button", { name: s.documents.saveLabels }));
    await waitFor(() => expect(fake.patches[0]).toEqual({ path: `/api/documents/${owned().id}`, body: { labels: ["moi"] } }));
    await screen.findByText("moi");

    fireEvent.change(within(item).getByLabelText(s.documents.shareLabel), { target: { value: "phong-giao-duc" } });
    fireEvent.click(within(item).getByRole("button", { name: s.documents.saveShare }));
    await waitFor(() => expect(fake.patches[1]).toEqual({ path: `/api/documents/${owned().id}`, body: { sharedUnit: "phong-giao-duc" } }));
    await screen.findByText(new RegExp(`${s.documents.sharedWith}`));
    expect((within(item).getByLabelText(s.documents.shareLabel) as HTMLInputElement).value).toBe("");
    fireEvent.click(within(item).getByRole("button", { name: s.documents.revokeShare }));
    await waitFor(() => expect(fake.patches[2].body).toEqual({ sharedUnit: null }));
    await waitFor(() => expect(screen.queryByText(new RegExp(`${s.documents.sharedWith}`))).toBeNull());
  });

  it("keeps the upload form in the caller's selected unit", async () => {
    const fake = makeApi();
    renderDocs(fake.api, staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"]));
    await screen.findByText("ke-hoach.pdf");
    expect(screen.getByText(s.documents.formTitle)).toBeTruthy();
  });
});
