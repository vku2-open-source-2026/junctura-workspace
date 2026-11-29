// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { act, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import {
  DirectoryPage,
  NoticesPage,
  TodayPage,
  type DeskApi,
} from "../src/desk";
import type { Task, TaskClaim } from "../src/desk/data";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, COORDINATOR, fieldLabel, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; });

// ---------------------------------------------------------------- fake DeskApi

const failure = (status: number, code: string | null = null) => Object.assign(new Error("api"), { status, code });

const makeApi = (get: (path: string) => unknown): { api: DeskApi; gets: string[] } => {
  const gets: string[] = [];
  return {
    gets,
    api: {
      getJson: async path => {
        gets.push(path);
        const result = get(path);
        if (result instanceof Error) throw result;
        return result as never;
      },
      postJson: async () => { throw new Error("not used here"); },
      getBlob: async () => { throw new Error("not used here"); },
      postBytes: async () => { throw new Error("not used here"); },
    },
  };
};

const renderDesk = (page: ReactElement, staff: ReturnType<typeof staffOf>, api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, staff, page, api);

// ---------------------------------------------------------------- fixtures

const TASK_MINE = {
  taskId: "task-1",
  taskRef: "ref-task-1",
  caseId: "11111111-1111-4111-8111-111111111111",
  executionId: "chuyentruong:11:111",
  definitionKey: "chuyentruong",
  stepKey: "tiep-nhan-ho-so",
  name: "Tiếp nhận hồ sơ",
  unit: "phong-giao-duc",
  candidateGroups: ["van-thu"],
  dueAt: "2020-11-20T08:00:00Z",
  overdue: true,
  claimedBy: "nv-phong-giao-duc",
  claimedUntil: "2099-01-01T10:00:00Z",
};

const TASK_GROUP = {
  taskId: "task-2",
  taskRef: "ref-task-2",
  caseId: "22222222-2222-4222-8222-222222222222",
  executionId: "chuyentruong:12:222",
  definitionKey: "chuyentruong",
  stepKey: "xet-duyet",
  name: "Xét duyệt chuyển trường",
  unit: "phong-giao-duc",
  candidateGroups: ["lanh-dao"],
  dueAt: null,
  overdue: false,
  claimedBy: null,
  claimedUntil: null,
};

const TASK_HELD = {
  ...TASK_GROUP,
  taskId: "task-3",
  caseId: "33333333-3333-4333-8333-333333333333",
  executionId: "chuyentruong:13:333",
  stepKey: "thong-bao-ket-qua",
  name: "Thông báo kết quả về trường cũ",
  candidateGroups: ["hoc-vu"],
  claimedBy: "Trần Thị B",
  claimedUntil: "2099-01-01T11:00:00Z",
};

const NOTICES = {
  items: [
    { id: "n1", title: "Tin một", body: "Nội dung tin một.", author: { displayName: "Phòng Giáo dục", facility: "phong-giao-duc" }, createdAt: "2026-11-18T08:00:00Z" },
    { id: "n2", title: "Tin hai", body: "Nội dung tin hai.", author: { displayName: "Phòng Giáo dục", facility: "phong-giao-duc" }, createdAt: "2026-11-18T07:00:00Z" },
    { id: "n3", title: "Tin ba", body: "Nội dung tin ba.", author: { displayName: "Phòng Giáo dục", facility: "phong-giao-duc" }, createdAt: "2026-11-18T06:00:00Z" },
    { id: "n4", title: "Tin bốn", body: "Nội dung tin bốn.", author: { displayName: "Phòng Giáo dục", facility: "phong-giao-duc" }, createdAt: "2026-11-18T05:00:00Z" },
  ],
};

const DIR_ORGS = {
  root: {
    id: "root",
    name: "Junctura",
    kind: "platform",
    children: [
      { id: "app-1", name: "Clinic", kind: "application" },
      { id: "app-2", name: "Hospital", kind: "application" },
    ],
  },
};

const DIR_PEOPLE = {
  items: [
    { subject: "subject-1", issuer: "issuer-1", managementClient: false, permissions: [], enabled: true, displayName: "Trần Bệnh Viện", organization: "Bệnh viện Junctura", jobTitle: "Bác sĩ", kind: null },
    { subject: "subject-2", issuer: "issuer-1", managementClient: false, permissions: [], enabled: true, displayName: "Lê Trạm", organization: "Trạm y tế Junctura", jobTitle: "Y sĩ", kind: "admin" },
    { subject: "subject-3", issuer: "issuer-1", managementClient: true, permissions: ["audit.read"], enabled: true, displayName: null, organization: null, jobTitle: null, kind: "application" },
  ],
};

