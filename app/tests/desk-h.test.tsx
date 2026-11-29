// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { act, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import {
  DirectoryPage,
  NoticesPage,
  TodayPage,
  type DeskApi,
} from "../src/desk";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, EDUCATION_OFFICER, COORDINATOR, renderDeskPack, staffOf } from "./helpers";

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
      getBlob: async () => { throw new Error("not used here"); },
      postBytes: async () => { throw new Error("not used here"); },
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
      return {};
    });

  it("greets the staff by name and unit and fetches today's feeds", async () => {
    const api = todayApi({ items: [WAITING_VAN_THU] });
    const view = renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets[0]).toBe("/v1/workflows/executions?limit=100&status=running");
    await screen.findByText(s.today.waitingMine);
    expect(view.container.textContent).toContain(s.today.greeting);
    expect(view.container.textContent).toContain("Nguyễn Văn A");
    expect(view.container.textContent).toContain("Trường học");
  });

  it("lists only the running cases waiting at the staff's groups", async () => {
    const api = todayApi({ items: [WAITING_VAN_THU, WAITING_LANH_DAO] });
    renderDesk(<TodayPage />, staffOf("truong", ["/truong/hoc-vu", "/truong/van-thu"]), api.api);
    await screen.findByText("CH-100001");
    expect(screen.getByText(STEP_VAN_THU)).toBeTruthy();
    expect(screen.queryByText("CH-100002")).toBeNull();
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
  });

  it("shows a bulletin failure and retries just that feed", async () => {
    let attempts = 0;
    const api = makeApi(path => {
      if (path === "/api/notices?limit=3") return ++attempts === 1 ? failure(503) : NOTICES;
      return { items: [] };
    });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.generic);
    expect(screen.queryByText(s.today.noNotices)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: s.errors.retry }));
    await screen.findByText("Tin một");
    expect(api.gets.filter(path => path.includes("/executions?"))).toHaveLength(1);
  });

  it("shows the open-case shortcut when the staff's groups may open a deployed workflow", async () => {
    const api = todayApi({ items: [] });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText("Tin một");
    expect(screen.getByRole("link", { name: `${s.today.openCase} →` }).getAttribute("href")).toBe("#/ho-so/mo");
  });

  it("hides the open-case shortcut when no pack workflow is openable", async () => {
    const api = todayApi({ items: [] });
    renderDesk(<TodayPage />, COORDINATOR, api.api);
    await screen.findByText("Tin một");
    expect(screen.queryByRole("link", { name: `${s.today.openCase} →` })).toBeNull();
  });

  it("links the waiting cases to the moved detail route", async () => {
    const api = todayApi({ items: [WAITING_VAN_THU] });
    renderDesk(<TodayPage />, staffOf("truong", ["/truong/hoc-vu", "/truong/van-thu"]), api.api);
    await screen.findByText("CH-100001");
    expect(screen.getByRole("link", { name: "CH-100001" }).getAttribute("href")).toBe("#/ho-so/11111111-1111-4111-8111-111111111111");
  });

  it("renders the 403 message as plain Vietnamese", async () => {
    const api = todayApi(failure(403, "permission_required"));
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.forbiddenTitle);
    expect(screen.getByText(s.errors.forbidden)).toBeTruthy();
  });

  it("renders the network failure with a working retry action", async () => {
    const api = makeApi(() => { throw new TypeError("fetch failed"); });
    renderDesk(<TodayPage />, EDUCATION_OFFICER, api.api);
    await screen.findByText(s.errors.networkTitle);
    fireEvent.click(screen.getByRole("button", { name: s.errors.retry }));
    await waitFor(() => expect(api.gets.length).toBeGreaterThan(4));
  });
});

// ---------------------------------------------------------------- H · Bảng tin

describe("notices page", () => {
  it("lists the notices addressed to the caller and marks the pinned ones", async () => {
    const api = makeApi(() => NOTICES);
    const view = renderDesk(<NoticesPage />, EDUCATION_OFFICER, api.api);
    expect(api.gets).toEqual(["/api/notices"]);
    await screen.findByText("Tin một");
    expect(screen.getByText("Tin bốn")).toBeTruthy();
    expect(screen.getByText("Nội dung tin hai.")).toBeTruthy();
    expect(screen.getByText(s.notices.pinned)).toBeTruthy();
    expect(view.container.textContent).toContain("Phòng Giáo dục");
    expect(view.container.textContent).toContain("Trường học · Học vụ");
  });

  it("shows the publish form and pin controls only to the accounts with the verified publication right", async () => {
    for (const staff of [EDUCATION_OFFICER, COORDINATOR]) {
      const api = makeApi(() => NOTICES);
      const { unmount } = renderDesk(<NoticesPage />, staff, api.api);
      await screen.findByText("Tin một");
      if (staff.canPublish) {
        expect(screen.getByText(s.notices.formTitle)).toBeTruthy();
        expect(screen.getByRole("button", { name: s.notices.submit })).toBeTruthy();
        expect(screen.getByRole("button", { name: s.notices.unpin })).toBeTruthy();
      } else {
        expect(screen.queryByText(s.notices.formTitle)).toBeNull();
        expect(screen.queryByRole("button", { name: s.notices.unpin })).toBeNull();
      }
      unmount();
    }
  });

  it("posts a group notice to the chosen unit and reloads the board", async () => {
    const api = makeApi(() => ({ items: [], nextCursor: null }), () => ({ id: "n1" }));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    await screen.findByText(s.notices.formTitle);
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "Tin mới" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.change(screen.getByLabelText(s.notices.audienceLabel), { target: { value: "group" } });
    fireEvent.change(screen.getByLabelText(s.notices.unitId), { target: { value: "truong" } });
    fireEvent.change(screen.getByLabelText(s.notices.groupId), { target: { value: "hoc-vu" } });
    fireEvent.click(screen.getByLabelText(s.notices.pinOnPublish));
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await waitFor(() => expect(api.posts).toHaveLength(1));
    expect(api.posts[0].path).toBe("/api/notices");
    expect(api.posts[0].body).toEqual({ title: "Tin mới", body: "Nội dung.", audience: { kind: "group", unit: "truong", group: "hoc-vu" }, pinned: true });
    await waitFor(() => expect(api.gets.length).toBe(2));
    expect(screen.getByRole("status").textContent).toBe(s.notices.posted);
    expect(screen.queryByText("Tin mới")).toBeNull();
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
    await screen.findByText(s.notices.formTitle);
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
    await screen.findByText(s.notices.formTitle);
    fireEvent.change(screen.getByLabelText(s.notices.titleLabel), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText(s.notices.bodyLabel), { target: { value: "Nội dung." } });
    fireEvent.click(screen.getByRole("button", { name: s.notices.submit }));
    await screen.findByText(s.notices.invalid);
    expect(api.posts).toHaveLength(0);
  });

  it("tells the publisher when publishing is refused", async () => {
    const api = makeApi(() => NOTICES, () => failure(403, "forbidden"));
    renderDesk(<NoticesPage />, COORDINATOR, api.api);
    await screen.findByText(s.notices.formTitle);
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
    expect(api.gets).toEqual(["/api/directory?type=units"]);
    await screen.findByText("Đơn vị Một");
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
    await screen.findByText("Đơn vị Một");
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
    await screen.findByText("Đơn vị Một");
    fireEvent.click(screen.getByRole("button", { name: s.directory.loadMore }));
    await screen.findByText("Đơn vị Hai");
    expect(api.gets[1]).toBe("/api/directory?type=units&cursor=next");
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
    await screen.findByText("Đơn vị Một");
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
