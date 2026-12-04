// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useMemo, type ReactNode } from "react";
import { AppShell, type NavGroup, type SearchResult } from "@junctura/ui";
import {
  ArrowLeftRight, BookUser, ClipboardList, Database, FilePlus2, FolderOpen, KeyRound, LayoutDashboard, Megaphone, MessageCircle, Network, ShieldAlert, ShieldCheck, Sun,
} from "lucide-react";
import type { SearchPage as SearchApiPage } from "./data";
import { searchTargetPath } from "./data";
import { openableWorkflows, unitGroupIds, usePack, type PackProjection } from "../pack/data";
import { ASSISTANT_ROUTE, DESK_ROUTES } from "./routes";
import { deskStrings as s } from "./strings";
import { useDesk, useLabel, visibleLabel, type DeskStaff } from "./context";

const ICONS: Record<string, ReactNode> = {
  "/lam-viec": <Sun className="size-4" />,
  "/lam-viec/bang-tin": <Megaphone className="size-4" />,
  "/lam-viec/danh-ba": <BookUser className="size-4" />,
  "/lam-viec/tai-lieu": <FolderOpen className="size-4" />,
  [ASSISTANT_ROUTE]: <MessageCircle className="size-4" />,
  "/ho-so": <ClipboardList className="size-4" />,
  "/ho-so/mo": <FilePlus2 className="size-4" />,
  "/quan-tri/vai-tro": <KeyRound className="size-4" />,
  "/dieu-hanh": <LayoutDashboard className="size-4" />,
  "/dieu-hanh/doi-soat": <ShieldCheck className="size-4" />,
  "/dieu-hanh/hau-kiem": <ShieldAlert className="size-4" />,
  "/dieu-hanh/trao-doi": <ArrowLeftRight className="size-4" />,
  "/dieu-hanh/du-lieu": <Database className="size-4" />,
  "/dieu-hanh/chia-se": <Network className="size-4" />,
};

/** Whether an operations menu item is authorized for the signed-in caller. */
function canSeeOperateRoute(path: string, capabilities: DeskStaff["capabilities"]): boolean {
  if (!capabilities) return false;
  switch (path) {
    case "/dieu-hanh": return capabilities.operations;
    case "/dieu-hanh/doi-soat": return capabilities.audit;
    case "/dieu-hanh/hau-kiem": return capabilities.accessReview;
    case "/dieu-hanh/trao-doi": return capabilities.audit;
    case "/dieu-hanh/du-lieu": return capabilities.dataMap;
    case "/dieu-hanh/chia-se":
      return capabilities.operations || capabilities.audit || capabilities.accessReview || capabilities.dataMap;
    default: return false;
  }
}

/**
 * The menu groups of one session: opt-in assistant appears only when enabled,
 * open-case appears only when the caller's verified groups can open a pack
 * workflow, and each operations page appears only when DX-OS authorizes it.
 */
export function navFor(staff: DeskStaff, pack: PackProjection | null): NavGroup[] {
  const assistant = staff.features?.assistant === true;
  const canOpen = openableWorkflows(pack, staff).length > 0;
  const permissions = staff.permissions ?? [];
  return DESK_ROUTES.flatMap(group => {
    let children = group.children;
    if (group.path === "/lam-viec") {
      if (!canOpen) children = children.filter(child => child.path !== "/ho-so/mo");
      if (assistant) children = [...children, { path: ASSISTANT_ROUTE, label: s.nav.assistant }];
    } else if (group.path === "/lam-viec/bang-tin" && permissions.length === 0) {
      children = children.filter(child => child.path !== "/lam-viec/danh-ba");
    } else if (group.path === "/dieu-hanh") {
      children = children.filter(child => child.path === "/quan-tri/vai-tro"
        ? permissions.includes("roles.manage")
        : canSeeOperateRoute(child.path, staff.capabilities));
    }
    if (children.length === 0) return [];
    return [{
      label: group.label,
      items: children.map(child => ({ id: child.path, label: child.label, icon: ICONS[child.path] })),
    }];
  });
}

/** The menu item a page belongs to: its own path, or the closest parent (a case detail sits under the case list). */
function menuItemFor(current: string | undefined, itemIds: readonly string[]): string {
  if (!current) return itemIds[0] ?? "";
  if (itemIds.includes(current)) return current;
  return [...itemIds].sort((a, b) => b.length - a.length).find(id => current.startsWith(`${id}/`)) ?? "";
}

/**
 * Frame of every signed-in page: the shared app shell (side menu scoped to the
 * caller's authority, breadcrumbs, account menu with text size and theme,
 * bottom bar on phones), then the page title and content.
 */
export function DeskPage({ title, lead, current, children }: { title: string; lead?: string; current?: string; children: ReactNode }) {
  const { api, staff, signOut } = useDesk();
  const pack = usePack();
  const label = useLabel();
  const roleNames = unitGroupIds(staff)
    .map(id => visibleLabel(id, pack?.groups.find(group => group.id === id)?.name))
    .filter(Boolean);
  if (staff.canPublish) roleNames.push(s.notices.publishRole);
  const nav = useMemo(() => navFor(staff, pack), [staff, pack]);
  const itemIds = useMemo(() => nav.flatMap(group => group.items.map(entry => entry.id)), [nav]);
  const item = menuItemFor(current && current.split("?")[0], itemIds);
  const extra = current && current !== item && visibleLabel(title) ? [title] : undefined;
  const search = useMemo(() => ({
    placeholder: s.search.placeholder,
    hint: s.search.hint,
    onSearch: async (query: string) => {
      const page = await api.getJson<SearchApiPage>(`/api/search?${new URLSearchParams({ q: query, limit: "6" })}`);
      return page.items.map(hit => ({
        id: `${hit.type}:${hit.id}:${searchTargetPath(hit.target)}`,
        title: hit.title,
        subtitle: hit.type === "document" && hit.subtitle ? label(hit.subtitle, "unit") : hit.subtitle,
        badge: <span className="text-xs text-muted">{s.search.types[hit.type]}</span>,
      }));
    },
    onSelect: (result: SearchResult) => {
      const first = result.id.indexOf(":");
      const last = result.id.lastIndexOf(":");
      if (first < 0 || last <= first) return;
      window.location.hash = `#${result.id.slice(last + 1)}`;
    },
  }), [api, label]);
  return (
    <AppShell
      product={s.product}
      nav={nav}
      current={item}
      onNavigate={id => { window.location.hash = `#${id}`; }}
      user={{ name: staff.fullName ?? staff.displayName, role: roleNames.join(", "), unit: label(staff.facility, "unit") }}
      onSignOut={signOut}
      breadcrumbs={extra}
      search={search}
    >
      <div className="py-4 sm:py-6">
        <h1 className="max-w-3xl text-2xl font-bold tracking-tight sm:text-3xl">{title}</h1>
        {lead && <p className="mt-2 max-w-3xl text-ink-2">{lead}</p>}
        <div className="mt-6">{children}</div>
      </div>
    </AppShell>
  );
}