// ---------------------------------------------------------------- H · Việc hôm nay

interface TaskPost {
  path: string;
  body: unknown;
  opts?: { idempotencyKey?: string };
}

/** The task API fake: list, claim, complete and the live event stream. */
function makeTaskApi({ tasks = [TASK_MINE, TASK_GROUP, TASK_HELD], fail, streamOnce = false }: {
  tasks?: readonly Task[];
  fail?: Error;
  streamOnce?: boolean;
} = {}) {
  let current: Task[] = [...tasks];
  let streamCount = 0;
  let emit: ((event: string, data: unknown) => void) | null = null;
  const gets: string[] = [];
  const posts: TaskPost[] = [];
  const api: DeskApi = {
    getJson: async <T,>(path: string): Promise<T> => {
      gets.push(path);
      if (fail) throw fail;
      return { items: current, nextCursor: null } as T;
    },
    postJson: async <T,>(path: string, body?: unknown, opts?: { idempotencyKey?: string }): Promise<T | null> => {
      posts.push({ path, body, opts });
      const taskId = decodeURIComponent(path.split("/")[3] ?? "");
      if (path.endsWith("/claim")) {
        const claimed: TaskClaim = { taskId, claimedBy: "nv-phong-giao-duc", claimedUntil: "2099-01-01T01:00:00Z" };
        current = current.map(task => task.taskId === taskId
          ? { ...task, claimedBy: claimed.claimedBy, claimedUntil: claimed.claimedUntil }
          : task);
        return claimed as T;
      }
      if (path.endsWith("/complete")) {
        const task = current.find(candidate => candidate.taskId === taskId);
        current = current.filter(candidate => candidate.taskId !== taskId);
        return { taskId, caseId: task?.caseId ?? "", completionStatus: "pending" } as T;
      }
      return null;
    },
    getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
    postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    streamEvents: async (_path, { signal, onEvent }) => {
      streamCount += 1;
      if (streamOnce && streamCount === 1) return;
      emit = onEvent;
      await new Promise<void>(resolve => {
        if (signal?.aborted) return resolve();
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
    },
  };
  return {
    api,
    gets,
    posts,
    get streams() { return streamCount; },
    setTasks(next: readonly Task[]) { current = [...next]; },
    emit(event: string, data: unknown) { emit?.(event, data); },
  };
}

const renderToday = (api: DeskApi, staff = staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"])) =>
  renderDesk(<TodayPage />, staff, api);

const cardOf = (title: string): HTMLElement => {
  const heading = screen.getAllByRole("heading", { level: 2 }).find(candidate => candidate.textContent?.startsWith(title));
  if (!heading?.parentElement?.parentElement) throw new Error(`không có thẻ ${title}`);
  return heading.parentElement.parentElement;
};

describe("today page", () => {
  it("lists my claimed tasks and the group's pending tasks from GET /api/tasks", async () => {
    const api = makeTaskApi();
    renderToday(api.api);
    expect(api.gets[0]).toBe("/api/tasks?limit=100");
    await screen.findByText(s.today.mineTitle);
    const mine = cardOf(s.today.mineTitle);
    const group = cardOf(s.today.groupTitle);
    expect(within(mine).getByRole("link", { name: TASK_MINE.name })).toBeTruthy();
    expect(within(mine).queryByText(TASK_GROUP.name)).toBeNull();
    expect(within(group).getByText(TASK_GROUP.name)).toBeTruthy();
    expect(within(group).getByText(TASK_HELD.name)).toBeTruthy();
    expect(within(group).getByText(/Trần Thị B/)).toBeTruthy();
    expect(within(mine).getByRole("link", { name: TASK_MINE.name }).getAttribute("href")).toBe(`#/ho-so/${TASK_MINE.caseId}`);
  });

  it("flags tasks whose handling deadline has passed", async () => {
    const api = makeTaskApi();
    renderToday(api.api);
    await screen.findByText(s.today.mineTitle);
    const mine = cardOf(s.today.mineTitle);
    const group = cardOf(s.today.groupTitle);
    expect(within(mine).getByText(s.today.overdue)).toBeTruthy();
    expect(within(group).queryByText(s.today.overdue)).toBeNull();
  });

  it("claims an unclaimed group task and moves it into my tasks", async () => {
    const api = makeTaskApi({ tasks: [TASK_GROUP] });
    renderToday(api.api);
    await screen.findByText(TASK_GROUP.name);
    fireEvent.click(screen.getByRole("button", { name: s.today.claim }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe(`/api/tasks/${TASK_GROUP.taskId}/claim`);
    await waitFor(() => {
      const mine = cardOf(s.today.mineTitle);
      expect(within(mine).getByRole("link", { name: TASK_GROUP.name })).toBeTruthy();
    });
    expect(screen.getByRole("status").textContent).toBe(s.today.claimed);
  });

  it("completes a task with the pack step form and an idempotency key", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    renderToday(api.api);
    await screen.findByText(s.today.mineTitle);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.today.decisionLabel)), { target: { value: "tiep-nhan" } });
    fireEvent.change(screen.getByLabelText("Ghi chú tiếp nhận"), { target: { value: "Đã nhận hồ sơ" } });
    fireEvent.click(screen.getByRole("button", { name: s.today.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe(`/api/tasks/${TASK_MINE.taskId}/complete`);
    expect(api.posts[0].body).toEqual({ taskRef: TASK_MINE.taskRef, decision: "tiep-nhan", form: { "ghi-chu-tiep-nhan": "Đã nhận hồ sơ" } });
    expect(api.posts[0].opts?.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    await waitFor(() => expect(screen.queryByRole("link", { name: TASK_MINE.name })).toBeNull());
  });

  it("requires a reason when the selected pack decision declares one", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    renderToday(api.api);
    await screen.findByText(s.today.mineTitle);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.today.decisionLabel)), { target: { value: "tu-choi-tiep-nhan" } });
    expect(screen.getByLabelText(fieldLabel(s.today.reasonLabel))).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: s.today.submit }));
    await screen.findByText(s.today.reasonRequired);
    expect(api.posts).toHaveLength(0);
  });

  it("shows a new task after a live event without reloading the page", async () => {
    const api = makeTaskApi({ tasks: [TASK_GROUP] });
    renderToday(api.api);
    await screen.findByText(TASK_GROUP.name);
    await waitFor(() => expect(api.streams).toBe(1));
    api.setTasks([TASK_GROUP, TASK_MINE]);
    await act(async () => {
      api.emit("workflow.task.created", { taskId: TASK_MINE.taskId, executionId: TASK_MINE.executionId });
      await Promise.resolve();
    });
    await screen.findByRole("link", { name: TASK_MINE.name });
    expect(api.gets.length).toBeGreaterThanOrEqual(2);
  });

  it("reconnects and refreshes after the event stream disconnects", async () => {
    const api = makeTaskApi({ tasks: [TASK_GROUP], streamOnce: true });
    renderToday(api.api);
    await screen.findByText(TASK_GROUP.name);
    await waitFor(() => expect(api.streams).toBeGreaterThan(1), { timeout: 3000 });
    expect(api.gets.length).toBeGreaterThanOrEqual(2);
  });

  it("renders 403 and 503 failures in plain Vietnamese", async () => {
    for (const [status, title] of [[403, s.errors.forbiddenTitle], [503, s.errors.unavailableTitle]] as const) {
      const api = makeTaskApi({ fail: failure(status) });
      const view = renderToday(api.api);
      await screen.findByText(title);
      view.unmount();
    }
  });
});

