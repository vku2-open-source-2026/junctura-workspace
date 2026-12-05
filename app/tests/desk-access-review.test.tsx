// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeskApi } from "../src/desk";
import { DATA_ROUTES, dataPageFor } from "../src/desk/d";
import type {
  ExceptionalAccessReview,
  ExceptionalAccessReviewPage,
  ExceptionalAccessReviewResult,
} from "../src/desk/d/logic";
import { dataStrings as d } from "../src/desk/d/strings";
import { EDUCATION_PACK, fieldLabel, renderDeskPack, staffOf } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const failure = (status: number, code: string | null = null) => Object.assign(new Error("api"), { status, code });
const UNIT = "phong-dieu-hanh";
const COORDINATOR = staffOf(UNIT, [`/${UNIT}/hau-kiem`]);
const STAMP = "2026-11-30T09:00:00.000Z";
const PENDING_ID = "55555555-5555-4555-8555-555555555555";
const REVIEWED_ID = "66666666-6666-4666-8666-666666666666";

const pending = (): ExceptionalAccessReview => ({
  taskId: PENDING_ID,
  executionId: PENDING_ID,
  state: "pending",
  actor: "nguyen-van-a",
  capabilityId: "urn:junctura:capability:33333333-3333-4333-8333-333333333333:lookup",
  subjectId: "subject-7",
  accessedAt: "2026-11-29T08:00:00Z",
  justification: "Người bệnh không liên lạc được trong ca trực.",
  reviewedAt: null,
  reason: null,
});

const reviewed = (): ExceptionalAccessReview => ({
  taskId: REVIEWED_ID,
  executionId: REVIEWED_ID,
  state: "valid",
  actor: "tran-thi-b",
  capabilityId: "urn:junctura:capability:33333333-3333-4333-8333-333333333333:lookup",
  subjectId: "subject-8",
  accessedAt: "2026-11-28T08:00:00Z",
  justification: "Cần đối chiếu hồ sơ ngoài giờ tiếp nhận.",
  reviewedAt: "2026-11-29T09:00:00Z",
  reason: "Đã đối chiếu với phiếu yêu cầu.",
});

interface PostCall {
  path: string;
  body: unknown;
}

function makeApi({ items = [pending(), reviewed()], fail }: { items?: ExceptionalAccessReview[]; fail?: Error } = {}) {
  const gets: string[] = [];
  const posts: PostCall[] = [];
  let state = [...items];
  const page = (): ExceptionalAccessReviewPage => ({ unit: UNIT, items: state });
  const api: DeskApi = {
    getJson: async path => {
      gets.push(path);
      if (fail) throw fail;
      if (path === "/api/unit-names") return { items: [{ id: UNIT, name: "Phòng Điều hành" }] } as never;
      if (path === "/api/exceptional-accesses") return page() as never;
      throw new Error(`unexpected ${path}`);
    },
    postJson: async (path, body) => {
      posts.push({ path, body });
      if (fail) throw fail;
      const input = body as { decision: "valid" | "invalid"; reason: string };
      const result: ExceptionalAccessReviewResult = {
        taskId: PENDING_ID,
        executionId: PENDING_ID,
        state: input.decision,
        reviewedAt: STAMP,
        reason: input.reason,
        reviewer: { subject: "login-42", displayName: "Nguyễn Văn A", unit: UNIT },
      };
      state = state.map(item => item.executionId === PENDING_ID
        ? { ...item, state: input.decision, reviewedAt: STAMP, reason: input.reason }
        : item);
      return result as never;
    },
    patchJson: async () => { throw new Error("not used here"); },
    getBlob: async () => new Blob(),
    postBytes: async () => null as never,
    postForm: async () => null as never,
  };
  return { api, gets, posts };
}

const renderPage = (api: DeskApi) =>
  renderDeskPack(EDUCATION_PACK, COORDINATOR, dataPageFor("/dieu-hanh/hau-kiem")!, api, () => {}, true);

