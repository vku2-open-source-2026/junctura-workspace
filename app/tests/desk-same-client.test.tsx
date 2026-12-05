// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The same-client desk of Workspace #15: list, open and detail run on the
// authorized `/api/cases*` routes (never the legacy gateway paths), the list
// exposes "Tải thêm" while the core reports a nextCursor — even on an empty
// filtered page — and the open form loads the authorized options with the
// actual receiver units, then creates the case with a retry key tied to the
// exact submitted payload (an unchanged draft retries with its key, a
// modified draft gets a new one). The summaries carry the contract's small
// subject field and never the submitted form input; the detail renders the
// core history (taskId/stepKey/unit/decision, completedAt) with its own
// Load More. The legacy public-client desk keeps its own behavior (covered by
// desk.test.tsx); the fixtures here are the two pack sectors, Education
// transfer and Health referral, with synthetic receiver units.
import { act, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { PortalApp } from "../src/App";
import { auth } from "../src/auth";
import { CaseDetailPage, ExecutionsPage, OpenCasePage, type DeskApi } from "../src/desk";
import { deskStrings as s } from "../src/desk/strings";
import type { CaseAttachment, CaseNoteEntry, CaseOptions, CaseSummary, Task } from "../src/desk/data";
import { EDUCATION_PACK, HEALTH_PACK, EDUCATION_OFFICER, fieldLabel, renderDeskPack, staffOf, workflowOf } from "./helpers";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  auth.clear("logout");
  window.location.hash = "";
});

// ---------------------------------------------------------------- fake DeskApi

interface PostCall {
  path: string;
  body: unknown;
  opts?: { idempotencyKey?: string };
}

interface FormCall {
  path: string;
  form: FormData;
  headers: Record<string, string>;
}

const makeApi = (options: {
  get?: (path: string) => unknown;
  post?: (path: string, body: unknown, opts?: { idempotencyKey?: string }) => unknown;
  form?: (path: string, form: FormData, headers: Record<string, string>) => unknown;
  blob?: (path: string) => Blob | Error;
}): { api: DeskApi; gets: string[]; posts: PostCall[]; forms: FormCall[]; blobs: string[] } => {
  const gets: string[] = [];
  const posts: PostCall[] = [];
  const forms: FormCall[] = [];
  const blobs: string[] = [];
  return {
    gets,
    posts,
    forms,
    blobs,
    api: {
      getJson: async path => {
        gets.push(path);
        const result = options.get?.(path);
        if (result instanceof Error) throw result;
        return (result ?? {}) as never;
      },
      postJson: async (path, body, opts) => {
        posts.push({ path, body, opts });
        const result = options.post?.(path, body, opts);
        if (result instanceof Error) throw result;
        return (result ?? null) as never;
      },
      patchJson: async () => { throw new Error("not used here"); },
      getBlob: async path => {
        blobs.push(path);
        const result = options.blob?.(path);
        if (result instanceof Error) throw result;
        return (result ?? new Blob()) as never;
      },
      postBytes: async () => { throw new Error("not used here"); },
      postForm: async (path, form, headers) => {
        forms.push({ path, form, headers });
        const result = options.form?.(path, form, headers);
        if (result instanceof Error) throw result;
        return (result ?? null) as never;
      },
    },
  };
};

const renderSameClient = (pack: typeof EDUCATION_PACK, ui: ReactElement, api: DeskApi, staff = EDUCATION_OFFICER) =>
  renderDeskPack(pack, staff, ui, api, () => {}, true);

// ---------------------------------------------------------------- fixtures

const EDU_WORKFLOW = workflowOf(EDUCATION_PACK, "chuyentruong");

const educationOptions: CaseOptions = {
  senderUnit: { id: "truong-tieu-hoc-a1", name: "Tiểu học A1" },
  unitTypes: EDUCATION_PACK.unitTypes,
  groups: EDUCATION_PACK.groups,
  workflows: [
    {
      id: EDU_WORKFLOW.id,
      name: EDU_WORKFLOW.name,
      recordType: EDU_WORKFLOW.recordType,
      recordTypeName: "Hồ sơ chuyển trường",
      senderGroups: [...EDU_WORKFLOW.senderGroups],
      receiverGroups: [...EDU_WORKFLOW.receiverGroups],
      openRole: EDU_WORKFLOW.open.role,
      openForm: { fields: [...EDU_WORKFLOW.open.form.fields] },
      receiverUnitTypes: [...EDU_WORKFLOW.receiverUnitTypes],
      receiverUnits: [
        { id: "phong-giao-duc-huyen-a", name: "Phòng Giáo dục Huyện A", unitType: "phong-giao-duc" },
      ],
      dueInDays: 2,
    },
  ],
};

