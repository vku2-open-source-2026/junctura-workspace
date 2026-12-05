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
import { useResolvedLabel } from "../src/desk/context";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, COORDINATOR, fieldLabel, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; });

// ---------------------------------------------------------------- fake DeskApi

const failure = (status: number, code: string | null = null) => Object.assign(new Error("api"), { status, code });

const makeApi = (
  get: (path: string) => unknown,
  post?: (path: string, body: unknown) => unknown,
): { api: DeskApi; gets: string[]; posts: { path: string; body: unknown; key?: string }[] } => {
  const gets: string[] = [];
  const posts: { path: string; body: unknown; key?: string }[] = [];
  return {
    gets,
    posts,
    api: {
      getJson: async path => {
        gets.push(path);
        const result = get(path);
        if (result instanceof Error) throw result;
        return result as never;
      },
      postJson: async (path, body, options) => {
        const key = options?.idempotencyKey;
        posts.push({ path, body, ...(key ? { key } : {}) });
        const result = post?.(path, body);
        if (result instanceof Error) throw result;
        return (result ?? null) as never;
      },
      patchJson: async () => { throw new Error("not used here"); },
      getBlob: async () => { throw new Error("not used here"); },
      postBytes: async () => { throw new Error("not used here"); },
      postForm: async () => { throw new Error("not used here"); },
    },
  };
};

const renderDesk = (page: ReactElement, staff: ReturnType<typeof staffOf>, api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, staff, page, api);

// ---------------------------------------------------------------- fixtures

const STEP_VAN_THU = "Tiếp nhận hồ sơ";
const STEP_LANH_DAO = "Xét duyệt chuyển trường";

const buildExecution = (fixture: {
  id: string;
  title: string;
  key?: string;
  name?: string;
  groups?: string[];
  stepName?: string | null;
}) => ({
  id: fixture.id,
  definition: {
    id: fixture.key ?? "chuyentruong",
    key: fixture.key ?? "chuyentruong",
    name: fixture.name ?? "Chuyển trường",
    version: 1,
  },
  status: "running" as const,
  startedAt: "2026-11-17T09:00:00Z",
  updatedAt: "2026-11-18T09:00:00Z",
  title: fixture.title,
  currentStep: fixture.stepName === null ? null : {
    name: fixture.stepName ?? STEP_VAN_THU,
    assignee: null,
    groups: fixture.groups ?? ["van-thu"],
  },
});

const WAITING_VAN_THU = buildExecution({ id: "11111111-1111-4111-8111-111111111111", title: "CH-100001" });
const WAITING_LANH_DAO = buildExecution({ id: "22222222-2222-4222-8222-222222222222", title: "CH-100002", stepName: STEP_LANH_DAO, groups: ["lanh-dao"] });
const OPENED_BY_UNIT = buildExecution({ id: "33333333-3333-4333-8333-333333333333", title: "CH-100003", stepName: STEP_LANH_DAO, groups: ["lanh-dao"] });

/** Which case was opened by which unit, as the engine detail records carry it. */
const OPENED_BY: Readonly<Record<string, string>> = {
  [OPENED_BY_UNIT.id]: "truong",
  [WAITING_VAN_THU.id]: "phong-giao-duc",
};

const DEFINITIONS = {
  items: [
    { id: "def-ct", key: "chuyentruong", version: 2, name: "Chuyển trường" },
    { id: "def-hb", key: "capbansaohocba", version: 1, name: "Cấp bản sao học bạ" },
  ],
};

const NOTICES = {
  items: [
    { id: "n1", title: "Tin một", body: "Nội dung tin một.", author: { displayName: "Phòng Giáo dục", unit: "phong-giao-duc" }, pinned: true, audience: { kind: "all" }, createdAt: "2026-11-18T08:00:00Z" },
    { id: "n2", title: "Tin hai", body: "Nội dung tin hai.", author: { displayName: "Phòng Giáo dục", unit: "phong-giao-duc" }, pinned: false, audience: { kind: "all" }, createdAt: "2026-11-18T07:00:00Z" },
    { id: "n3", title: "Tin ba", body: "Nội dung tin ba.", author: { displayName: "Phòng Giáo dục", unit: "phong-giao-duc" }, pinned: false, audience: { kind: "unit", unit: "truong" }, createdAt: "2026-11-18T06:00:00Z" },
    { id: "n4", title: "Tin bốn", body: "Nội dung tin bốn.", author: { displayName: "Phòng Giáo dục", unit: "phong-giao-duc" }, pinned: false, audience: { kind: "group", unit: "truong", group: "hoc-vu" }, createdAt: "2026-11-18T05:00:00Z" },
  ],
};

