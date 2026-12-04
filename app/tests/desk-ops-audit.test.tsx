// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { type DeskApi } from "../src/desk";
import { DATA_ROUTES, dataPageFor } from "../src/desk/d";
import { OperationsReport } from "../src/desk/d/report";
import {
  auditExportPath,
  auditListPath,
  EMPTY_AUDIT_FILTERS,
  operationsCsv,
  type AuditEntry,
  type AuditEventPage,
  type AuditVerification,
  type OperationsSummary,
} from "../src/desk/d/reporting";
import { dataStrings as d } from "../src/desk/d/strings";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const failure = (status: number, code: string | null = null) => Object.assign(new Error("api"), { status, code });

interface Handlers {
  get?: (path: string) => unknown;
  post?: (path: string, body: unknown) => unknown;
  blob?: (path: string) => unknown;
}

function makeApi(handlers: Handlers = {}) {
  const gets: string[] = [];
  const posts: { path: string; body: unknown }[] = [];
  const blobs: string[] = [];
  const api: DeskApi = {
    getJson: async path => {
      gets.push(path);
      if (path === "/api/unit-names") {
        return { items: Object.entries(UNIT_NAMES).map(([id, name]) => ({ id, name })) } as never;
      }
      const result = handlers.get ? handlers.get(path) : {};
      if (result instanceof Error) throw result;
      return result as never;
    },
    postJson: async (path, body) => {
      posts.push({ path, body });
      const result = handlers.post ? handlers.post(path, body) : {};
      if (result instanceof Error) throw result;
      return result as never;
    },
    patchJson: async () => { throw new Error("not used here"); },
    getBlob: async path => {
      blobs.push(path);
      const result = handlers.blob ? handlers.blob(path) : new Blob();
      if (result instanceof Error) throw result;
      return result as Blob;
    },
    postBytes: async () => { throw new Error("not used here"); },
    postForm: async () => { throw new Error("not used here"); },
  };
  return { api, gets, posts, blobs };
}

const COORDINATOR = staffOf("phong-dieu-hanh", ["/phong-dieu-hanh/dieu-hanh"], true);
const UNIT_NAMES: Record<string, string> = {
  "truong-a": "Trường A",
  "truong-b": "Trường B",
  "phong-dieu-hanh": "Phòng Điều hành",
};

const blobBytes = (blob: Blob): Promise<Uint8Array> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
  reader.onerror = () => reject(reader.error);
  reader.readAsArrayBuffer(blob);
});

const renderPage = (page: ReactNode, api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, COORDINATOR, page, api);

const SOURCE = {
  resource: "workflow_executions",
  scope: "delegated-participant",
  tenantId: "junctura",
  appId: "22222222-2222-4222-8222-222222222222",
  groupBy: [] as string[],
  from: null,
  to: null,
  status: null,
  definitionKey: null,
};

const OPERATIONS: OperationsSummary = {
  resource: "workflow_executions",
  generatedAt: "2026-11-20T10:00:00.000Z",
  total: { count: 9, source: { ...SOURCE }, query: "/v1/workflows/executions:aggregate" },
  dimensions: [
    {
      id: "status", groupBy: "status", query: "/v1/workflows/executions:aggregate?groupBy=status",
      source: { ...SOURCE, groupBy: ["status"] },
      items: [{ key: ["running"], count: 5 }, { key: ["completed"], count: 4 }],
    },
    {
      id: "recordType", groupBy: "definitionKey", query: "/v1/workflows/executions:aggregate?groupBy=definitionKey",
      source: { ...SOURCE, groupBy: ["definitionKey"] },
      items: [{ key: ["chuyentruong"], count: 6 }, { key: ["capbansaohocba"], count: 3 }],
    },
    {
      id: "senderUnit", groupBy: "senderUnit", query: "/v1/workflows/executions:aggregate?groupBy=senderUnit",
      source: { ...SOURCE, groupBy: ["senderUnit"] },
      items: [{ key: ["truong-a"], count: 5 }, { key: ["truong-b"], count: 4 }],
    },
    {
      id: "receiverUnit", groupBy: "receiverUnit", query: "/v1/workflows/executions:aggregate?groupBy=receiverUnit",
      source: { ...SOURCE, groupBy: ["receiverUnit"] },
      items: [{ key: ["phong-dieu-hanh"], count: 9 }],
    },
    {
      id: "day", groupBy: "startDay", query: "/v1/workflows/executions:aggregate?groupBy=startDay",
      source: { ...SOURCE, groupBy: ["startDay"] },
      items: [{ key: ["2026-11-19"], count: 4 }, { key: ["2026-11-20"], count: 5 }],
    },
  ],
};