const healthOptions: CaseOptions = {
  senderUnit: { id: "tram-y-te-y", name: "Trạm Y tế xã Y" },
  unitTypes: [{ id: "tram-y-te", name: "Trạm Y tế" }, { id: "benh-vien", name: "Bệnh viện" }],
  groups: [{ id: "y-ta", name: "Y tá, y sĩ" }, { id: "bac-si", name: "Bác sĩ" }],
  workflows: [
    {
      id: "chuyentuyen",
      name: "Chuyển tuyến",
      recordType: "chuyen-tuyen",
      recordTypeName: "Hồ sơ chuyển tuyến",
      senderGroups: ["y-ta"],
      receiverGroups: ["y-ta", "bac-si"],
      openRole: "y-ta",
      openForm: { fields: [
        { id: "ly-do-chuyen-tuyen", label: "Lý do chuyển tuyến", type: "text-multiline", required: true },
        { id: "muc-uu-tien", label: "Mức ưu tiên", type: "select", options: ["Thường", "Khẩn", "Cấp cứu"] },
      ] },
      receiverUnitTypes: ["benh-vien", "tram-y-te"],
      receiverUnits: [{ id: "benh-vien-x", name: "Bệnh viện X", unitType: "benh-vien" }],
      dueInDays: 1,
    },
  ],
};

const CASE_ID = "9f1d2c3a-1111-4222-8333-444455556666";
const CASE_ID_2 = "8a4f2c76-8d1a-4e3f-b2c5-6a0e9d4f7c18";
const CASE_ID_3 = "7a1c9e02-4b6d-4c8e-9a12-3f5c8b70d201";
const SUBJECT_TEXT = "Hồ sơ của Trần Thị B";

const summary = (caseId: string, overrides: Partial<CaseSummary> = {}): CaseSummary => ({
  caseId,
  executionId: "chuyentruong:12:1",
  recordType: "chuyen-truong",
  status: "running",
  senderUnit: "truong-tieu-hoc-a1",
  receiverUnit: "phong-giao-duc-huyen-a",
  subject: SUBJECT_TEXT,
  dueAt: "2026-11-29T09:00:00Z",
  overdue: false,
  createdAt: "2026-11-27T09:00:00Z",
  updatedAt: "2026-11-27T09:00:00Z",
  ...overrides,
});

const DETAIL = {
  ...summary(CASE_ID),
  openedBy: { displayName: "Nguyễn Văn A", unit: "truong-tieu-hoc-a1" },
  input: { "ho-ten-hoc-sinh": "Trần Thị B", "lop-hien-tai": "4A", "truong-chuyen-den": "THCS A2" },
};

const HISTORY = {
  items: [{
    taskId: `${DETAIL.executionId}:task-1`, stepKey: "tiep-nhan-ho-so", unit: "phong-giao-duc-huyen-a",
    decision: "tu-choi-tiep-nhan", reason: "Hồ sơ thiếu thông tin.", completedAt: "2026-11-27T09:00:00Z",
  }],
  nextCursor: null,
};

const NOTE: CaseNoteEntry = {
  id: "6f0d1c6e-2b1f-4d6a-9a7c-3f1c2d4e5a6b",
  caseId: CASE_ID,
  executionId: DETAIL.executionId,
  text: "Đã bổ sung bản sao học bạ.",
  author: { displayName: "Nguyễn Văn A", unit: "truong-tieu-hoc-a1" },
  createdAt: "2026-11-27T10:00:00Z",
};

const FILE: CaseAttachment = {
  id: "7a2d3e4f-5b6c-4d7e-8f90-1a2b3c4d5e6f",
  caseId: CASE_ID,
  name: "ban-sao-hoc-ba.pdf",
  mediaType: "application/pdf",
  size: 2048,
  uploadedBy: { displayName: "Nguyễn Văn A", unit: "truong-tieu-hoc-a1" },
  uploadedAt: "2026-11-27T11:00:00Z",
};

const NOTES = { items: [NOTE], nextCursor: null };
const FILES = { items: [FILE], nextCursor: null };

const detailPaths = (caseId: string) => [
  `/api/cases/${caseId}`,
  `/api/cases/${caseId}/history`,
  `/api/cases/${caseId}/notes?limit=100`,
  `/api/cases/${caseId}/files?limit=100`,
];

const detailGet = (caseId: string) => (path: string): unknown => {
  if (path === "/api/tasks?limit=100") return { items: [], nextCursor: null };
  if (path === `/api/cases/${caseId}`) return DETAIL;
  if (path === `/api/cases/${caseId}/history`) return HISTORY;
  if (path === `/api/cases/${caseId}/notes?limit=100`) return NOTES;
  if (path === `/api/cases/${caseId}/files?limit=100`) return FILES;
  throw new Error(`unexpected ${path}`);
};