// ---------------------------------------------------------------- H · Bảng tin

describe("notices page", () => {
  it("lists the notices from the gateway for every unit", async () => {
    const api = makeApi(() => NOTICES);
    const view = renderDesk(<NoticesPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets).toEqual(["/api/bang-tin"]);
    await screen.findByText("Tin một");
    expect(screen.getByText("Tin bốn")).toBeTruthy();
    expect(screen.getByText("Nội dung tin hai.")).toBeTruthy();
    expect(view.container.textContent).toContain("Phòng Giáo dục");
  });

  it("shows the publish form only to the accounts with the verified publication right", async () => {
    for (const staff of [EDUCATION_OFFICER, COORDINATOR]) {
      const api = makeApi(() => NOTICES);
      const { unmount } = renderDesk(<NoticesPage />, staff, api.api);
      await screen.findByText("Tin một");
      if (staff.canPublish) {
        expect(screen.getByText(s.notices.formTitle)).toBeTruthy();
        expect(screen.getByRole("button", { name: s.notices.submit })).toBeTruthy();
      } else {
        expect(screen.queryByText(s.notices.formTitle)).toBeNull();
      }
      unmount();
    }
  });

  it("posts the notice and reloads the board", async () => {
    const notices = { items: [] as unknown[] };
    const gets: string[] = [];
    const posts: { path: string; body: unknown }[] = [];
    const api: DeskApi = {
      getJson: async <T,>(path: string): Promise<T> => {
        gets.push(path);
        return notices as T;
      },
      postJson: async <T,>(path: string, body?: unknown): Promise<T | null> => {
        posts.push({ path, body });
        notices.items = [{ id: "n1", title: "Tin mới", body: "Nội dung.", author: { displayName: "Sở Y tế", facility: "so-y-te" }, createdAt: "2026-11-18T09:00:00Z" }];
        return { id: "n1" } as T;
      },
      getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
      postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    };
    renderDesk(<NoticesPage />, COORDINATOR, api);
    await screen.findByText(s.notices.formTitle);
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].path).toBe("/api/bang-tin");
    expect(posts[0].body).toEqual({ title: "Tin mới", body: "Nội dung." });
    await waitFor(() => expect(gets.length).toBe(2));
    await screen.findByText("Tin mới");
    expect(screen.getByRole("status").textContent).toBe(s.notices.posted);
  });

  it("blocks an out-of-range title or body before sending", async () => {
    const posts: unknown[] = [];
    const api: DeskApi = {
      getJson: async <T,>(): Promise<T> => NOTICES as T,
      postJson: async <T,>(path: string, body?: unknown): Promise<T | null> => { posts.push({ path, body }); return null; },
      getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
      postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    };
    renderDesk(<NoticesPage />, COORDINATOR, api);
    await screen.findByText(s.notices.formTitle);
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.invalid);
    expect(posts).toHaveLength(0);
  });

  it("tells the health department when publishing is refused", async () => {
    const api: DeskApi = {
      getJson: async <T,>(): Promise<T> => NOTICES as T,
      postJson: async <T,>(): Promise<T> => { throw failure(403, "forbidden"); },
      getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
      postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    };
    renderDesk(<NoticesPage />, COORDINATOR, api);
    await screen.findByText(s.notices.formTitle);
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.publishForbidden);
  });

  it("renders the 403 message for other units on a refusing gateway", async () => {
    const api = makeApi(() => failure(403, null));
    renderDesk(<NoticesPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.forbidden);
  });
});

