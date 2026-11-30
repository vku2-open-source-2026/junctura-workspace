// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useMemo, type ReactNode } from "react";
import { AppShell, type NavGroup, type SearchResult } from "@junctura/ui";
import {
  ArrowLeftRight, BookUser, ClipboardList, Database, FilePlus2, FolderOpen, LayoutDashboard, Megaphone, MessageCircle, Network, Search, ShieldAlert, ShieldCheck, Sun, UserRound,
} from "lucide-react";
import type { SearchPage as SearchApiPage } from "./data";
import { searchTargetPath } from "./data";
import { labelOf, usePack } from "../pack/data";
import { ASSISTANT_ROUTE, DESK_ROUTES } from "./routes";
import { deskStrings as s } from "./strings";
import { useDesk } from "./context";

const ICONS: Record<string, ReactNode> = {
  "/lam-viec": <Sun className="size-4" />,
  "/lam-viec/bang-tin": <Megaphone className="size-4" />,
  "/lam-viec/danh-ba": <BookUser className="size-4" />,
  "/lam-viec/tai-lieu": <FolderOpen className="size-4" />,
  "/lam-viec/tim-kiem": <Search className="size-4" />,
  [ASSISTANT_ROUTE]: <MessageCircle className="size-4" />,
  "/lam-viec/ca-nhan": <UserRound className="size-4" />,
  "/ho-so": <ClipboardList className="size-4" />,
  "/ho-so/mo": <FilePlus2 className="size-4" />,
  "/dieu-hanh": <LayoutDashboard className="size-4" />,
  "/dieu-hanh/doi-soat": <ShieldCheck className="size-4" />,
  "/dieu-hanh/hau-kiem": <ShieldAlert className="size-4" />,
  "/dieu-hanh/trao-doi": <ArrowLeftRight className="size-4" />,
  "/dieu-hanh/du-lieu": <Database className="size-4" />,
  "/dieu-hanh/chia-se": <Network className="size-4" />,
};

/** The menu groups of one session; the assistant page appears only when the backend enables it. */
function navFor(assistant: boolean): NavGroup[] {
  return DESK_ROUTES.map(group => {
    const children = group.path === "/lam-viec" && assistant
      ? [...group.children.slice(0, 5), { path: ASSISTANT_ROUTE, label: s.nav.assistant }, ...group.children.slice(5)]
      : group.children;
    return {
      label: group.label,
      items: children.map(child => ({ id: child.path, label: child.label, icon: ICONS[child.path] })),
    };
  });
}

/** The menu item a page belongs to: its own path, or the closest parent (a case detail sits under the case list). */
function menuItemFor(current: string | undefined, itemIds: readonly string[]): string {
  if (!current) return itemIds[0];
  if (itemIds.includes(current)) return current;
  return [...itemIds].sort((a, b) => b.length - a.length).find(id => current.startsWith(`${id}/`)) ?? itemIds[0];
}

/**
 * Frame of every signed-in page: the shared app shell (side menu in three groups, breadcrumbs,
 * account menu with text size and theme, bottom bar on phones), then the page title and content.
 */
export function DeskPage({ title, lead, current, children }: { title: string; lead?: string; current?: string; children: ReactNode }) {
  const { api, staff, signOut } = useDesk();
  const pack = usePack();
  const nav = useMemo(() => navFor(staff.features?.assistant === true), [staff.features?.assistant]);
  const itemIds = useMemo(() => nav.flatMap(group => group.items.map(entry => entry.id)), [nav]);
  const item = menuItemFor(current && current.split("?")[0], itemIds);
  const extra = current && current !== item ? [title] : undefined;
  const search = useMemo(() => ({
    placeholder: s.search.placeholder,
    hint: s.search.hint,
    onSearch: async (query: string) => {
      const page = await api.getJson<SearchApiPage>(`/api/search?${new URLSearchParams({ q: query, limit: "6" })}`);
      return page.items.map(hit => ({
        id: `${hit.type}:${hit.id}:${searchTargetPath(hit.target)}`,
        title: hit.title,
        subtitle: hit.subtitle,
        badge: <span className="text-xs text-muted">{s.search.types[hit.type]}</span>,
      }));
    },
    onSelect: (result: SearchResult) => {
      const first = result.id.indexOf(":");
      const last = result.id.lastIndexOf(":");
      if (first < 0 || last <= first) return;
      window.location.hash = `#${result.id.slice(last + 1)}`;
    },
  }), [api]);
  return (
    <AppShell
      product={s.product}
      nav={nav}
      current={item}
      onNavigate={id => { window.location.hash = `#${id}`; }}
      user={{ name: staff.displayName, unit: labelOf(pack)(staff.facility) }}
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
