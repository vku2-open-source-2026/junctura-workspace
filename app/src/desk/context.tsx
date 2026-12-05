// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePack } from "../pack/data";
import type { DirectoryList } from "./directory";
import type { PortalConfig } from "../config";

/**
 * The signed-in desk staff member, as `GET /api/me` resolved it from the
 * verified Directory membership: the unit they work for, the group paths their
 * membership carries, and whether they may publish to the bulletin board.
 * Unit names come from the installed pack and can be overridden by the Directory.
 */
export interface DeskCapabilities {
  operations: boolean;
  audit: boolean;
  accessReview: boolean;
  dataMap: boolean;
}

export interface DeskStaff {
  username: string;
  displayName: string;
  fullName?: string;
  facility: string;
  unitName?: string;
  groups: readonly string[];
  canPublish: boolean;
  roles?: readonly { id: string; name: string }[];
  permissions?: readonly string[];
  /** Optional server-enabled features; absent means every opt-in feature is off. */
  features?: { assistant: boolean };
  /** Caller-verified operations capabilities from `/api/me`; absent hides operations items. */
  capabilities?: DeskCapabilities;
}

/** Thin transport for the space pages; wiring lives in the app shell, not here. */
export interface DeskApi {
  getJson<T>(path: string): Promise<T>;
  postJson<T>(path: string, body?: unknown, opts?: { idempotencyKey?: string }): Promise<T | null>;
  /** PATCH a JSON body (a metadata edit). */
  patchJson<T>(path: string, body: unknown): Promise<T>;
  /** GET a binary resource (e.g. an attachment of a case) as a Blob. */
  getBlob(path: string): Promise<Blob>;
  /** POST raw bytes with explicit headers (e.g. Content-Type and X-File-Name for uploads). */
  postBytes<T>(path: string, file: Blob, headers: Record<string, string>): Promise<T>;
  /** POST a multipart form (the Tier 3 case attachment shape). */
  postForm<T>(path: string, form: FormData, headers: Record<string, string>): Promise<T>;
  /** Consume a server-sent event stream until it ends or `signal` aborts. */
  streamEvents?(path: string, handlers: { signal?: AbortSignal; onOpen?: () => void; onEvent: (event: string, data: unknown) => void }): Promise<void>;
}

/** API failures are thrown as plain objects carrying the HTTP status and Core error code. */
export interface DeskApiError {
  status: number;
  code: string | null;
}

export const isDeskApiError = (value: unknown): value is DeskApiError =>
  typeof value === "object" && value !== null && typeof (value as { status?: unknown }).status === "number";

interface DeskContextValue {
  api: DeskApi;
  staff: DeskStaff;
  unitNames: ReadonlyMap<string, string>;
  getDirectoryUnits: (cursor?: string) => Promise<DirectoryList>;
  signOut: () => void;
  provenance?: PortalConfig["provenance"];
  /**
   * Same-client mode (Workspace #15): the desk's case list, detail and open
   * form run on the portal backend's authorized `/api/cases*` routes under the
   * caller's delegated authority. When false, the legacy public-client demo
   * keeps calling the Layer-1 gateway directly.
   */
  sameClient: boolean;
}

const DeskContext = createContext<DeskContextValue | null>(null);

export interface DeskProviderProps {
  staff: DeskStaff;
  api: DeskApi;
  signOut: () => void;
  sameClient?: boolean;
  provenance?: PortalConfig["provenance"];
  directoryCache?: DeskDirectoryCache;
  children: ReactNode;
}

const emptyUnitNames: ReadonlyMap<string, string> = new Map();

export interface DeskDirectoryCache {
  packNames?: Promise<ReadonlyMap<string, string>>;
  names?: Promise<ReadonlyMap<string, string>>;
  pages?: Map<string, Promise<DirectoryList>>;
}

async function loadUnitNames(getPage: DeskContextValue["getDirectoryUnits"]): Promise<ReadonlyMap<string, string>> {
  const names = new Map<string, string>();
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await getPage(cursor ?? undefined);
    for (const entry of page.items) {
      if (entry.kind === "unit" && entry.unit && entry.name && visibleLabel(entry.unit, entry.name)) {
        names.set(entry.unit, entry.name);
      }
    }
    cursor = page.nextCursor ?? null;
    if (cursor && seen.has(cursor)) break;
    if (cursor) seen.add(cursor);
  } while (cursor);
  return names;
}