// ---------------------------------------------------------------- open case

const fillEducationForm = (subject = SUBJECT_TEXT) => {
  fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: subject } });
  fireEvent.change(screen.getByLabelText(fieldLabel("Họ tên học sinh")), { target: { value: "Trần Thị B" } });
  fireEvent.change(screen.getByLabelText(fieldLabel("Lớp hiện tại")), { target: { value: "4A" } });
  fireEvent.change(screen.getByLabelText(fieldLabel("Trường muốn chuyển đến")), { target: { value: "THCS A2" } });
};

describe("same-client open form", () => {
  it("loads the authorized options and creates the case on /api/cases with a stable retry key", async () => {
    const api = makeApi({
      get: path => (path === "/api/cases/options" ? educationOptions : {}),
      post: () => ({ ...summary(CASE_ID) }),
    });
    renderSameClient(EDUCATION_PACK, <OpenCasePage />, api.api);
    await screen.findByText(s.openCase.submit);
    expect(api.gets.filter(path => path.startsWith("/api/cases"))).toEqual(["/api/cases/options"]);
    const workflow = screen.getByLabelText(s.openCase.workflow) as HTMLSelectElement;
    expect([...workflow.options].map(option => option.value)).toEqual(["chuyentruong"]);
    const receiver = screen.getByLabelText(fieldLabel(s.openCase.receiver)) as HTMLSelectElement;
    expect([...receiver.options].map(option => option.textContent)).toEqual(["Phòng Giáo dục Huyện A"]);
    fillEducationForm();
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe("/api/cases");
    expect(api.posts[0].body).toEqual({
      recordType: "chuyen-truong",
      receiverUnit: "phong-giao-duc-huyen-a",
      subject: SUBJECT_TEXT,
      input: { "ho-ten-hoc-sinh": "Trần Thị B", "lop-hien-tai": "4A", "truong-chuyen-den": "THCS A2" },
    });
    expect(api.posts[0].opts?.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    await waitFor(() => expect(window.location.hash).toBe(`#/ho-so/${CASE_ID}`));
  });

  it("keeps the retry key of an unchanged draft and gives a modified draft a new one", async () => {
    const api = makeApi({
      get: path => (path === "/api/cases/options" ? educationOptions : {}),
      post: () => Object.assign(new Error("api"), { status: 503, code: "junctura_unavailable" }),
    });
    renderSameClient(EDUCATION_PACK, <OpenCasePage />, api.api);
    await screen.findByText(s.openCase.submit);
    fillEducationForm();
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(2));
    expect(api.posts[0].opts?.idempotencyKey).toBeTruthy();
    expect(api.posts[1].opts?.idempotencyKey).toBe(api.posts[0].opts?.idempotencyKey);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: "Hồ sơ đã sửa" } });
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(3));
    expect(api.posts[2].opts?.idempotencyKey).not.toBe(api.posts[0].opts?.idempotencyKey);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: SUBJECT_TEXT } });
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(4));
    expect(api.posts[3].opts?.idempotencyKey).toBe(api.posts[0].opts?.idempotencyKey);
    expect(api.posts[0].body).toEqual(api.posts[3].body);
  });

  it("blocks the submit while the subject or a required field is missing", async () => {
    const api = makeApi({
      get: path => (path === "/api/cases/options" ? educationOptions : {}),
      post: () => ({ ...summary(CASE_ID) }),
    });
    renderSameClient(EDUCATION_PACK, <OpenCasePage />, api.api);
    await screen.findByText(s.openCase.submit);
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await screen.findByText(s.openCase.subjectRequired);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: SUBJECT_TEXT } });
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await screen.findByText(s.openCase.requiredEmpty);
    expect(api.posts).toHaveLength(0);
  });

  it("leaves optional blank inputs out of the wire body", async () => {
    const api = makeApi({
      get: path => (path === "/api/cases/options" ? healthOptions : {}),
      post: () => ({ ...summary(CASE_ID), recordType: "chuyen-tuyen", receiverUnit: "benh-vien-x" }),
    });
    renderSameClient(HEALTH_PACK, <OpenCasePage />, api.api, staffOf("tram-y-te-y", ["/tram-y-te-y/y-ta"]));
    await screen.findByText(s.openCase.submit);
    const receiver = screen.getByLabelText(fieldLabel(s.openCase.receiver)) as HTMLSelectElement;
    expect([...receiver.options].map(option => option.textContent)).toEqual(["Bệnh viện X"]);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: "Hồ sơ của Bệnh nhân An" } });
    fireEvent.change(screen.getByLabelText(fieldLabel("Lý do chuyển tuyến")), { target: { value: "Cần phẫu thuật chuyên sâu" } });
    fireEvent.click(screen.getByRole("button", { name: s.openCase.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].body).toMatchObject({
      recordType: "chuyen-tuyen",
      receiverUnit: "benh-vien-x",
      subject: "Hồ sơ của Bệnh nhân An",
    });
    expect((api.posts[0].body as { input: Record<string, unknown> }).input).toEqual({ "ly-do-chuyen-tuyen": "Cần phẫu thuật chuyên sâu" });
    await waitFor(() => expect(window.location.hash).toBe(`#/ho-so/${CASE_ID}`));
  });

  it("requires a deliberate selection for a required case field", async () => {
    const workflow = healthOptions.workflows[0];
    const options: CaseOptions = { ...healthOptions, workflows: [{
      ...workflow,
      openForm: { fields: workflow.openForm.fields.map(field => field.type === "select" ? { ...field, required: true } : field) },
    }] };
    const api = makeApi({
      get: path => path === "/api/cases/options" ? options : {},
      post: () => summary(CASE_ID),
    });
    renderSameClient(HEALTH_PACK, <OpenCasePage />, api.api, staffOf("tram-y-te-y", ["/tram-y-te-y/y-ta"]));
    const select = await screen.findByLabelText(fieldLabel("Mức ưu tiên")) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(select.selectedOptions[0].textContent).toBe(s.selectPlaceholder);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.openCase.subject)), { target: { value: SUBJECT_TEXT } });
    fireEvent.change(screen.getByLabelText(fieldLabel("Lý do chuyển tuyến")), { target: { value: "Cần chuyển hồ sơ" } });
    const submit = screen.getByRole("button", { name: s.openCase.submit });
    fireEvent.click(submit);
    await screen.findByText(s.openCase.requiredEmpty);
    expect(api.posts).toHaveLength(0);
    fireEvent.change(select, { target: { value: "Thường" } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.posts[0]?.body).toMatchObject({ input: { "muc-uu-tien": "Thường" } }));
  });

  it("disables the submit for a workflow without any eligible receiver unit", async () => {
    const api = makeApi({
      get: path => (path === "/api/cases/options"
        ? { ...educationOptions, workflows: [{ ...educationOptions.workflows[0], receiverUnits: [] }] }
        : {}),
      post: () => ({ ...summary(CASE_ID) }),
    });
    renderSameClient(EDUCATION_PACK, <OpenCasePage />, api.api);
    await screen.findByText(s.openCase.noReceiver);
    const submit = screen.getByRole("button", { name: s.openCase.submit }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    expect(api.posts).toHaveLength(0);
  });

  it("shows the empty state when the verified unit may open no workflow", async () => {
    const api = makeApi({ get: path => (path === "/api/cases/options" ? { ...educationOptions, workflows: [] } : {}) });
    renderSameClient(EDUCATION_PACK, <OpenCasePage />, api.api);
    await screen.findByText(s.openCase.noWorkflow);
    expect(screen.queryByRole("button", { name: s.openCase.submit })).toBeNull();
  });
});