describe("exceptional access review page", () => {
  it("registers the review page and its menu route", () => {
    expect(DATA_ROUTES.map(route => route.path)).toContain("/dieu-hanh/hau-kiem");
    expect(dataPageFor("/dieu-hanh/hau-kiem")).not.toBeNull();
  });

  it("lists the unit queue with each justification, saved conclusion and reviewer trace", async () => {
    const fake = makeApi();
    renderPage(fake.api);
    await screen.findByText(pending().justification);
    expect(fake.gets.filter(path => path.startsWith("/api/exceptional-accesses"))).toEqual(["/api/exceptional-accesses"]);
    expect(await screen.findByText("Phòng Điều hành · 2")).toBeTruthy();
    expect(screen.getByText("55555555…5555")).toBeTruthy();
    expect(screen.getByRole("main").textContent).not.toContain(PENDING_ID);
    expect(screen.getByRole("main").textContent).not.toContain(REVIEWED_ID);
    expect(screen.getByRole("main").textContent).not.toContain(pending().capabilityId);
    expect(screen.getByText(pending().actor)).toBeTruthy();
    expect(screen.getByText(reviewed().reason!)).toBeTruthy();
    expect(screen.getByText(d.review.statePending)).toBeTruthy();
    expect(screen.getAllByText(d.review.stateValid).length).toBeGreaterThan(0);
    expect(screen.getByText(d.review.reviewerUnknown)).toBeTruthy();
  });

  it("copies the full access id from its shortened reference", async () => {
    const writeText = vi.fn(async () => {});
    const clipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      renderPage(makeApi({ items: [pending()] }).api);
      fireEvent.click(await screen.findByRole("button", { name: "Sao chép mã lượt truy cập" }));
      expect(writeText).toHaveBeenCalledWith(PENDING_ID);
      expect(await screen.findByRole("button", { name: "Đã sao chép mã lượt truy cập" })).toBeTruthy();
    } finally {
      if (clipboard) Object.defineProperty(navigator, "clipboard", clipboard);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  it("saves a conclusion and shows the access, decision and verified reviewer", async () => {
    const fake = makeApi();
    renderPage(fake.api);
    await screen.findByText(pending().justification);

    const decision = screen.getByLabelText(fieldLabel(d.review.decisionLabel)) as HTMLSelectElement;
    expect(decision.value).toBe("");
    expect(decision.selectedOptions[0].textContent).toBe(d.review.decisionPlaceholder);
    fireEvent.change(screen.getByLabelText(d.review.reasonLabel), {
      target: { value: "Không có phiếu yêu cầu tương ứng." },
    });
    const submit = screen.getByRole("button", { name: d.review.submit });
    fireEvent.click(submit);
    expect(fake.posts).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.change(decision, { target: { value: "invalid" } });
    fireEvent.click(submit);
    const confirmation = await screen.findByRole("dialog", { name: d.review.confirmTitle });
    expect(within(confirmation).getByText(d.review.decisionInvalid)).toBeTruthy();
    expect(within(confirmation).getByText("Không có phiếu yêu cầu tương ứng.")).toBeTruthy();
    expect(fake.posts).toHaveLength(0);
    fireEvent.click(within(confirmation).getByRole("button", { name: "Huỷ" }));
    expect(fake.posts).toHaveLength(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(submit);
    fireEvent.click(within(await screen.findByRole("dialog", { name: d.review.confirmTitle })).getByRole("button", { name: d.review.confirmSubmit }));

    await waitFor(() => expect(fake.posts).toEqual([{
      path: `/api/exceptional-accesses/${PENDING_ID}/review`,
      body: { decision: "invalid", reason: "Không có phiếu yêu cầu tương ứng." },
    }]));
    expect(await screen.findByText(d.review.saved)).toBeTruthy();
    expect(screen.getByText(d.review.stateInvalid)).toBeTruthy();
    expect(screen.getByText("Nguyễn Văn A · login-42 · Phòng Điều hành")).toBeTruthy();
    expect(screen.queryByRole("button", { name: d.review.submit })).toBeNull();
    expect(fake.gets.filter(path => path.startsWith("/api/exceptional-accesses"))).toHaveLength(1);
  });

  it("keeps a blank reason on the page without calling the API", async () => {
    const fake = makeApi();
    renderPage(fake.api);
    await screen.findByText(pending().justification);
    fireEvent.change(screen.getByLabelText(fieldLabel(d.review.decisionLabel)), { target: { value: "valid" } });
    fireEvent.click(screen.getByRole("button", { name: d.review.submit }));
    expect(await screen.findByText(d.review.invalid)).toBeTruthy();
    expect(fake.posts).toHaveLength(0);
  });

  it("shows the refusal of a caller outside the review role or unit", async () => {
    const fake = makeApi({ fail: failure(403, "forbidden") });
    renderPage(fake.api);
    expect(await screen.findByText(d.review.forbiddenTitle)).toBeTruthy();
    expect(screen.getByText(d.review.forbidden)).toBeTruthy();
    expect(fake.posts).toHaveLength(0);
  });
});