const DIR_UNITS = {
  items: [
    { kind: "unit", unit: "truong", unitType: "phong-giao-duc", name: "Đơn vị Một" },
    { kind: "unit", unit: "phong-giao-duc", unitType: "phong-giao-duc", name: "Đơn vị Hai" },
  ],
};

const DIR_MEMBERS = {
  items: [
    { kind: "member", unit: "truong", subject: "nguyen.van.a", groups: ["hoc-vu"] },
    { kind: "member", unit: "truong", subject: "tran.thi.b", groups: ["van-thu"] },
  ],
};

// ---------------------------------------------------------------- H · Hôm nay

describe("today page", () => {
  const todayApi = (executions: unknown) =>
    makeApi(path => {
      if (path.startsWith("/v1/workflows/executions/")) {
        const id = path.replace("/v1/workflows/executions/", "");
        return { id, definitionId: "def-ct", status: "running", input: OPENED_BY[id] ? { openedBy: OPENED_BY[id] } : {} };
      }
      if (path.includes("/executions?")) return executions;
      if (path.includes("definitions")) return DEFINITIONS;
      if (path.includes("/api/notices")) return NOTICES;
      if (path.startsWith("/api/tasks?")) return { items: [], nextCursor: null };
      return {};
    });

  it("greets the staff by name and fetches today's feeds", async () => {
    const api = todayApi({ items: [WAITING_VAN_THU] });
    const view = renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets).toContain("/v1/workflows/executions?limit=100&status=running");
    await screen.findByText(s.today.openedByYou);
    expect(view.container.textContent).toContain(s.today.greeting);
    expect(view.container.textContent).toContain("Nguyễn Văn A");
  });

  it("lists the running cases the unit itself opened, read from each case input", async () => {
    const api = todayApi({ items: [WAITING_LANH_DAO, OPENED_BY_UNIT] });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("CH-100003");
    const detailPaths = api.gets.filter(path => path.startsWith("/v1/workflows/executions/"));
    expect(detailPaths).toHaveLength(2);
    expect(screen.queryByText("CH-100002")).toBeNull();
  });

  it("shows the three latest notices of the bulletin board", async () => {
    const api = todayApi({ items: [] });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Tin một");
    expect(screen.getByText("Tin hai")).toBeTruthy();
    expect(screen.getByText("Tin ba")).toBeTruthy();
    expect(screen.queryByText("Tin bốn")).toBeNull();
    expect(screen.getByRole("link", { name: `${s.today.allNotices} →` }).getAttribute("href")).toBe("#/lam-viec/bang-tin");
    expect(screen.getByRole("link", { name: "Tin một" }).getAttribute("href")).toBe("#/lam-viec/bang-tin/n1");
    expect(screen.getAllByRole("link", { name: s.notices.readFull })).toHaveLength(3);
  });

  it("shows a bulletin failure and retries just that feed", async () => {
    let attempts = 0;
    const api = makeApi(path => {
      if (path === "/api/notices?limit=3") return ++attempts === 1 ? failure(503) : NOTICES;
      return { items: [], nextCursor: null };
    });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.unavailable);
    expect(screen.queryByText(s.today.noNotices)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: s.errors.retry }));
    await screen.findByText("Tin một");
    expect(api.gets.filter(path => path.includes("/executions?"))).toHaveLength(1);
  });

  it("shows the open-case shortcut when the staff's groups may open a deployed workflow", async () => {
    const api = todayApi({ items: [] });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Tin một");
    expect(screen.getByRole("link", { name: new RegExp(`^2. ${s.nav.openCase}`) }).getAttribute("href")).toBe("#/ho-so/mo");
  });

  it("hides the open-case shortcut when no pack workflow is openable", async () => {
    const api = todayApi({ items: [] });
    renderDesk(<TodayPage />, COORDINATOR, api.api);
    await screen.findByText("Tin một");
    expect(screen.queryByRole("link", { name: new RegExp(`^2. ${s.nav.openCase}`) })).toBeNull();
  });

  it("links opened cases to the detail route", async () => {
    const api = todayApi({ items: [OPENED_BY_UNIT] });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    const link = await screen.findByRole("link", { name: "CH-100003" });
    expect(link.getAttribute("href")).toBe(`#/ho-so/${OPENED_BY_UNIT.id}`);
  });

  it("renders the 403 message as plain Vietnamese", async () => {
    const api = todayApi(failure(403, "permission_required"));
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.forbiddenTitle);
    expect(screen.getByText(s.errors.forbidden)).toBeTruthy();
  });

  it("renders the network failure with a working retry action", async () => {
    const path = "/v1/workflows/executions?limit=100&status=running";
    const api = makeApi(url => url === path ? new TypeError("fetch failed") : { items: [], nextCursor: null });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.networkTitle);
    fireEvent.click(screen.getByRole("button", { name: s.errors.retry }));
    await waitFor(() => expect(api.gets.filter(url => url === path)).toHaveLength(2));
  });
});

