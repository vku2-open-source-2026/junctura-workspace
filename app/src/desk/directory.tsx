// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, PermissionState, SelectField, TextField } from "@junctura/ui";
import { isDeskApiError, useDesk, useLabel, visibleLabel, type DeskLabel } from "./context";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

/** One entry of the shared directory, as `GET /api/directory` returns it. */
export interface DirectoryEntry {
  kind: "unit-type" | "unit" | "group" | "member";
  name?: string;
  unitType?: string;
  unit?: string;
  group?: string;
  subject?: string;
  groups?: readonly string[];
}

export interface DirectoryList {
  items: readonly DirectoryEntry[];
  nextCursor?: string | null;
}

type DirectoryType = "unit-types" | "units" | "groups" | "members";

interface DirectoryFilters {
  type: DirectoryType;
  q: string;
  unit: string;
}

const TYPE_OPTIONS = [
  { value: "units", label: s.directory.typeUnits },
  { value: "unit-types", label: s.directory.typeUnitTypes },
  { value: "groups", label: s.directory.typeGroups },
  { value: "members", label: s.directory.typeMembers },
];

const needsUnit = (type: DirectoryType): boolean => type === "groups" || type === "members";

const pathOf = (filters: DirectoryFilters, cursor?: string): string => {
  const params = new URLSearchParams({ type: filters.type });
  if (needsUnit(filters.type)) params.set("unit", filters.unit);
  if (filters.q) params.set("q", filters.q);
  if (cursor) params.set("cursor", cursor);
  return `/api/directory?${params.toString()}`;
};

const kindLabel = (entry: DirectoryEntry): string =>
  entry.kind === "unit-type" ? s.directory.kindUnitType
    : entry.kind === "unit" ? s.directory.kindUnit
      : entry.kind === "group" ? s.directory.kindGroup
        : s.directory.kindMember;

function entryName(entry: DirectoryEntry, label: DeskLabel) {
  if (entry.kind === "member") return entry.subject;
  const id = entry.kind === "group" ? entry.group : entry.kind === "unit-type" ? entry.unitType : entry.unit;
  if (!id) return entry.name;
  const name = visibleLabel(id, entry.name);
  return entry.kind === "unit" ? name || label(id, "unit") : label(id) || name;
}

/** H · Danh bạ: search the Layer 1 directory by name, scoped by the caller's own token. */
export function DirectoryPage() {
  const { api, staff, getDirectoryUnits } = useDesk();
  const label = useLabel();
  const [draft, setDraft] = useState<DirectoryFilters>({ type: "units", q: "", unit: "" });
  const [filters, setFilters] = useState<DirectoryFilters>({ type: "units", q: "", unit: staff.facility });
  const [entries, setEntries] = useState<readonly DirectoryEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);
  const getEntries = useCallback((cursor?: string) => filters.type === "units" && !filters.q
    ? getDirectoryUnits(cursor)
    : api.getJson<DirectoryList>(pathOf(filters, cursor)), [api, filters, getDirectoryUnits]);

  useEffect(() => {
    const id = ++request.current;
    setError(null);
    setEntries(null);
    setNextCursor(null);
    setLoadingMore(false);
    getEntries()
      .then(list => {
        if (id !== request.current) return;
        setEntries(list.items);
        setNextCursor(list.nextCursor ?? null);
      })
      .catch(error => {
        if (id === request.current) setError(error);
      });
    return () => { request.current += 1; };
  }, [getEntries]);

  const loadMore = () => {
    if (!nextCursor) return;
    const id = ++request.current;
    setLoadingMore(true);
    setError(null);
    getEntries(nextCursor)
      .then(list => {
        if (id !== request.current) return;
        setEntries(current => [...(current ?? []), ...list.items]);
        setNextCursor(list.nextCursor ?? null);
      })
      .catch(error => {
        if (id === request.current) setError(error);
      })
      .finally(() => {
        if (id === request.current) setLoadingMore(false);
      });
  };

  const search = (input: DirectoryFilters) => {
    request.current += 1;
    setNextCursor(null);
    setFilters({ ...input, q: input.q.trim(), unit: input.unit.trim() || staff.facility });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    search(draft);
  };

  return (
    <DeskPage title={s.directory.title} lead={s.directory.lead} current="/lam-viec/danh-ba">
      <Card title={s.directory.search}>
        <form className="grid items-start gap-4 sm:grid-cols-2" onSubmit={submit}>
          <SelectField
            label={s.directory.typeLabel}
            options={TYPE_OPTIONS}
            value={draft.type}
            onChange={event => {
              const type = event.target.value as DirectoryType;
              const next = { ...draft, type };
              setDraft(next);
              search(next);
            }}
          />
          <TextField
            label={draft.type === "members" ? s.directory.memberSearchLabel : s.directory.searchLabel}
            hint={s.directory.searchHint}
            value={draft.q}
            maxLength={120}
            onChange={event => setDraft(current => ({ ...current, q: event.target.value }))}
          />
          {needsUnit(draft.type) && (
            <TextField
              label={s.directory.unitLabel}
              hint={s.directory.unitHint}
              placeholder={label(staff.facility, "unit") || s.roles.unitOwn}
              value={draft.unit}
              maxLength={64}
              onChange={event => setDraft(current => ({ ...current, unit: event.target.value }))}
            />
          )}
          <div className="border-t border-line pt-3 sm:col-span-2">
            <Button type="submit">{s.directory.search}</Button>
          </div>
        </form>
      </Card>

      {error ? (
        <div className="mt-6">
          {isDeskApiError(error) && error.status === 403
            ? <PermissionState title={s.directory.forbiddenTitle} className="max-w-none">{s.directory.forbidden}</PermissionState>
            : <DeskError error={error} onRetry={() => search(filters)} />}
        </div>
      ) : entries === null ? (
        <div className="mt-6"><DeskLoading lines={5} /></div>
      ) : entries.length === 0 ? (
        !nextCursor && <div className="mt-6"><DeskEmpty title={s.directory.empty} className="max-w-none" /></div>
      ) : (
        <>
          <ul className="mt-6 divide-y divide-line rounded-xl border border-line bg-surface shadow-card">
            {entries.map((entry, index) => (
              <li key={`${entry.kind}-${entry.unit ?? ""}-${entry.group ?? entry.unitType ?? entry.subject ?? index}`} className="px-5 py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className="font-medium">{entryName(entry, label)}</span>
                  <Badge tone="neutral">{kindLabel(entry)}</Badge>
                </div>
                {entry.kind === "unit" && entry.unitType && (
                  <p className="mt-1 text-sm text-ink-2">{label(entry.unitType)}</p>
                )}
                {entry.kind === "member" && (
                  <p className="mt-1 text-sm text-ink-2">
                    {[entry.unit && label(entry.unit, "unit"),
                      entry.groups?.map(group => label(group)).filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
                  </p>
                )}
                {entry.kind === "group" && entry.unit && (
                  <p className="mt-1 text-sm text-ink-2">{label(entry.unit, "unit")}</p>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!error && nextCursor && (
        <p className="mt-4">
          <Button variant="secondary" loading={loadingMore} onClick={loadMore}>{s.directory.loadMore}</Button>
        </p>
      )}
    </DeskPage>
  );
}
