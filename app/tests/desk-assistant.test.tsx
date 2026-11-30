// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { DeskApi } from "../src/desk";
import { AssistantPage } from "../src/desk/assistant";
import type { AssistantAnswer } from "../src/desk/data";
import { deskStrings as s } from "../src/desk/strings";
import { EDUCATION_OFFICER, EDUCATION_PACK, renderDeskPack } from "./helpers";

afterEach(() => { window.location.hash = ""; });

const NOTICE_ID = "aa0b1c2d-3333-4444-8555-666677778899";
const DOCUMENT_ID = "6f7a8b9c-1111-4222-8333-444455556677";

const answer: AssistantAnswer = {
  answer: "Gửi hồ sơ trước ngày 30/11.",
  sources: [
    { kind: "notice", id: NOTICE_ID, title: "Hướng dẫn gửi hồ sơ", url: `#/lam-viec/bang-tin/${NOTICE_ID}` },
    { kind: "document", id: DOCUMENT_ID, title: "quy-trinh.pdf", url: `#/lam-viec/tai-lieu/${DOCUMENT_ID}` },
  ],
};

function makeApi(handler: (path: string, body: unknown) => unknown | Promise<unknown>) {
  const posts: { path: string; body: unknown }[] = [];
  const api: DeskApi = {
    getJson: async () => ({ items: [], nextCursor: null }) as never,
    postJson: async (path, body) => {
      posts.push({ path, body });
      const result = await handler(path, body);
      if (result instanceof Error) throw result;
      return result as never;
    },
    patchJson: async () => null as never,
    getBlob: async () => new Blob(),
    postBytes: async () => null as never,
    postForm: async () => null as never,
  };
  return { api, posts };
}

const renderAssistant = (api: DeskApi, staff = EDUCATION_OFFICER) =>
  renderDeskPack(EDUCATION_PACK, staff, <AssistantPage />, api);

const ask = (question = "Hạn gửi hồ sơ?") => {
  fireEvent.change(screen.getByLabelText(s.assistant.label), { target: { value: question } });
  fireEvent.click(screen.getByRole("button", { name: s.assistant.submit }));
};

describe("question answering assistant", () => {
  it("posts the question and shows the answer with links to every source", async () => {
    const fake = makeApi(() => answer);
    renderAssistant(fake.api);
    ask();
    await screen.findByText(answer.answer);
    expect(fake.posts).toEqual([{ path: "/api/assistant/ask", body: { question: "Hạn gửi hồ sơ?" } }]);
    expect(screen.getByText(answer.sources[0].title).closest("a")?.getAttribute("href")).toBe(answer.sources[0].url);
    expect(screen.getByText(answer.sources[1].title).closest("a")?.getAttribute("href")).toBe(answer.sources[1].url);
    expect(screen.getAllByText(s.search.types.notice).length).toBeGreaterThan(0);
    expect(screen.getAllByText(s.search.types.document).length).toBeGreaterThan(0);
  });

  it("shows the insufficient-data answer without inventing a source", async () => {
    const fake = makeApi(() => ({ answer: "chưa đủ dữ liệu", sources: [] }));
    renderAssistant(fake.api);
    ask("Không có trong tài liệu?");
    await screen.findByText("chưa đủ dữ liệu");
    expect(screen.getByText(s.assistant.noSources)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Bảng tin/ })).toBeNull();
  });

  it("shows a clear failure when the assistant is unavailable or refuses the source scope", async () => {
    const down = makeApi(() => Object.assign(new Error("api"), { status: 503, code: "assistant_unavailable" }));
    const first = renderAssistant(down.api);
    ask();
    await screen.findByText(s.assistant.unavailable);
    first.unmount();

    const refused = makeApi(() => Object.assign(new Error("api"), { status: 403, code: "forbidden" }));
    renderAssistant(refused.api);
    ask();
    await screen.findByText(s.assistant.refused);
  });

  it("adds the menu item only when the backend enables the feature", () => {
    const disabled = renderAssistant(makeApi(() => answer).api);
    expect(within(screen.getByRole("navigation", { name: "Chức năng chính" })).queryByText(s.nav.assistant)).toBeNull();
    disabled.unmount();

    renderAssistant(makeApi(() => answer).api, { ...EDUCATION_OFFICER, features: { assistant: true } });
    expect(within(screen.getByRole("navigation", { name: "Chức năng chính" })).getByText(s.nav.assistant)).toBeTruthy();
  });
});
