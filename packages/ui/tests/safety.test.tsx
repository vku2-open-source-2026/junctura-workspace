// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DisplayPrefsProvider, ErrorBoundary, LandingPage, SignInPage } from "../src";

let broken = true;
function Bomb() {
  if (broken) throw new Error("boom");
  return <p>Đã phục hồi</p>;
}

describe("skip link", () => {
  it("is the first focusable element of the sign-in page and targets the main region", async () => {
    render(<SignInPage product="Workspace" onSignIn={() => {}} />, { wrapper: DisplayPrefsProvider });
    await userEvent.tab();
    const link = screen.getByRole("link", { name: "Bỏ qua điều hướng" });
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute("href")).toBe("#main");
    expect(screen.getByRole("main").id).toBe("main");
  });
  it("is the first focusable element of the landing page", async () => {
    render(<LandingPage product="Workspace" headline="Hồ sơ" lead="Mô tả" onSignIn={() => {}} />, { wrapper: DisplayPrefsProvider });
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("link", { name: "Bỏ qua điều hướng" }));
    expect(screen.getByRole("main").id).toBe("main");
  });
});

describe("ErrorBoundary", () => {
  it("shows a plain message instead of a blank page, reports the error, and retries", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const onError = vi.fn();
    broken = true;
    render(<ErrorBoundary onError={onError}><Bomb /></ErrorBoundary>);
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.queryByText(/boom/)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
    broken = false;
    await userEvent.click(screen.getByRole("button", { name: "Thử lại" }));
    expect(screen.getByText("Đã phục hồi")).toBeTruthy();
    spy.mockRestore();
  });
});