// ---------------------------------------------------------------- case list

describe("same-client case list", () => {
  it("renders the authorized summaries and paginates with Load More", async () => {
    const api = makeApi({
      get: path => {
        if (path.includes("cursor=page-2")) return { items: [summary(CASE_ID_3, { executionId: "chuyentruong:12:3" })], nextCursor: null };
        return { items: [summary(CASE_ID), summary(CASE_ID_2, { executionId: "chuyentruong:12:2" })], nextCursor: "page-2" };
      },
    });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    await screen.findAllByText(SUBJECT_TEXT);
    expect(api.gets[0]).toBe("/api/cases?limit=50");
    fireEvent.click(screen.getByRole("button", { name: s.cases.loadMore }));
    await waitFor(() => expect(api.gets.filter(path => path.startsWith("/api/cases"))[1]).toBe("/api/cases?limit=50&cursor=page-2"));
    expect(screen.getAllByText(SUBJECT_TEXT).length).toBe(3);
    expect(screen.queryByRole("button", { name: s.cases.loadMore })).toBeNull();
  });

  it("keeps Load More available on an empty filtered page while the core still reports a cursor", async () => {
    const api = makeApi({
      get: path => {
        if (path.includes("cursor=page-2")) return { items: [summary(CASE_ID)], nextCursor: null };
        return { items: [], nextCursor: "page-2" };
      },
    });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    await screen.findByRole("button", { name: s.cases.loadMore });
    expect(screen.queryByText(SUBJECT_TEXT)).toBeNull();
    expect(screen.queryByText(s.cases.none)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: s.cases.loadMore }));
    await screen.findByText(SUBJECT_TEXT);
  });

  it("shows the empty state only when the whole participation is exhausted", async () => {
    const api = makeApi({ get: () => ({ items: [], nextCursor: null }) });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    await screen.findByText(s.cases.none);
    expect(screen.queryByRole("button", { name: s.cases.loadMore })).toBeNull();
  });

  it("passes the status filter to the authorized list and uses the pack's record type label", async () => {
    const api = makeApi({ get: () => ({ items: [summary(CASE_ID)], nextCursor: null }) });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    await screen.findByText(SUBJECT_TEXT);
    fireEvent.click(screen.getByRole("button", { name: s.status.completed }));
    await waitFor(() => expect(api.gets.filter(path => path.startsWith("/api/cases"))[1]).toBe("/api/cases?limit=50&status=completed"));
    const row = screen.getByText(SUBJECT_TEXT).closest("tr")!;
    expect(row.textContent).toContain("Hồ sơ chuyển trường");
    expect(row.textContent).not.toContain("truong-tieu-hoc-a1");
    expect(row.textContent).not.toContain("phong-giao-duc-huyen-a");
  });

  it("ignores an old continuation response after changing the status filter", async () => {
    let finishOldPage!: (page: { items: CaseSummary[]; nextCursor: string | null }) => void;
    const oldPage = new Promise(resolve => { finishOldPage = resolve; });
    const api = makeApi({
      get: path => {
        if (path.includes("cursor=")) return oldPage;
        if (path.includes("status=")) return { items: [summary(CASE_ID_2, { subject: "Hồ sơ đã hoàn tất", status: "completed" })], nextCursor: null };
        return { items: [summary(CASE_ID)], nextCursor: "page-2" };
      },
    });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.cases.loadMore }));
    fireEvent.click(screen.getByRole("button", { name: s.status.completed }));
    await screen.findByText("Hồ sơ đã hoàn tất");
    await act(async () => finishOldPage({ items: [summary(CASE_ID_3)], nextCursor: "page-3" }));
    expect(screen.queryByText(SUBJECT_TEXT)).toBeNull();
    expect(screen.queryByRole("button", { name: s.cases.loadMore })).toBeNull();
  });

  it("renders the 403 message as plain Vietnamese", async () => {
    const api = makeApi({ get: () => Object.assign(new Error("api"), { status: 403, code: null }) });
    renderSameClient(EDUCATION_PACK, <ExecutionsPage />, api.api);
    await screen.findByText(s.errors.forbidden);
  });
});

