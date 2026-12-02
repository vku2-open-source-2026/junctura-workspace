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

  it("hides the card when the hide button is pressed", () => {
    render(<StartHere />);
    fireEvent.click(screen.getByRole("button", { name: s.today.startHide }));
    expect(screen.queryByText(s.today.startTitle)).toBeNull();
  });
});