const TASK_MINE = {
  taskId: "task-1",
  taskRef: "ref-task-1",
  caseId: "11111111-1111-4111-8111-111111111111",
  executionId: "44444444-4444-4444-8444-444444444444",
  definitionKey: "chuyentruong",
  stepKey: "tiep-nhan-ho-so",
  name: "Tiếp nhận hồ sơ",
  unit: "phong-giao-duc",
  candidateGroups: ["van-thu"],
  dueAt: "2020-11-20T08:00:00Z",
  overdue: true,
  claimedBy: "Nguyễn Văn A",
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
      if (path === "/api/notices?limit=3") return NOTICES as T;
      if (!path.startsWith("/api/tasks?")) return { items: [], nextCursor: null } as T;
      if (fail) throw fail;
      return { items: current, nextCursor: null } as T;
    },
    postJson: async <T,>(path: string, body?: unknown, opts?: { idempotencyKey?: string }): Promise<T | null> => {
      posts.push({ path, body, opts });
      const taskId = decodeURIComponent(path.split("/")[3] ?? "");
      if (path.endsWith("/claim")) {
        const claimed: TaskClaim = { taskId, claimedBy: "Nguyễn Văn A", claimedUntil: "2099-01-01T01:00:00Z" };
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
    patchJson: async () => { throw new Error("not used here"); },
    getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
    postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    postForm: async <T,>(): Promise<T> => { throw new Error("not used here"); },
    streamEvents: async (_path, { signal, onOpen, onEvent }) => {
      streamCount += 1;
      if (streamOnce && streamCount === 1) return;
      emit = onEvent;
      onOpen?.();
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

describe("today task inbox", () => {
  it("lists my claimed tasks and the group's pending tasks from GET /api/tasks", async () => {
    const api = makeTaskApi();
    renderToday(api.api);
    expect(api.gets).toContain("/api/tasks?limit=100");
    await screen.findByRole("heading", { name: s.today.mineTitle });
    const mine = cardOf(s.today.mineTitle);
    const group = cardOf(s.today.groupTitle);
    expect(within(mine).getByRole("link", { name: TASK_MINE.name })).toBeTruthy();
    expect(within(mine).queryByText(TASK_GROUP.name)).toBeNull();
    expect(within(group).getByText(TASK_GROUP.name)).toBeTruthy();
    expect(within(group).getByText(TASK_HELD.name)).toBeTruthy();
    expect(within(group).getByText(/Trần Thị B/)).toBeTruthy();
    expect(within(mine).getByRole("link", { name: TASK_MINE.name }).getAttribute("href")).toBe(`#/ho-so/${TASK_MINE.executionId}`);
  });

  it("lists pending group work from the task feed instead of the running cases feed", async () => {
    const staff = staffOf("truong", ["/truong/van-thu"]);
    const task = { ...TASK_MINE, unit: staff.facility, claimedBy: null, claimedUntil: null };
    const api = makeApi(path => {
      if (path.startsWith("/api/tasks?")) return { items: [task], nextCursor: null };
      if (path.includes("/executions?")) return { items: [WAITING_VAN_THU, WAITING_LANH_DAO] };
      return { items: [], nextCursor: null };
    });
    renderToday(api.api, staff);
    await screen.findByRole("link", { name: task.name });
    const group = cardOf(s.today.groupTitle);
    expect(within(group).getByText(EDUCATION_PACK.groups.find(group => group.id === "van-thu")!.name)).toBeTruthy();
    expect(screen.queryByText("CH-100002")).toBeNull();
  });

  it("distinguishes same-client tasks at the same step and links each to its case", async () => {
    const senderUnit = "truong-tieu-hoc-a1";
    const task = {
      ...TASK_MINE, claimedBy: null, claimedUntil: null, senderUnit,
      subject: "Hồ sơ số một", createdAt: "2026-11-19T10:00:00Z",
    };
    const other = {
      ...task, taskId: TASK_GROUP.taskId, caseId: TASK_GROUP.caseId,
      subject: "Hồ sơ số hai", createdAt: "2026-11-20T09:00:00Z",
    };
    const senderName = "Tiểu học A1";
    const api = makeApi(path => {
      if (path === "/api/tasks?limit=100") return { items: [task, other], nextCursor: null };
      if (path === "/api/unit-names") return { items: [{ id: senderUnit, name: senderName }] };
      return { items: [], nextCursor: null };
    });
    renderDeskPack(EDUCATION_PACK, staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"]), <TodayPage />, api.api, () => {}, true);
    await screen.findByText(task.subject);
    await screen.findAllByText(`${s.cases.sender}: ${senderName}`);
    for (const item of [task, other]) {
      const row = within(screen.getByText(item.subject).closest("li")!);
      expect(row.getByRole("link", { name: item.name }).getAttribute("href")).toBe(`#/ho-so/${item.caseId}`);
      expect(row.getByText(`${s.cases.code} ${item.caseId.slice(0, 8)}`)).toBeTruthy();
      expect(row.getByText(`${s.cases.sender}: ${senderName}`)).toBeTruthy();
      expect(row.getByText("Ngày mở").querySelector("time")?.dateTime).toBe(item.createdAt);
    }
  });

  it("shows tasks, same-client cases and bulletin notices together", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    const staff = staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"]);
    renderDeskPack(EDUCATION_PACK, staff, <TodayPage />, api.api, () => {}, true);
    expect((await screen.findByRole("link", { name: TASK_MINE.name })).getAttribute("href")).toBe(`#/ho-so/${TASK_MINE.caseId}`);
    expect(await screen.findByText("Tin một")).toBeTruthy();
    expect(await screen.findByText(s.today.openedByYou)).toBeTruthy();
    expect(api.gets).toContain("/api/cases?status=running&limit=20");
  });

  it("puts work before cases, notices and guidance, using verified names and all Directory pages", async () => {
    const staff = {
      ...staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu", "/phong-giao-duc/unknown-role", "/truong/hoc-vu"]),
      fullName: "Nguyễn Văn An",
      canPublish: true,
    };
    const receiver = "truong-noi-thanh";
    const recordType = EDUCATION_PACK.workflows[0].recordType;
    const { name: recordName } = EDUCATION_PACK.recordTypes.find(type => type.id === recordType)!;
    const role = EDUCATION_PACK.groups.find(group => group.id === "van-thu")!.name;
    const fallbackId = "abcdef12-1234-4234-8234-123456789abc";
    const summary = {
      caseId: TASK_MINE.caseId,
      recordType,
      subject: "Hồ sơ chuyển đến tháng 11",
      senderUnit: staff.facility,
      receiverUnit: receiver,
      overdue: true,
      updatedAt: "2026-11-30T09:00:00Z",
    };
    const api = makeApi(path => {
      if (path === "/api/tasks?limit=100") {
        return { items: [TASK_MINE, { ...TASK_GROUP, unit: "unknown-unit" }], nextCursor: null };
      }
      if (path === "/api/cases?status=running&limit=20") {
        return { items: [summary, { ...summary, caseId: fallbackId, subject: "", overdue: false }], nextCursor: null };
      }
      if (path === "/api/notices?limit=3") return NOTICES;
      if (path === "/api/unit-names") {
        return { items: [{ id: staff.facility, name: "Tên trong cấu hình" }] };
      }
      if (path === "/api/directory?type=units") {
        return { items: [{ kind: "unit", unit: staff.facility, name: "Phòng Giáo dục Nội Thành" }], nextCursor: "page+2" };
      }
      if (path === "/api/directory?type=units&cursor=page%2B2") {
        return { items: [{ kind: "unit", unit: receiver, name: "Trường Nội Thành" }], nextCursor: null };
      }
      throw new Error(`Unexpected path ${path}`);
    });
    const view = renderDeskPack(EDUCATION_PACK, staff, <TodayPage />, api.api, () => {}, true);
    const main = screen.getByRole("main");
    const greeting = await within(main).findByText((_, element) =>
      element?.tagName === "P" && element.textContent === "Chào, Nguyễn Văn An");
    expect(within(main).getAllByText(/Chào,/)).toHaveLength(1);
    await screen.findAllByText(`${role}, ${s.notices.publishRole} · Phòng Giáo dục Nội Thành`);
    expect(view.container.textContent).not.toContain("unknown-role");
    expect(view.container.textContent).not.toContain("Tên trong cấu hình");

    const mine = cardOf(s.today.mineTitle);
    expect(within(mine).getByRole("link", { name: TASK_MINE.name }).getAttribute("href")).toBe(`#/ho-so/${TASK_MINE.caseId}`);
    expect(within(mine).getByText("Phòng Giáo dục Nội Thành")).toBeTruthy();
    expect(within(mine).getByText(role)).toBeTruthy();
    expect(within(cardOf(s.today.groupTitle)).queryByText("unknown-unit")).toBeNull();

    const cases = cardOf(s.today.openedByYou);
    expect(within(cases).getAllByRole("link", { name: recordName }).map(link => link.getAttribute("href")))
      .toEqual([`#/ho-so/${TASK_MINE.caseId}`, `#/ho-so/${fallbackId}`]);
    expect(within(cases).getByText(summary.subject)).toBeTruthy();
    expect(within(cases).getByText("Hồ sơ · abcdef12")).toBeTruthy();
    expect(within(cases).getAllByText(/Gửi tới: Trường Nội Thành · Cập nhật/)).toHaveLength(2);
    expect(within(cases).getByText(s.today.overdue)).toBeTruthy();
    expect(within(cases).getByText(s.today.caseActive)).toBeTruthy();
    expect(cases.textContent).not.toContain(TASK_MINE.caseId);
    expect(cases.textContent).not.toContain(fallbackId);
    expect(greeting.compareDocumentPosition(mine) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(main).getAllByRole("heading", { level: 2 }).map(heading => heading.textContent)).toEqual([
      s.today.mineTitle, s.today.groupTitle, s.today.openedByYou, s.today.latestNotices, s.today.startTitle,
    ]);
    expect(api.gets.filter(path => path.startsWith("/api/directory?"))).toHaveLength(2);
    view.unmount();
  });

  it.each([true, false])("uses installed labels when Directory refuses access (names available: %s)", async available => {
    const staff = staffOf("unknown-unit", ["/unknown-unit/unknown-role"]);
    const name = "Đơn vị Nội Thành";
    const api = makeApi(path => {
      if (path.startsWith("/api/directory?")) return failure(403);
      if (path === "/api/unit-names") return available
        ? { items: [{ id: staff.facility, name }] }
        : failure(503);
      if (path.startsWith("/api/tasks?")) return { items: [{ ...TASK_GROUP, unit: staff.facility }] };
      return { items: [], nextCursor: null };
    });
    function ResolvedUnit() {
      const resolve = useResolvedLabel();
      return <output aria-label="Resolved value">{resolve(staff.facility, "unit")}</output>;
    }
    renderDeskPack(EDUCATION_PACK, staff, <><TodayPage /><ResolvedUnit /></>, api.api, () => {}, true);
    await screen.findByRole("heading", { name: s.today.groupTitle });
    const group = cardOf(s.today.groupTitle);
    const account = screen.getAllByRole("button", { name: `Tài khoản ${staff.displayName}` })[0];
    await waitFor(() => expect(screen.getByLabelText("Resolved value").textContent)
      .toBe(available ? name : staff.facility));
    expect(account.textContent).not.toContain(staff.facility);
    expect(account.textContent).not.toContain("unknown-role");
    expect(group.textContent).not.toContain(staff.facility);
    if (available) {
      expect(within(account).getByText(name)).toBeTruthy();
      expect(within(group).getByText(name)).toBeTruthy();
    }
    expect(api.gets.filter(path => path === "/api/unit-names")).toHaveLength(1);
  });

  it("flags tasks whose handling deadline has passed", async () => {
    const api = makeTaskApi();
    renderToday(api.api);
    await screen.findByRole("heading", { name: s.today.mineTitle });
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
    expect(api.posts[0]).toEqual({ path: `/api/tasks/${TASK_GROUP.taskId}/claim`, body: { taskRef: TASK_GROUP.taskRef }, opts: undefined });
    await waitFor(() => {
      const mine = cardOf(s.today.mineTitle);
      expect(within(mine).getByText(TASK_GROUP.name)).toBeTruthy();
    });
    expect(screen.getByRole("status").textContent).toBe(s.today.claimed);
  });

  it("completes a task with the pack step form and an idempotency key", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    renderToday(api.api);
    await screen.findByRole("heading", { name: s.today.mineTitle });
    fireEvent.change(screen.getByLabelText(fieldLabel(s.today.decisionLabel)), { target: { value: "tiep-nhan" } });
    fireEvent.change(screen.getByLabelText("Ghi chú tiếp nhận"), { target: { value: "Đã nhận hồ sơ" } });
    fireEvent.click(screen.getByRole("button", { name: s.today.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe(`/api/tasks/${TASK_MINE.taskId}/complete`);
    expect(api.posts[0].body).toEqual({ taskRef: TASK_MINE.taskRef, decision: "tiep-nhan", form: { "ghi-chu-tiep-nhan": "Đã nhận hồ sơ" } });
    expect(api.posts[0].opts?.idempotencyKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    await waitFor(() => expect(screen.queryByRole("link", { name: TASK_MINE.name })).toBeNull());
  });

  it("keeps a required task select empty until the staff chooses an option", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    const pack: typeof EDUCATION_PACK = {
      ...EDUCATION_PACK,
      workflows: EDUCATION_PACK.workflows.map(workflow => ({
        ...workflow,
        steps: workflow.steps.map(step => step.id === TASK_MINE.stepKey ? {
          ...step,
          form: { fields: [{ id: "ket-qua", label: "Kết quả tiếp nhận", type: "select", required: true, options: ["Đủ", "Thiếu"] }] },
        } : step),
      })),
    };
    renderDeskPack(pack, staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"]), <TodayPage />, api.api);
    const select = await screen.findByLabelText(fieldLabel("Kết quả tiếp nhận")) as HTMLSelectElement;
    expect(select.value).toBe("");
    expect(select.selectedOptions[0].textContent).toBe(s.selectPlaceholder);
    expect(select.checkValidity()).toBe(false);
    fireEvent.change(screen.getByLabelText(fieldLabel(s.today.decisionLabel)), { target: { value: "tiep-nhan" } });
    const submit = screen.getByRole("button", { name: s.today.submit });
    fireEvent.click(submit);
    expect(api.posts).toHaveLength(0);
    fireEvent.change(select, { target: { value: "Đủ" } });
    fireEvent.click(submit);
    await waitFor(() => expect(api.posts[0]?.body).toMatchObject({ form: { "ket-qua": "Đủ" } }));
  });

  it("requires a reason when the selected pack decision declares one", async () => {
    const api = makeTaskApi({ tasks: [TASK_MINE] });
    renderToday(api.api);
    await screen.findByRole("heading", { name: s.today.mineTitle });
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
    expect(api.gets.filter(path => path.startsWith("/api/tasks?")).length).toBeGreaterThanOrEqual(2);
  });

  it("reconnects and refreshes after the event stream disconnects", async () => {
    const api = makeTaskApi({ tasks: [TASK_GROUP], streamOnce: true });
    renderToday(api.api);
    await screen.findByText(TASK_GROUP.name);
    await waitFor(() => expect(api.gets.filter(path => path.startsWith("/api/tasks?")).length).toBeGreaterThanOrEqual(2));
    api.setTasks([TASK_GROUP, TASK_MINE]);
    await screen.findByRole("link", { name: TASK_MINE.name }, { timeout: 3000 });
    expect(api.streams).toBeGreaterThan(1);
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
  it("lists the notices addressed to the caller and marks the pinned ones", async () => {
    const api = makeApi(() => NOTICES);
    const view = renderDesk(<NoticesPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets.filter(path => path === "/api/notices")).toHaveLength(1);
    await screen.findByText("Tin một");
    expect(screen.getByText("Tin bốn")).toBeTruthy();
    expect(screen.getByText("Nội dung tin hai.")).toBeTruthy();
    expect(screen.getByText(s.notices.pinned)).toBeTruthy();
    expect(view.container.textContent).toContain("Phòng Giáo dục");
    expect(view.container.textContent).toContain(`${s.notices.toGroup} Học vụ`);
  });

  it("opens the exact notice a search result points at, even when it is not on the first board page", async () => {
    const focused = { ...NOTICES.items[0], id: "n-focus", title: "Tin đích" };
    const api = makeApi(path => path === `/api/notices/${focused.id}` ? focused : ({ items: [], nextCursor: null }));
    renderDesk(<NoticesPage focusId={focused.id} />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Tin đích");
    expect(api.gets).toContain(`/api/notices/${focused.id}`);
    expect(screen.getByText("Nội dung tin một.")).toBeTruthy();
  });

  it("shows the publish form and pin controls only to the accounts with the verified publication right", async () => {
    for (const staff of [EDUCATION_OFFICER, COORDINATOR]) {
      const api = makeApi(() => NOTICES);
      const { unmount } = renderDesk(<NoticesPage />, staff, api.api);
      await screen.findByText("Tin một");
      if (staff.canPublish) {
        expect(screen.queryByText(s.notices.formTitle)).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: s.notices.compose }));
        expect(screen.getByText(s.notices.formTitle)).toBeTruthy();
        expect(screen.getByRole("button", { name: s.notices.submit })).toBeTruthy();
        expect(screen.getByRole("button", { name: s.notices.unpin })).toBeTruthy();
      } else {
        expect(screen.queryByRole("button", { name: s.notices.compose })).toBeNull();
        expect(screen.queryByText(s.notices.formTitle)).toBeNull();
        expect(screen.queryByRole("button", { name: s.notices.unpin })).toBeNull();
      }
      unmount();
    }
  });

  it("posts a group notice to the author's own unit and reloads the board", async () => {
    const api = makeApi(() => ({ items: [], nextCursor: null }), () => ({ id: "n1" }));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.change(screen.getByLabelText(s.notices.audienceLabel), { target: { value: "group" } });
    fireEvent.change(screen.getByLabelText(s.notices.groupLabel), { target: { value: "hoc-vu" } });
    fireEvent.click(screen.getByLabelText(s.notices.pinOnPublish));
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe("/api/notices");
    expect(api.posts[0].body).toEqual({ title: "Tin mới", body: "Nội dung.", audience: { kind: "group", unit: COORDINATOR.facility, group: "hoc-vu" }, pinned: true });
    await waitFor(() => expect(api.gets.filter(path => path === "/api/notices")).toHaveLength(2));
    expect(screen.getByRole("status").textContent).toBe(s.notices.posted);
    expect(screen.queryByText("Tin mới")).toBeNull();
  });

  it("addresses a group of the caller's own unit without asking for any identifier", async () => {
    const api = makeApi(() => ({ items: [], nextCursor: null }), () => ({ id: "n1" }));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin nhóm" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.change(screen.getByLabelText(s.notices.audienceLabel), { target: { value: "group" } });
    expect(screen.getAllByRole("textbox").map(box => box.getAttribute("type"))).not.toContain("search");
    expect(screen.queryByLabelText(/Mã|Đơn vị nhận/)).toBeNull();
    fireEvent.change(screen.getByLabelText(s.notices.groupLabel), { target: { value: "hoc-vu" } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].body).toEqual({ title: "Tin nhóm", body: "Nội dung.", audience: { kind: "group", unit: COORDINATOR.facility, group: "hoc-vu" } });
  });

  it("asks to choose a group instead of posting an empty one", async () => {
    const api = makeApi(() => ({ items: [], nextCursor: null }), () => ({ id: "n1" }));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin nhóm" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.change(screen.getByLabelText(s.notices.audienceLabel), { target: { value: "group" } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.invalidAudience);
    expect(api.posts).toHaveLength(0);
  });

  it("reads each notice with plain words: who posted it and who it goes to, never identifiers", async () => {
    const api = makeApi(() => NOTICES);
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    await screen.findByText("Tin một");
    expect(screen.getAllByText(s.notices.toAll).length).toBeGreaterThan(0);
    expect(screen.queryByText(/hoc-vu/)).toBeNull();
    expect(screen.getAllByText(new RegExp(`${s.notices.postedBy} Phòng Giáo dục`)).length).toBeGreaterThan(0);
  });

  it("pins and unpins a notice through the pin route", async () => {
    let pinned = true;
    const api = makeApi(
      () => ({ ...NOTICES, items: [{ ...NOTICES.items[0], pinned }] }),
      (_path, body) => {
        pinned = (body as { pinned: boolean }).pinned;
        return { ...NOTICES.items[0], pinned };
      },
    );
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    await screen.findByText("Tin một");
    fireEvent.click(await screen.findByRole("button", { name: s.notices.unpin }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0]).toEqual({ path: "/api/notices/n1/pin", body: { pinned: false } });
    fireEvent.click(await screen.findByRole("button", { name: s.notices.pin }));
    await screen.findByRole("button", { name: s.notices.unpin });
    expect(api.posts[1]).toEqual({ path: "/api/notices/n1/pin", body: { pinned: true } });
  });

  it("retries the same publication with the original idempotency key", async () => {
    let calls = 0;
    const api = makeApi(() => NOTICES, () => ++calls === 1 ? failure(503) : NOTICES.items[0]);
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    const submit = screen.getByRole("button", { name: s.notices.submit });
    fireEvent.click(submit);
    await screen.findByText(s.notices.failed);
    fireEvent.click(submit);
    await screen.findByText(s.notices.posted);
    expect(api.posts[0].key).toBeTruthy();
    expect(api.posts[1]).toEqual(api.posts[0]);
  });

  it("blocks an out-of-range title or body before sending", async () => {
    const api = makeApi(() => NOTICES, () => null);
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.invalid);
    expect(api.posts).toHaveLength(0);
  });

  it("tells the publisher when publishing is refused", async () => {
    const api = makeApi(() => NOTICES, () => failure(403, "forbidden"));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    fireEvent.click(await screen.findByRole("button", { name: s.notices.compose }));
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.publishForbidden);
  });

  it("renders the 403 message on a refusing board", async () => {
    const api = makeApi(() => failure(403, null));
    renderDesk(<NoticesPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.forbidden);
  });
});

// ---------------------------------------------------------------- H · Danh bạ

describe("directory page", () => {
  it("searches units through the Workspace API", async () => {
    const api = makeApi(() => DIR_UNITS);
    const view = renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets.filter(path => path.startsWith("/api/directory?"))).toEqual(["/api/directory?type=units"]);
    await within(screen.getByRole("main")).findByText("Đơn vị Một");
    expect(screen.getByText("Đơn vị Hai")).toBeTruthy();
    expect(view.container.textContent).toContain(s.directory.kindUnit);
    expect(view.container.textContent).not.toContain("subject-1");
  });

  it("searches people by name inside the selected unit", async () => {
    const api = makeApi(path => {
      if (!path.includes("type=members")) return DIR_UNITS;
      return path.includes("q=nguyen")
        ? { items: DIR_MEMBERS.items.slice(0, 1), nextCursor: null }
        : DIR_MEMBERS;
    });
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await within(screen.getByRole("main")).findByText("Đơn vị Một");
    fireEvent.change(screen.getByLabelText(s.directory.typeLabel), { target: { value: "members" } });
    await waitFor(() => expect(api.gets).toContain("/api/directory?type=members&unit=truong"));
    fireEvent.change(screen.getByLabelText(s.directory.memberSearchLabel), { target: { value: "nguyen" } });
    fireEvent.click(screen.getByRole("button", { name: s.directory.search }));
    await waitFor(() => expect(api.gets).toContain("/api/directory?type=members&unit=truong&q=nguyen"));
    await screen.findByText("nguyen.van.a");
    expect(screen.queryByText("tran.thi.b")).toBeNull();
  });

  it("loads the next page with the cursor of the previous answer", async () => {
    const api = makeApi(path => path.includes("cursor=next")
      ? { items: [{ kind: "unit", unit: "phong-giao-duc", unitType: "phong-giao-duc", name: "Đơn vị Hai" }], nextCursor: null }
      : { items: [{ kind: "unit", unit: "truong", unitType: "phong-giao-duc", name: "Đơn vị Một" }], nextCursor: "next" });
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await within(screen.getByRole("main")).findByText("Đơn vị Một");
    fireEvent.click(screen.getByRole("button", { name: s.directory.loadMore }));
    await screen.findByText("Đơn vị Hai");
    expect(api.gets.filter(path => path.startsWith("/api/directory?"))[1]).toBe("/api/directory?type=units&cursor=next");
  });

  it("keeps a new directory search when an old page finishes afterward", async () => {
    let resolvePage!: (value: unknown) => void;
    const oldPage = new Promise(resolve => { resolvePage = resolve; });
    const api = makeApi(path => {
      if (path.includes("cursor=next")) return oldPage;
      if (path.includes("q=none")) return { items: [], nextCursor: null };
      return { items: DIR_UNITS.items.slice(0, 1), nextCursor: "next" };
    });
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await within(screen.getByRole("main")).findByText("Đơn vị Một");
    fireEvent.click(screen.getByRole("button", { name: s.directory.loadMore }));
    fireEvent.change(screen.getByLabelText(s.directory.searchLabel), { target: { value: "none" } });
    fireEvent.click(screen.getByRole("button", { name: s.directory.search }));
    await screen.findByText(s.directory.empty);
    await act(async () => { resolvePage(DIR_UNITS); });
    expect(screen.queryByText("Đơn vị Hai")).toBeNull();
  });

  it("shows the directory-admin refusal in plain Vietnamese", async () => {
    const api = makeApi(() => failure(403, "forbidden"));
    renderDesk(<DirectoryPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.directory.forbiddenTitle);
    expect(screen.getByText(s.directory.forbidden)).toBeTruthy();
  });
});