/** Provides the signed-in staff member, the API transport and sign-out to the desk pages. */
export const DeskProvider = ({ staff, api, signOut, sameClient = false, provenance, directoryCache, children }: DeskProviderProps) => {
  const localCache = useMemo<DeskDirectoryCache>(() => ({}), [api, staff.username, staff.facility]);
  const cache = directoryCache ?? localCache;
  const getDirectoryUnits = useCallback((cursor = "") => {
    const pages = cache.pages ??= new Map();
    const existing = pages.get(cursor);
    if (existing) return existing;
    const params = new URLSearchParams({ type: "units" });
    if (cursor) params.set("cursor", cursor);
    const page = api.getJson<DirectoryList>(`/api/directory?${params}`).catch(error => {
      pages.delete(cursor);
      throw error;
    });
    pages.set(cursor, page);
    return page;
  }, [api, cache]);
  const [packUnits, setPackUnits] = useState<{ cache: DeskDirectoryCache; names: ReadonlyMap<string, string> }>();
  const [directory, setDirectory] = useState<typeof packUnits>();
  useEffect(() => {
    let active = true;
    cache.packNames ??= api.getJson<{ items: readonly { id: string; name: string }[] }>("/api/unit-names")
      .then(result => new Map(result.items.map(({ id, name }) => [id, name])))
      .catch(() => emptyUnitNames);
    cache.names ??= loadUnitNames(getDirectoryUnits).catch(() => emptyUnitNames);
    void cache.packNames.then(names => { if (active) setPackUnits({ cache, names }); });
    void cache.names.then(names => { if (active) setDirectory({ cache, names }); });
    return () => { active = false; };
  }, [api, cache, getDirectoryUnits]);
  const unitNames = useMemo(() => {
    const base = packUnits?.cache === cache ? packUnits.names : emptyUnitNames;
    return directory?.cache === cache && directory.names.size > 0 ? new Map([...base, ...directory.names]) : base;
  }, [cache, packUnits, directory]);
  const value = useMemo(() => ({ staff, api, signOut, sameClient, provenance, unitNames, getDirectoryUnits }),
    [staff, api, signOut, sameClient, provenance, unitNames, getDirectoryUnits]);
  return <DeskContext.Provider value={value}>{children}</DeskContext.Provider>;
};

/** The desk values; every desk page calls this, so it must sit under a DeskProvider. */
export function useDesk(): DeskContextValue {
  const value = useContext(DeskContext);
  if (!value) throw new Error("useDesk chỉ dùng được bên trong DeskProvider");
  return value;
}

export type DeskLabel = (id: string, kind?: "unit" | "group") => string;

/** Looks up a role, unit type or unit name. A known unit can share an id with its type. */
export function useResolvedLabel(): DeskLabel {
  const pack = usePack();
  const { unitNames, staff } = useDesk();
  return useMemo<DeskLabel>(() => (id, kind) => {
    const unitName = unitNames.get(id) ?? (id === staff.facility ? staff.unitName : undefined);
    if (kind === "unit") return unitName ?? id;
    const groupId = /^\/[^/]+\/([^/]+)$/.exec(id)?.[1] ?? id;
    const groupName = pack?.groups.find(group => group.id === groupId)?.name;
    if (kind === "group") return groupName ?? unitName ?? readableIdentifier(id);
    return groupName
      ?? pack?.unitTypes.find(unitType => unitType.id === id)?.name
      ?? unitName
      ?? id;
  }, [pack, staff.facility, staff.unitName, unitNames]);
}

export function readableIdentifier(id: string): string {
  const words = id.replace(/[-_/]+/g, " ").trim();
  return words ? words.charAt(0).toLocaleUpperCase("vi") + words.slice(1) : id;
}

/** Suppresses an unresolved identifier at the point where a label is displayed. */
export function visibleLabel(id: string, name = id): string {
  return name === id && /^(?:\/[^/]+\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? "" : name;
}

export function useLabel(): DeskLabel {
  const label = useResolvedLabel();
  return useCallback((id, kind) => kind === "group" ? label(id, kind) : visibleLabel(id, label(id, kind)), [label]);
}
