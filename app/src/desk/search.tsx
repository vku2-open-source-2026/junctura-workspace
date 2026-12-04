// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Tabs, TextField } from "@junctura/ui";
import { useDesk, useLabel } from "./context";
import type { SearchItem, SearchPage as SearchResultPage } from "./data";
import { searchTargetPath } from "./data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

const PAGE_SIZE = 20;
type SearchType = "all" | "case" | "notice" | "document";

const typeTone = (type: SearchItem["type"]): "brand" | "neutral" | "ok" =>
  type === "case" ? "brand" : type === "notice" ? "neutral" : "ok";

const pathOf = (query: string, type: SearchType, cursor?: string): string => {
  const params = new URLSearchParams({ q: query, type, limit: String(PAGE_SIZE) });
  if (cursor) params.set("cursor", cursor);
  return `/api/search?${params}`;
};

/** H · Tìm kiếm: cases, notices and unit documents in one permission-scoped list. */
export function SearchPage({ focus = null }: { focus?: string | null }) {
  const { api } = useDesk();
  const label = useLabel();
  const [draft, setDraft] = useState(focus ?? "");
  const [query, setQuery] = useState(focus ?? "");
  const [type, setType] = useState<SearchType>("all");
  const [items, setItems] = useState<readonly SearchItem[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);

  useEffect(() => {
    if (!query.trim()) {
      setItems(null);
      setNextCursor(null);
      setError(null);
      return;
    }
    const id = ++request.current;
    setItems(null);
    setNextCursor(null);
    setError(null);
    setLoadingMore(false);
    api.getJson<SearchResultPage>(pathOf(query.trim(), type))
      .then(page => {
        if (id !== request.current) return;
        if (!Array.isArray(page?.items)) throw new Error("invalid search page");
        setItems(page.items);
        setNextCursor(page.nextCursor ?? null);
      })
      .catch(error => { if (id === request.current) setError(error); });
    return () => { request.current += 1; };
  }, [api, query, type, attempt]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    if (!next) return;
    setQuery(next);
  };

  const loadMore = () => {
    if (!nextCursor || !query.trim()) return;
    const id = ++request.current;
    setLoadingMore(true);
    setError(null);
    api.getJson<SearchResultPage>(pathOf(query.trim(), type, nextCursor))
      .then(page => {
        if (id !== request.current) return;
        if (!Array.isArray(page?.items)) throw new Error("invalid search page");
        setItems(current => [...(current ?? []), ...page.items]);
        setNextCursor(page.nextCursor ?? null);
      })
      .catch(error => { if (id === request.current) setError(error); })
      .finally(() => { if (id === request.current) setLoadingMore(false); });
  };

  return (
    <DeskPage title={s.search.title} lead={s.search.lead} current="/lam-viec/tim-kiem">
      <form className="rounded-xl border border-line bg-surface p-4 shadow-card" onSubmit={submit}>
        <div className="max-w-2xl">
          <TextField
            label={s.search.label}
            hint={s.search.hint}
            value={draft}
            maxLength={256}
            onChange={event => setDraft(event.target.value)}
            inlineAction={
              <Button
                type="submit"
                loading={items === null && error === null && Boolean(query.trim())}
              >
                {items === null && error === null && query.trim() ? s.search.searching : s.search.submit}
              </Button>
            }
          />
        </div>
      </form>

      <Tabs
        items={[
          { id: "all", label: s.search.types.all },
          { id: "case", label: s.search.types.case },
          { id: "notice", label: s.search.types.notice },
          { id: "document", label: s.search.types.document },
        ]}
        value={type}
        onChange={id => setType(id as SearchType)}
        label={s.search.title}
        className="mt-6 mb-4"
      />

      {error ? (
        <DeskError error={error} onRetry={() => setAttempt(value => value + 1)} />
      ) : !query.trim() ? (
        <DeskEmpty title={s.search.start} className="max-w-none" />
      ) : items === null ? (
        <DeskLoading lines={4} />
      ) : items.length === 0 ? (
        <DeskEmpty title={s.search.empty} className="max-w-none" />
      ) : (
        <ul className="divide-y divide-line rounded-xl border border-line bg-surface shadow-card">
          {items.map(item => (
            <li key={`${item.type}:${item.id}`}>
              <a href={`#${searchTargetPath(item.target)}`} className="block px-5 py-4 transition-colors hover:bg-surface-2">
                <span className="flex flex-wrap items-center gap-2">
                  <Badge tone={typeTone(item.type)}>{s.search.types[item.type]}</Badge>
                  <span className="min-w-0 break-all font-semibold text-ink">{item.title}</span>
                </span>
                {item.subtitle && <span className="mt-1 block line-clamp-2 text-sm text-ink-2">{item.type === "document" ? label(item.subtitle, "unit") : item.subtitle}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
      {!error && nextCursor && (
        <p className="mt-4">
          <Button variant="secondary" loading={loadingMore} onClick={loadMore}>
            {loadingMore ? s.search.loadingMore : s.search.loadMore}
          </Button>
        </p>
      )}
    </DeskPage>
  );
}