const ENTRY: AuditEntry = {
  eventId: "11111111-1111-4111-8111-111111111111",
  occurredAt: "2026-11-20T09:00:00.000Z",
  action: "case.opened",
  unit: "truong-a",
  subjectId: "subject-7",
  outcome: "success",
  reason: "Đã mở hồ sơ",
  resourceRef: { type: "workflowExecution", id: "exec-1" },
};

const AUDIT_PAGE: AuditEventPage = { items: [ENTRY], nextCursor: null };

const VERIFIED: AuditVerification = {
  verified: false,
  entries: 12,
  newlySealed: 2,
  headHash: null,
  firstBreak: { chainSeq: 9, eventId: "33333333-3333-4333-8333-333333333333", reason: "content_modified" },
  verifiedAt: "2026-11-20T09:59:00.000Z",
};

describe("space D operations and audit routes", () => {
  it("registers the audit inspection page and keeps the existing operations pages", () => {
    expect(DATA_ROUTES.map(route => route.path)).toContain("/dieu-hanh/doi-soat");
    expect(dataPageFor("/dieu-hanh/doi-soat")).not.toBeNull();
    expect(dataPageFor("/dieu-hanh")).not.toBeNull();
    expect(dataPageFor("/dieu-hanh/trao-doi")).not.toBeNull();
  });
});

