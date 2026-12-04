// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { screen, fireEvent, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodayPage, type DeskApi } from "../src/desk";
import type { Task } from "../src/desk/data";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_PACK, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; vi.restoreAllMocks(); });

const STAFF = staffOf("phong-giao-duc", ["/phong-giao-duc/van-thu"]);

const TASK_MINE_OVERDUE: Task = {
  taskId: "task-1",
  taskRef: "ref-1",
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

const TASK_GROUP_WAITING: Task = {
  taskId: "task-2",
  taskRef: "ref-2",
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

const makeApi = (tasks: readonly Task[]): DeskApi => ({
  getJson: async <T,>(path: string): Promise<T> => {
    if (path.startsWith("/api/tasks?")) return { items: tasks, nextCursor: null } as T;
    if (path === "/api/notices?limit=3") return { items: [] } as T;
    if (path.includes("executions")) return { items: [] } as T;
    if (path.includes("definitions")) return { items: [] } as T;
    if (path.includes("/api/cases")) return { items: [], nextCursor: null } as T;
    return {} as T;
  },
  postJson: async <T,>(): Promise<T | null> => null,
  patchJson: async () => { throw new Error("not used here"); },
  getBlob: async (): Promise<Blob> => { throw new Error("not used here"); },
  postBytes: async <T,>(): Promise<T> => { throw new Error("not used here"); },
  postForm: async <T,>(): Promise<T> => { throw new Error("not used here"); },
});

const renderToday = (tasks: readonly Task[] = [TASK_MINE_OVERDUE, TASK_GROUP_WAITING]) =>
  renderDeskPack(EDUCATION_PACK, STAFF, <TodayPage />, makeApi(tasks));

const cardOf = (title: string): HTMLElement => {
  const heading = screen.getAllByRole("heading", { level: 2 }).find(candidate => candidate.textContent?.startsWith(title));
  if (!heading?.parentElement?.parentElement) throw new Error(`không có thẻ ${title}`);
  return heading.parentElement.parentElement;
};

describe("today kanban view", () => {
  it("starts on the list view with the list button pressed", async () => {
    renderToday();
    await screen.findByRole("heading", { name: s.today.mineTitle });
    expect(screen.getByRole("button", { name: s.today.viewList }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: s.today.viewBoard }).getAttribute("aria-pressed")).toBe("false");
    expect(screen.getByRole("heading", { name: s.today.mineTitle })).toBeTruthy();
    expect(screen.getByText(s.today.groupTitle)).toBeTruthy();
  });

  it("switches to the board view with three titled columns", async () => {
    renderToday();
    await screen.findByRole("heading", { name: s.today.mineTitle });
    fireEvent.click(screen.getByRole("button", { name: s.today.viewBoard }));
    expect(screen.getByRole("button", { name: s.today.viewBoard }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: s.today.viewList }).getAttribute("aria-pressed")).toBe("false");
    expect(cardOf(s.today.boardWaiting)).toBeTruthy();
    expect(cardOf(s.today.boardMine)).toBeTruthy();
    expect(cardOf(s.today.boardOverdue)).toBeTruthy();
    expect(screen.queryByRole("heading", { name: s.today.mineTitle })).toBeNull();
  });

  it("puts an overdue task in the overdue column", async () => {
    renderToday();
    await screen.findByRole("heading", { name: s.today.mineTitle });
    fireEvent.click(screen.getByRole("button", { name: s.today.viewBoard }));
    const overdue = cardOf(s.today.boardOverdue);
    expect(within(overdue).getAllByText(TASK_MINE_OVERDUE.name).length).toBeGreaterThan(0);
    const waiting = cardOf(s.today.boardWaiting);
    expect(within(waiting).getAllByText(TASK_GROUP_WAITING.name).length).toBeGreaterThan(0);
    expect(within(waiting).queryByText(TASK_MINE_OVERDUE.name)).toBeNull();
    await waitFor(() => expect(within(cardOf(s.today.boardMine)).queryByText(TASK_MINE_OVERDUE.name)).toBeNull());
  });
});