// ---------------------------------------------------------------- case detail

describe("same-client case detail", () => {
  it("shows the authorized record and one timeline of history, readable notes and attachments", async () => {
    const api = makeApi({ get: detailGet(CASE_ID) });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    await screen.findByText(DETAIL.subject);
    expect(api.gets.filter(path => path.startsWith("/api/cases"))).toEqual(detailPaths(CASE_ID));
    expect(within(screen.getByRole("main")).getByText("Trần Thị B")).toBeTruthy();
    expect(screen.getByRole("main").textContent).toContain("Tiếp nhận hồ sơ");
    expect(screen.getByRole("main").textContent).toContain("Từ chối tiếp nhận");
    expect(screen.getByRole("main").textContent).not.toContain("phong-giao-duc-huyen-a");
    expect(screen.getByText(NOTE.text)).toBeTruthy();
    expect(screen.getByText(FILE.name)).toBeTruthy();
    expect(screen.getByText(s.detail.notes.entryTitle)).toBeTruthy();
    expect(within(screen.getByRole("main")).getByText(s.detail.notes.title)).toBeTruthy();
    expect(screen.getByText(s.detail.files.title)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Xem nguồn gốc/ })).toBeNull();
    expect(screen.queryByRole("button", { name: s.detail.recordDetails })).toBeNull();
    expect(screen.queryByRole("button", { name: new RegExp(s.detail.completeStep) })).toBeNull();
    expect(screen.getByRole("link", { name: `← ${s.detail.backToList}` }).getAttribute("href")).toBe("#/ho-so");
  });

  it("shows completed form values and file references inside the step's timeline entry", async () => {
    const workflow = workflowOf(EDUCATION_PACK, "capbansaohocba");
    const api = makeApi({
      get: path => {
        if (path === `/api/cases/${CASE_ID}`) return { ...DETAIL, recordType: workflow.recordType, input: {} };
        if (path === `/api/cases/${CASE_ID}/history`) return {
          ...HISTORY,
          items: [{
            ...HISTORY.items[0], stepKey: "cap-ban-sao", decision: "dong-y-cap",
            form: { "so-vao-so": "07/2026", "so-ban": 0 },
            files: [{ fieldId: "ban-sao-hoc-ba", objectId: FILE.id }],
          }],
        };
        return detailGet(CASE_ID)(path);
      },
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    const timeline = within(await screen.findByRole("list", { name: s.detail.timeline.label }));
    const step = within(timeline.getByText("Đồng ý cấp bản sao").closest("li")!);
    expect(step.getByText("Số vào sổ cấp bản sao")).toBeTruthy();
    expect(step.getByText("07/2026")).toBeTruthy();
    expect(step.getByText("0")).toBeTruthy();
    expect(step.getByText("Tệp bản sao học bạ")).toBeTruthy();
    expect(step.getByText(FILE.id)).toBeTruthy();
    expect(step.queryByRole("button", { name: s.detail.files.download })).toBeNull();
  });

  it("claims and completes only the current case's task and refreshes its timeline", async () => {
    const staff = staffOf("phong-giao-duc-huyen-a", ["/phong-giao-duc-huyen-a/lanh-dao"]);
    const task: Task = {
      taskId: "task-for-case", taskRef: "task-reference", caseId: CASE_ID, executionId: DETAIL.executionId,
      definitionKey: EDU_WORKFLOW.id, stepKey: "xet-duyet", name: "Xét duyệt chuyển trường",
      unit: staff.facility, candidateGroups: ["lanh-dao"], dueAt: null, overdue: false, claimedBy: null, claimedUntil: null,
    };
    const other = { ...task, taskId: "task-for-other-case", caseId: CASE_ID_3, stepKey: "other-step", name: "Việc của hồ sơ khác" };
    let current: Task | null = task;
    let finishOldPage!: (page: typeof HISTORY) => void;
    const oldPage = new Promise<typeof HISTORY>(resolve => { finishOldPage = resolve; });
    const api = makeApi({
      get: path => {
        if (path === "/api/tasks?limit=100") return { items: [other], nextCursor: "page-2" };
        if (path === "/api/tasks?limit=100&cursor=page-2") return { items: current ? [current] : [], nextCursor: null };
        if (path === `/api/cases/${CASE_ID}/history?cursor=old-page`) return oldPage;
        if (path === `/api/cases/${CASE_ID}/history`) {
          return current ? { ...HISTORY, nextCursor: "old-page" } : {
            items: [{
              ...HISTORY.items[0], taskId: task.taskId, stepKey: task.stepKey, decision: "chap-nhan",
              form: { "so-cong-van": "CV-07" },
            }],
            nextCursor: null,
          };
        }
        return detailGet(CASE_ID)(path);
      },
      post: path => {
        if (path.endsWith("/claim")) {
          const claim = { taskId: task.taskId, claimedBy: staff.displayName, claimedUntil: "2099-01-01T00:00:00Z" };
          current = { ...task, ...claim };
          return claim;
        }
        current = null;
        return { taskId: task.taskId, caseId: CASE_ID, completionStatus: "pending" };
      },
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api, staff);
    const section = within(await screen.findByRole("region", { name: s.detail.currentStep }));
    await section.findByText(task.name);
    fireEvent.click(screen.getByRole("button", { name: s.detail.historyLoadMore }));
    expect(section.queryByText(other.name)).toBeNull();
    expect(section.queryByRole("button", { name: s.today.submit })).toBeNull();
    fireEvent.click(section.getByRole("button", { name: s.today.claim }));
    expect(api.posts[0]).toMatchObject({ path: `/api/tasks/${task.taskId}/claim`, body: { taskRef: task.taskRef } });
    fireEvent.change(await section.findByLabelText(fieldLabel(s.today.decisionLabel)), { target: { value: "chap-nhan" } });
    fireEvent.change(section.getByLabelText("Số công văn"), { target: { value: "CV-07" } });
    fireEvent.click(section.getByRole("button", { name: s.today.submit }));
    await section.findByText(s.today.completionAccepted);
    expect(api.posts[1]).toMatchObject({
      path: `/api/tasks/${task.taskId}/complete`,
      body: { taskRef: task.taskRef, decision: "chap-nhan", form: { "so-cong-van": "CV-07" } },
      opts: { idempotencyKey: expect.any(String) },
    });
    const timeline = within(screen.getByRole("list", { name: s.detail.timeline.label }));
    expect(await timeline.findByText("CV-07")).toBeTruthy();
    await act(async () => finishOldPage({ items: [{ ...HISTORY.items[0], reason: "Trang lịch sử cũ" }], nextCursor: null }));
    expect(timeline.queryByText("Trang lịch sử cũ")).toBeNull();
    expect(section.queryByRole("button", { name: s.today.submit })).toBeNull();
    expect(api.gets.filter(path => path.includes("/notes?"))).toHaveLength(1);
  });

  it("links each individual note and attachment detail to its Core record", async () => {
    const api = makeApi({ get: detailGet(CASE_ID) });
    const provenance = { consoleUrl: "https://console.example.test///", ownerAppId: "00000000-0000-4000-8000-000000000001" };
    renderDeskPack(EDUCATION_PACK, EDUCATION_OFFICER, <CaseDetailPage id={CASE_ID} />, api.api, () => {}, true, provenance);
    await screen.findByText(DETAIL.subject);
    expect(screen.queryByRole("link", { name: /Xem nguồn gốc/ })).toBeNull();

    for (const { content, collection, id } of [
      { content: NOTE.text, collection: "ws_case_notes", id: NOTE.id },
      { content: FILE.name, collection: "ws_case_files", id: FILE.id },
    ]) {
      const entry = screen.getByText(content).closest("li")!;
      fireEvent.click(within(entry).getByRole("button", { name: s.detail.recordDetails }));
      const dialog = screen.getByRole("dialog");
      expect(within(dialog).getByRole("link", { name: `Xem nguồn gốc của ${id}` }).getAttribute("href")).toBe(
        `https://console.example.test/#/lineage?ownerAppId=${provenance.ownerAppId}&collection=${collection}&id=${id}`,
      );
      fireEvent.click(within(dialog).getByRole("button", { name: s.detail.closeRecordDetails }));
      expect(screen.queryByRole("link", { name: /Xem nguồn gốc/ })).toBeNull();
    }
  });

  it("downloads an authorized attachment through the portal blob route", async () => {
    const createObjectURL = vi.fn(() => "blob:case-file");
    const revokeObjectURL = vi.fn();
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL as unknown as typeof URL.createObjectURL;
    URL.revokeObjectURL = revokeObjectURL as unknown as typeof URL.revokeObjectURL;
    try {
      const api = makeApi({ get: detailGet(CASE_ID), blob: () => new Blob(["pdf"]) });
      const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
      renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
      fireEvent.click(await screen.findByRole("button", { name: s.detail.files.download }));
      await waitFor(() => expect(api.blobs).toEqual([`/api/tep/${FILE.id}`]));
      await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
      expect(click).toHaveBeenCalled();
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:case-file");
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });

  it("creates a note with a stable retry key for the same draft", async () => {
    let fail = true;
    const api = makeApi({
      get: detailGet(CASE_ID),
      post: () => {
        if (fail) return Object.assign(new Error("api"), { status: 503, code: "junctura_unavailable" });
        return { ...NOTE, id: "1f0d1c6e-2b1f-4d6a-9a7c-3f1c2d4e5a6c", text: "Ghi chú mới" };
      },
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    fireEvent.change(await screen.findByLabelText(s.detail.notes.input), { target: { value: "Ghi chú mới" } });
    fireEvent.click(screen.getByRole("button", { name: s.detail.notes.submit }));
    await screen.findByText(s.detail.notes.failed);
    fireEvent.click(screen.getByRole("button", { name: s.detail.notes.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(2));
    expect(api.posts[0].path).toBe(`/api/cases/${CASE_ID}/notes`);
    expect(api.posts[0].body).toEqual({ text: "Ghi chú mới" });
    expect(api.posts[1].opts?.idempotencyKey).toBe(api.posts[0].opts?.idempotencyKey);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: s.detail.notes.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(3));
    expect(api.posts[2].opts?.idempotencyKey).toBe(api.posts[0].opts?.idempotencyKey);
    await screen.findByText("Ghi chú mới");
  });

  it("uploads a multipart attachment and retries the same file with the same key", async () => {
    let fail = true;
    const api = makeApi({
      get: detailGet(CASE_ID),
      form: () => {
        if (fail) return Object.assign(new Error("api"), { status: 503, code: "junctura_unavailable" });
        return { ...FILE, id: "2a2d3e4f-5b6c-4d7e-8f90-1a2b3c4d5e6f", name: "giay-xac-nhan.pdf" };
      },
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    const input = await screen.findByLabelText(s.detail.files.choose) as HTMLInputElement;
    const file = new File(["pdf"], "giay-xac-nhan.pdf", { type: "application/pdf" });
    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    const failure = await screen.findByText(s.detail.files.failed);
    expect(failure.getAttribute("role")).toBe("alert");
    expect(failure.classList.contains("text-danger")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await waitFor(() => expect(api.forms).toHaveLength(2));
    expect(api.forms[0].path).toBe(`/api/cases/${CASE_ID}/files`);
    expect(api.forms[0].headers["Idempotency-Key"]).toBe(api.forms[1].headers["Idempotency-Key"]);
    expect(api.forms[0].form.get("name")).toBe("giay-xac-nhan.pdf");
    expect((api.forms[0].form.get("file") as File).name).toBe("giay-xac-nhan.pdf");
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await waitFor(() => expect(api.forms).toHaveLength(3));
    await screen.findByText("giay-xac-nhan.pdf");
    const success = screen.getByText(s.detail.files.uploaded);
    expect(success.getAttribute("role")).toBe("status");
    expect(success.classList.contains("text-ok")).toBe(true);
  });

  it("shows the scan-rejection message for an attachment whose scan failed", async () => {
    const api = makeApi({
      get: detailGet(CASE_ID),
      form: () => Object.assign(new Error("api"), { status: 422, code: "malware_detected" }),
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    const input = await screen.findByLabelText(s.detail.files.choose) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "bi-nhiem.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await screen.findByText(s.detail.files.malware);
    expect(screen.queryByText(s.detail.files.failed)).toBeNull();
  });

  it("shows the retry message, not the scan message, for an idempotency conflict", async () => {
    const api = makeApi({
      get: detailGet(CASE_ID),
      form: () => Object.assign(new Error("api"), { status: 422, code: "idempotency_key_reused" }),
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    const input = await screen.findByLabelText(s.detail.files.choose) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "hop-le.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await screen.findByText(s.detail.files.failed);
    expect(screen.queryByText(s.detail.files.malware)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await waitFor(() => expect(api.forms).toHaveLength(2));
    expect(api.forms[1].headers["Idempotency-Key"]).not.toBe(api.forms[0].headers["Idempotency-Key"]);
  });

  it("shows the retry message, not the scan message, for an unavailable upload path", async () => {
    const api = makeApi({
      get: detailGet(CASE_ID),
      form: () => Object.assign(new Error("api"), { status: 503, code: "junctura_unavailable" }),
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    const input = await screen.findByLabelText(s.detail.files.choose) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [new File(["x"], "hop-le.pdf", { type: "application/pdf" })] } });
    fireEvent.click(screen.getByRole("button", { name: s.detail.files.submit }));
    await screen.findByText(s.detail.files.failed);
    expect(screen.queryByText(s.detail.files.malware)).toBeNull();
  });

  it("keeps the history Load More while the history page reports a cursor", async () => {
    const api = makeApi({
      get: path => {
        if (path.includes("cursor=hist-2")) return { items: [], nextCursor: null };
        if (path === `/api/cases/${CASE_ID}/history`) return { items: [...HISTORY.items], nextCursor: "hist-2" };
        return detailGet(CASE_ID)(path);
      },
    });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    await screen.findByText("Tiếp nhận hồ sơ");
    fireEvent.click(screen.getByRole("button", { name: s.detail.historyLoadMore }));
    await waitFor(() => expect(api.gets).toContain(`/api/cases/${CASE_ID}/history?cursor=hist-2`));
    expect(screen.queryByRole("button", { name: s.detail.historyLoadMore })).toBeNull();
  });

  it("renders the 404 message for a case hidden from the caller", async () => {
    const api = makeApi({ get: () => Object.assign(new Error("api"), { status: 404, code: null }) });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    await screen.findByText(s.errors.notFound);
  });

  it("renders the 403 message for a revoked assignment", async () => {
    const api = makeApi({ get: () => Object.assign(new Error("api"), { status: 403, code: null }) });
    renderSameClient(EDUCATION_PACK, <CaseDetailPage id={CASE_ID} />, api.api);
    await screen.findByText(s.errors.forbidden);
  });
});

// ---------------------------------------------------------------- app wiring

describe("the app shell wires the desk to the same-client mode from its configuration", () => {
  it("serves the case list through the authorized routes and never calls the gateway directly", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("config.json")) {
        return new Response(JSON.stringify({
          juncturaUrl: "", issuer: "https://identity.example.test/realms/junctura", clientId: "health-portal-web", oidcMode: "same-client",
        }), { status: 200 });
      }
      if (url.endsWith("api/me")) {
        return new Response(JSON.stringify({ username: "nv-truong", displayName: "Nguyễn Văn A", facility: "truong-tieu-hoc-a1", groups: ["/truong-tieu-hoc-a1/hoc-vu"], canPublish: false }), { status: 200 });
      }
      if (url.endsWith("api/pack")) return new Response(JSON.stringify(EDUCATION_PACK), { status: 200 });
      if (url.includes("/api/cases")) return new Response(JSON.stringify({ items: [summary(CASE_ID)], nextCursor: null }), { status: 200 });
      return new Response("{}", { status: 404 });
    }));
    auth.set({ accessToken: "e30.e30.sig" });
    window.location.hash = "#/ho-so";
    render(<PortalApp />);
    await screen.findByText(SUBJECT_TEXT);
    const fetchMock = vi.mocked(fetch);
    const caseCalls = fetchMock.mock.calls.filter(call => String(call[0]).includes("/api/cases"));
    expect(caseCalls.length).toBeGreaterThan(0);
    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toMatch(/\/v1\//);
    }
  });
});