describe("operations report", () => {
  it("renders the aggregate total, every dimension and the replayable source", async () => {
    const view = renderPage(<OperationsReport summary={OPERATIONS} />, makeApi().api);
    expect(screen.getByText(d.report.total)).toBeTruthy();
    expect(view.container.textContent).toContain("9");
    expect(screen.getByText("Đang chạy")).toBeTruthy();
    expect(screen.getByText("Hoàn tất")).toBeTruthy();
    expect(screen.getByText("Hồ sơ chuyển trường")).toBeTruthy();
    expect(await screen.findByText("Trường A")).toBeTruthy();
    expect(screen.getByText("19/11/2026")).toBeTruthy();
    expect(view.container.textContent).toContain(d.report.source);
    expect(view.container.textContent).toContain("/v1/workflows/executions:aggregate?groupBy=status");
    expect(screen.getByRole("button", { name: d.report.download })).toBeTruthy();
  });

  it("builds a UTF-8 BOM spreadsheet whose numbers and labels equal the screen", async () => {
    const csv = operationsCsv(OPERATIONS, EDUCATION_PACK, id => UNIT_NAMES[id] ?? id);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe("Chiều thống kê,Giá trị,Số hồ sơ");
    expect(lines).toContain("Tổng số,,9");
    expect(lines).toContain("Trạng thái,Đang chạy,5");
    expect(lines).toContain("Trạng thái,Hoàn tất,4");
    expect(lines).toContain("Loại hồ sơ,Hồ sơ chuyển trường,6");
    expect(lines).toContain("Đơn vị gửi,Trường A,5");
    expect(lines).toContain("Đơn vị nhận,Phòng Điều hành,9");
    expect(lines).toContain("Ngày bắt đầu (UTC),19/11/2026,4");
    // The rows shown by the component are exactly these rows; a repeated label
    // appears once per dimension and carries the same count in both outputs.
    const view = renderPage(<OperationsReport summary={OPERATIONS} />, makeApi().api);
    await screen.findByText("Trường A");
    for (const line of lines.slice(1)) {
      const [, label, count] = line.split(",");
      expect(view.container.textContent).toContain(label);
      expect(view.container.textContent).toContain(count);
    }
  });

  it("downloads the very CSV the report shows, with a UTF-8 BOM", async () => {
    const created: Blob[] = [];
    const create = vi.fn((blob: Blob) => { created.push(blob); return "blob:csv"; });
    const revoke = vi.fn();
    const originalCreate = Object.getOwnPropertyDescriptor(URL, "createObjectURL");
    const originalRevoke = Object.getOwnPropertyDescriptor(URL, "revokeObjectURL");
    Object.defineProperty(URL, "createObjectURL", { configurable: true, value: create });
    Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: revoke });
    try {
      renderPage(<OperationsReport summary={OPERATIONS} />, makeApi().api);
      fireEvent.click(screen.getByRole("button", { name: d.report.download }));
      await waitFor(() => expect(created).toHaveLength(1));
      const bytes = await blobBytes(created[0]);
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      const text = new TextDecoder().decode(bytes.slice(3));
      expect(text).toContain("Tổng số,,9");
      expect(text).toContain("Trạng thái,Đang chạy,5");
      expect(revoke).toHaveBeenCalled();
    } finally {
      if (originalCreate) Object.defineProperty(URL, "createObjectURL", originalCreate);
      else Reflect.deleteProperty(URL, "createObjectURL");
      if (originalRevoke) Object.defineProperty(URL, "revokeObjectURL", originalRevoke);
      else Reflect.deleteProperty(URL, "revokeObjectURL");
    }
  });

  it("names the scope, filters and group dimension of a reproducible source", () => {
    const view = renderPage(<OperationsReport summary={OPERATIONS} />, makeApi().api);
    expect(view.container.textContent).toContain("workflow_executions");
    expect(view.container.textContent).toContain("phạm vi tham gia");
    expect(view.container.textContent).toContain("nhóm theo status");
    expect(view.container.textContent).toContain("nhóm theo startDay");
    expect(view.container.textContent).toContain("không lọc");
  });

  it("shows its own refusal with a retry instead of fake zeros", () => {
    renderPage(
      <OperationsReport summary={null} error={failure(503, "junctura_unavailable")} onRetry={() => {}} />,
      makeApi().api,
    );
    expect(screen.getByText(d.report.failed)).toBeTruthy();
    expect(screen.getByRole("button", { name: s.errors.retry })).toBeTruthy();
    expect(screen.queryByText(d.report.download)).toBeNull();
  });
});

