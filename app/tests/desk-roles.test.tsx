// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { RolesPage } from "../src/desk/roles";
import { deskStrings as s } from "../src/desk/strings";
import { staffFromMe } from "../src/session";
import { COORDINATOR, renderDeskPack, EDUCATION_PACK } from "./helpers";
import type { DeskApi } from "../src/desk/context";

const ROLES = {
  permissions: ["notices.publish", "roles.manage"],
  roles: [
    { id: "workspace-admin", name: "Quản trị Workspace", description: "Cấp và thu hồi vai trò.", permissions: ["roles.manage"] },
    { id: "publisher", name: "Người đăng thông báo", description: "Đăng thông báo.", permissions: ["notices.publish"] },
  ],
  grants: [{ id: "g1", username: "lanhdao.bv", unit: "benh-vien-x", role: "publisher", grantedBy: "quantri", grantedAt: "2026-12-03T10:00:00Z" },
    { id: "g2", username: COORDINATOR.username, unit: COORDINATOR.facility, role: "workspace-admin", grantedBy: "quantri", grantedAt: null }],
};

function makeApi(answer: unknown = ROLES, failPost = false) {
  const posts: { path: string; body: unknown }[] = [];
  const api = {
    getJson: async (path: string) => path === "/api/directory?type=units" ? {
      items: [
        { kind: "unit", unit: "benh-vien-x", name: "Bệnh viện Trung tâm" },
        { kind: "unit", unit: COORDINATOR.facility, name: "Sở Y tế" },
      ],
      nextCursor: null,
    } : answer,
    postJson: async (path: string, body?: unknown) => {
      posts.push({ path, body });
      if (failPost) throw Object.assign(new Error("nope"), { status: 503 });
      return {};
    },
    patchJson: async () => ({}),
    getBlob: async () => new Blob(),
    postBytes: async () => ({}),
  } as unknown as DeskApi;
  return { api, posts };
}

const render = (api: DeskApi) => renderDeskPack(EDUCATION_PACK, { ...COORDINATOR, fullName: "Nguyễn Văn An" }, <RolesPage />, api);

describe("roles page", () => {
  it("lists the roles with their permissions in plain words and who holds them", async () => {
    render(makeApi().api);
    await screen.findByText("Người đăng thông báo", { selector: "p" });
    expect(screen.getByText(s.roles.permissions["notices.publish"])).toBeTruthy();
    expect(screen.getByText(s.roles.permissions["roles.manage"])).toBeTruthy();
    expect(screen.getByText("lanhdao.bv")).toBeTruthy();
    expect(await screen.findByText(/Người đăng thông báo · Bệnh viện Trung tâm/)).toBeTruthy();
    expect(screen.getByText("Nguyễn Văn An", { selector: "p" })).toBeTruthy();
    expect(screen.queryByText(/benh-vien-x/)).toBeNull();
    expect(screen.queryByText(/publisher|notices\.publish/)).toBeNull();
  });

  it("gives a role to an account of the caller's own unit", async () => {
    const { api, posts } = makeApi();
    render(api);
    await screen.findByText(s.roles.grantTitle);
    fireEvent.change(screen.getByLabelText(s.roles.usernameLabel), { target: { value: " bacsi.truong " } });
    fireEvent.change(screen.getByLabelText(s.roles.roleLabel), { target: { value: "publisher" } });
    fireEvent.click(screen.getByRole("button", { name: s.roles.submit }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]).toEqual({ path: "/api/role-grants", body: { username: "bacsi.truong", unit: COORDINATOR.facility, role: "publisher" } });
    await screen.findByText(s.roles.granted);
  });

  it("asks for the unit name only when the unit is another one", async () => {
    const { api, posts } = makeApi();
    render(api);
    await screen.findByText(s.roles.grantTitle);
    expect(screen.queryByLabelText(s.roles.unitOtherLabel)).toBeNull();
    fireEvent.change(screen.getByLabelText(s.roles.usernameLabel), { target: { value: "ld.bv" } });
    fireEvent.change(screen.getByLabelText(s.roles.roleLabel), { target: { value: "publisher" } });
    fireEvent.change(screen.getByLabelText(s.roles.unitLabel), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: s.roles.submit }));
    await screen.findByText(s.roles.invalid);
    expect(posts).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(s.roles.unitOtherLabel), { target: { value: "benh-vien-x" } });
    fireEvent.click(screen.getByRole("button", { name: s.roles.submit }));
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].body).toEqual({ username: "ld.bv", unit: "benh-vien-x", role: "publisher" });
  });

  it("revokes a role and shows a failure plainly", async () => {
    const { api, posts } = makeApi(ROLES, true);
    render(api);
    const [revoke] = await screen.findAllByRole("button", { name: s.roles.revoke });
    fireEvent.click(revoke);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0].path).toBe("/api/role-grants/g1/revoke");
    await screen.findByText(s.roles.revokeFailed);
  });
});

describe("staff roles from /api/me", () => {
  const base = { username: "a", displayName: "a", facility: "truong", groups: [], canPublish: false };
  it("reads roles and permissions, and refuses malformed ones", () => {
    expect(staffFromMe({ ...base, roles: [{ id: "publisher", name: "Người đăng thông báo" }], permissions: ["notices.publish"] })?.permissions).toEqual(["notices.publish"]);
    expect(staffFromMe(base)?.permissions).toBeUndefined();
    expect(staffFromMe({ ...base, roles: [{ id: 1 }] })).toBeNull();
    expect(staffFromMe({ ...base, permissions: [1] })).toBeNull();
  });
});