// ---------------------------------------------------------------- H · Danh bạ

describe("directory page", () => {
  it("reads both directory feeds of Layer 1", async () => {
    const api = makeApi(path => (path.includes("organizations") ? DIR_ORGS : DIR_PEOPLE));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets).toEqual(["/v1/directory/organizations", "/v1/directory/principals"]);
    await screen.findByText("Junctura");
    expect(screen.getAllByText("Clinic").length).toBeGreaterThan(0);
    expect(screen.getByText("Trần Bệnh Viện")).toBeTruthy();
  });

  it("never exposes subject, issuer or permissions", async () => {
    const api = makeApi(path => (path.includes("organizations") ? DIR_ORGS : DIR_PEOPLE));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Trần Bệnh Viện");
    expect(screen.queryByText("subject-1")).toBeNull();
    expect(screen.queryByText("issuer-1")).toBeNull();
    expect(screen.queryByText("audit.read")).toBeNull();
    expect(screen.queryByText("permissions")).toBeNull();
  });

  it("groups the people by organization with job title and kind", async () => {
    const api = makeApi(path => (path.includes("organizations") ? DIR_ORGS : DIR_PEOPLE));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Trần Bệnh Viện");
    expect(screen.getByText("Bệnh viện Junctura")).toBeTruthy();
    const person = screen.getByText("Trần Bệnh Viện").closest("li")!;
    expect(person.textContent).toContain("Bác sĩ");
    expect(person.textContent).toContain(s.directory.kindPerson);
    const admin = screen.getByText("Lê Trạm").closest("li")!;
    expect(admin.textContent).toContain("Y sĩ");
    expect(admin.textContent).toContain(s.directory.kindAdmin);
    expect(screen.getByText("Trạm y tế Junctura")).toBeTruthy();
    expect(screen.queryByText("subject-3")).toBeNull();
  });

  it("filters people and organizations by name", async () => {
    const api = makeApi(path => (path.includes("organizations") ? DIR_ORGS : DIR_PEOPLE));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Trần Bệnh Viện");
    fireEvent.change(screen.getByLabelText(s.directory.filterLabel), { target: { value: "trạm" } });
    await waitFor(() => expect(screen.queryByText("Trần Bệnh Viện")).toBeNull());
    expect(screen.getByText("Lê Trạm")).toBeTruthy();
    expect(screen.queryByText("Clinic")).toBeNull();
  });

  it("renders the 403 message when the directory refuses", async () => {
    const api = makeApi(() => failure(403, null));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.forbidden);
  });
});