describe("audit inspection page", () => {
  it("lists the inspection result and sends the unit filter under its DX-OS name", async () => {
    const fake = makeApi({ get: path => path.startsWith("/api/audit/events") ? AUDIT_PAGE : {} });
    renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText("case.opened");
    await screen.findByRole("button", { name: d.audit.search });
    expect(fake.gets[0]).toBe("/api/audit/events?limit=50");
    expect(await screen.findByText("Trường A")).toBeTruthy();
    expect(screen.getByText("subject-7")).toBeTruthy();
    expect(screen.getByText("Đã mở hồ sơ")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(d.audit.unit), { target: { value: "truong-a" } });
    fireEvent.change(screen.getByLabelText(d.audit.action), { target: { value: "case.opened" } });
    fireEvent.change(screen.getByLabelText(d.audit.subject), { target: { value: "subject-7" } });
    fireEvent.change(screen.getByLabelText(d.audit.from), { target: { value: "2026-11-19T00:00" } });
    fireEvent.change(screen.getByLabelText(d.audit.to), { target: { value: "2026-11-20T00:00" } });
    fireEvent.click(screen.getByRole("button", { name: d.audit.search }));
    await waitFor(() => expect(fake.gets.filter(path => path.startsWith("/api/audit/")).length).toBeGreaterThan(1));
    const url = new URL(`http://portal${fake.gets.at(-1)}`);
    expect(url.searchParams.get("unit")).toBe("truong-a");
    expect(url.searchParams.get("auditUnit")).toBeNull();
    expect(url.searchParams.get("action")).toBe("case.opened");
    expect(url.searchParams.get("subjectId")).toBe("subject-7");
    expect(url.searchParams.get("from")).toBe(new Date("2026-11-19T00:00").toISOString());
    expect(url.searchParams.get("to")).toBe(new Date("2026-11-20T00:00").toISOString());
    expect(url.searchParams.get("limit")).toBe("50");
  }, 15_000);

  it("rejects an invalid filter before any request and keeps the initial result", async () => {
    const fake = makeApi({ get: path => path.startsWith("/api/audit/events") ? AUDIT_PAGE : {} });
    renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText("case.opened");
    await screen.findByRole("button", { name: d.audit.search });
    fireEvent.change(screen.getByLabelText(d.audit.unit), { target: { value: "Truong A" } });
    fireEvent.click(screen.getByRole("button", { name: d.audit.search }));
    await screen.findByText(d.audit.filterInvalid);
    expect(fake.gets.filter(path => path.startsWith("/api/audit/"))).toHaveLength(1);
  });

  it("shows the verification verdict, the chain head and the first break", async () => {
    const fake = makeApi({
      get: path => path.startsWith("/api/audit/events") ? AUDIT_PAGE : {},
      post: path => path === "/api/audit/verify" ? VERIFIED : {},
    });
    const view = renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText("case.opened");
    await screen.findByRole("button", { name: d.audit.verify });
    fireEvent.click(screen.getByRole("button", { name: d.audit.verify }));
    await screen.findByText(d.audit.broken);
    expect(fake.posts).toEqual([{ path: "/api/audit/verify", body: {} }]);
    expect(screen.getByText(d.audit.verifyNoHead)).toBeTruthy();
    expect(view.container.textContent).toContain("9 — Nội dung một mục đã bị sửa");
  });

  it("reports a verification refusal in plain Vietnamese", async () => {
    const fake = makeApi({
      get: path => path.startsWith("/api/audit/events") ? AUDIT_PAGE : {},
      post: () => failure(403, "forbidden"),
    });
    renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText("case.opened");
    await screen.findByRole("button", { name: d.audit.verify });
    fireEvent.click(screen.getByRole("button", { name: d.audit.verify }));
    await screen.findByText(d.audit.verifyForbidden);
  });

  it("downloads the authorized NDJSON with the same filters as the list", async () => {
    const head = `{"type":"chainHead","sequence":7,"hash":"sha256:${"a".repeat(64)}"}\n`;
    const fake = makeApi({
      get: path => path.startsWith("/api/audit/events") ? AUDIT_PAGE : {},
      blob: path => path.startsWith("/api/audit/export") ? new Blob([head], { type: "application/x-ndjson" }) : new Blob(),
    });
    renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText("case.opened");
    await screen.findByRole("button", { name: d.audit.search });
    fireEvent.change(screen.getByLabelText(d.audit.unit), { target: { value: "truong-a" } });
    fireEvent.click(screen.getByRole("button", { name: d.audit.search }));
    await waitFor(() => expect(fake.gets.some(path => path.includes("unit=truong-a"))).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: d.audit.export }));
    await waitFor(() => expect(fake.blobs).toHaveLength(1));
    expect(fake.blobs[0]).toBe(auditExportPath({ ...EMPTY_AUDIT_FILTERS, unit: "truong-a" }));
  });

  it("shows a clear refusal page and no inspection controls when Core denies audit.read", async () => {
    const fake = makeApi({ get: () => failure(403, "forbidden") });
    renderPage(dataPageFor("/dieu-hanh/doi-soat")!, fake.api);
    await screen.findByText(d.audit.forbiddenTitle);
    expect(screen.getByText(d.audit.forbidden)).toBeTruthy();
    expect(screen.queryByLabelText(d.audit.unit)).toBeNull();
    expect(screen.queryByRole("button", { name: d.audit.verify })).toBeNull();
    expect(fake.gets.filter(path => path.startsWith("/api/audit/"))).toEqual(["/api/audit/events?limit=50"]);
  });

  it("keeps the list path helper aligned with the page's filters", () => {
    expect(auditListPath({ ...EMPTY_AUDIT_FILTERS, unit: "truong-a", action: "case.opened" }))
      .toBe("/api/audit/events?unit=truong-a&action=case.opened&limit=50");
  });
});
