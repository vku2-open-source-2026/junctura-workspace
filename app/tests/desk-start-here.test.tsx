// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { StartHere } from "../src/desk/start-here";
import { deskStrings as s } from "../src/desk/strings";

describe("start-here card", () => {
  it("shows the title, lead and four ordered links to the right routes", () => {
    render(<StartHere />);
    expect(screen.getByText(s.today.startTitle)).toBeTruthy();
    expect(screen.getByText(s.today.startLead)).toBeTruthy();
    const hrefs = s.today.startSteps.map((step, index) =>
      screen.getByText(new RegExp(`^${index + 1}\\. ${step.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`)).closest("a")?.getAttribute("href"));
    expect(hrefs).toEqual(["#/lam-viec", "#/ho-so/mo", "#/lam-viec/bang-tin", "#/dieu-hanh"]);
  });

  it("remembers a hidden guide and lets the user show it again", () => {
    const storageKey = "junctura.start-here.hidden:nv-test";
    const view = render(<StartHere storageKey={storageKey} />);
    fireEvent.click(screen.getByRole("button", { name: s.today.startHide }));
    expect(screen.queryByText(s.today.startTitle)).toBeNull();
    expect(localStorage.getItem(storageKey)).toBe("1");
    view.unmount();
    render(<StartHere storageKey={storageKey} />);
    fireEvent.click(screen.getByRole("button", { name: s.today.startShow }));
    expect(screen.getByText(s.today.startTitle)).toBeTruthy();
    expect(localStorage.getItem(storageKey)).toBeNull();
  });

  it("omits open-case and operations pointers when the account lacks those capabilities", () => {
    render(<StartHere canOpen={false} canOperate={false} />);
    const links = screen.getAllByRole("link");
    expect(links.map(link => link.getAttribute("href"))).toEqual(["#/lam-viec", "#/lam-viec/bang-tin"]);
    expect(links[0].textContent).toContain(`1. ${s.today.startSteps[0].title}`);
    expect(links[1].textContent).toContain(`2. ${s.today.startSteps[2].title}`);
  });
});
