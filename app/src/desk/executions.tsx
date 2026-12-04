// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, formatDateTime, type Tone } from "@junctura/ui";
import { openableWorkflows, recordTypeOf, usePack } from "../pack/data";
import { useDesk, useLabel } from "./context";
import { isPackKey, waitsForStaff, type CaseListPage, type CaseSummary, type ExecutionItem, type ExecutionList } from "./data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s, statusLabel, type ExecutionStatus } from "./strings";

const STATUS_FILTERS: readonly { value: ExecutionStatus | "all"; label: string }[] = [
  { value: "all", label: s.cases.statusAll },
  { value: "running", label: statusLabel.running },
  { value: "completed", label: statusLabel.completed },
  { value: "cancelled", label: statusLabel.cancelled },
];

const STATUS_TONES: Readonly<Record<ExecutionStatus, Tone>> = {
  running: "brand",
  completed: "ok",
  cancelled: "neutral",
};

const PAGE_LIMIT = 50;

/** Case list: the execution history filtered to the workflows of the installed pack. */
export function ExecutionsPage() {
  const { sameClient } = useDesk();
  return sameClient ? <SameClientCasesPage /> : <GatewayCasesPage />;
}

function StatusFilters({ status, onStatus }: { status: ExecutionStatus | "all"; onStatus: (value: ExecutionStatus | "all") => void }) {
  return (
    <div role="group" aria-label={s.cases.status} className="flex flex-wrap gap-1">
      {STATUS_FILTERS.map(filter => (
        <button
          key={filter.value}
          type="button"
          aria-pressed={status === filter.value}
          onClick={() => onStatus(filter.value)}
          className={status === filter.value ? "rounded-md bg-brand-soft px-3 py-1.5 text-sm font-medium text-brand" : "rounded-md px-3 py-1.5 text-sm font-medium text-ink-2 hover:text-ink"}
        >
          {filter.label}
        </button>
      ))}
    </div>
  );
}

function GatewayCasesPage() {
  const pack = usePack();
  const { api, staff } = useDesk();
  const [status, setStatus] = useState<ExecutionStatus | "all">("all");
  const [mineOnly, setMineOnly] = useState(false);
  const [items, setItems] = useState<readonly ExecutionItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    setError(null);
    setItems(null);
    const query = status === "all" ? "/v1/workflows/executions?limit=100" : `/v1/workflows/executions?limit=100&status=${status}`;
    return api.getJson<ExecutionList>(query)
      .then(list => setItems(list.items.filter(item => isPackKey(pack, item.definition.key))))
      .catch(setError);
  }, [api, status, pack]);

  useEffect(() => { void load(); }, [load]);

  const label = useLabel();
  const shown = (items ?? []).filter(item => !mineOnly || waitsForStaff(item, staff));
  const canOpen = openableWorkflows(pack, staff).length > 0;

  return (
    <DeskPage title={s.cases.title} lead={s.cases.lead} current="/ho-so">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <StatusFilters status={status} onStatus={setStatus} />
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-2">
          <input type="checkbox" checked={mineOnly} onChange={event => setMineOnly(event.target.checked)} className="size-4 accent-[var(--color-brand)]" />
          {s.cases.mineOnly}
        </label>
        {canOpen && (
          <a
            href="#/ho-so/mo"
            className="inline-flex min-h-9 items-center rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-on-brand transition-colors hover:bg-brand-hover"
          >
            {s.cases.openCase}
          </a>
        )}
      </div>

      {error ? (
        <div className="mt-8"><DeskError error={error} onRetry={() => void load()} /></div>
      ) : items === null ? (
        <div className="mt-8"><DeskLoading lines={6} /></div>
      ) : shown.length === 0 ? (
        <div className="mt-6"><DeskEmpty title={s.cases.none} className="max-w-none" /></div>
      ) : (
        <div className="mt-6 overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
          <table className="w-full min-w-[48rem] text-left text-sm">
            <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">{s.cases.code}</th>
                <th scope="col" className="px-4 py-3 font-medium">{s.cases.workflow}</th>
                <th scope="col" className="px-4 py-3 font-medium">{s.cases.status}</th>
                <th scope="col" className="px-4 py-3 font-medium">{s.cases.currentStep}</th>
                <th scope="col" className="px-4 py-3 font-medium">{s.cases.updated}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {shown.map(item => (
                <tr key={item.id} className="hover:bg-surface-2/60">
                  <td className="px-4 py-3">
                    <a href={`#/ho-so/${item.id}`} className="font-medium text-brand hover:underline">{item.title ?? item.id}</a>
                  </td>
                  <td className="px-4 py-3">{item.definition.name}</td>
                  <td className="px-4 py-3"><Badge tone={STATUS_TONES[item.status]}>{statusLabel[item.status]}</Badge></td>
                  <td className="px-4 py-3">
                    {item.currentStep ? (
                      <>
                        {item.currentStep.name}
                        <span className="block text-xs text-muted">
                          <span className="sr-only">{s.cases.currentStep}: </span>
                          {(item.currentStep.groups ?? []).map(id => label(id)).filter(Boolean).join(", ")}
                        </span>
                      </>
                    ) : (
                      <span className="text-muted">{s.cases.noStep}</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-2">{formatDateTime(item.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </DeskPage>
  );
}

/**
 * Same-client case list (Workspace #15): the participant-scoped pages of
 * `/api/cases`. The summaries carry the contract's small subject field but
 * never the submitted form input or internal fields. "Tải thêm" stays
 * available while the core reports a nextCursor, even when a filtered page
 * came back empty: the core scopes participation first and settles status
 * afterwards, so only `nextCursor: null` means there is no more work.
 */
function SameClientCasesPage() {
  const pack = usePack();
  const { api, staff } = useDesk();
  const [status, setStatus] = useState<ExecutionStatus | "all">("all");
  const [mineOnly, setMineOnly] = useState(false);
  const [items, setItems] = useState<readonly CaseSummary[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const requestVersion = useRef(0);

  const query = useCallback((cursor: string | null) => {
    const params = new URLSearchParams({ limit: String(PAGE_LIMIT) });
    if (status !== "all") params.set("status", status);
    if (cursor) params.set("cursor", cursor);
    return `/api/cases?${params}`;
  }, [status]);

  const load = useCallback(() => {
    const version = ++requestVersion.current;
    setError(null);
    setItems(null);
    setNextCursor(null);
    setLoadingMore(false);
    return api.getJson<CaseListPage>(query(null))
      .then(page => {
        if (version !== requestVersion.current) return;
        setItems(page.items);
        setNextCursor(page.nextCursor);
      })
      .catch(error => { if (version === requestVersion.current) setError(error); });
  }, [api, query]);

  useEffect(() => {
    void load();
    return () => { requestVersion.current++; };
  }, [load]);

  const changeStatus = (next: ExecutionStatus | "all") => {
    if (next === status) return;
    requestVersion.current++;
    setItems(null);
    setNextCursor(null);
    setError(null);
    setStatus(next);
  };

  const loadMore = useCallback(() => {
    if (!nextCursor || loadingMore) return;
    const version = ++requestVersion.current;
    setLoadingMore(true);
    api.getJson<CaseListPage>(query(nextCursor))
      .then(page => {
        if (version !== requestVersion.current) return;
        setItems(current => [...(current ?? []), ...page.items]);
        setNextCursor(page.nextCursor);
        setError(null);
      })
      .catch(error => { if (version === requestVersion.current) setError(error); })
      .finally(() => { if (version === requestVersion.current) setLoadingMore(false); });
  }, [api, nextCursor, loadingMore, query]);

  const shown = (items ?? []).filter(item => !mineOnly || item.senderUnit === staff.facility);
  const label = useLabel();
  const canOpen = openableWorkflows(pack, staff).length > 0;

  return (
    <DeskPage title={s.cases.title} lead={s.cases.sameClientLead} current="/ho-so">
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
        <StatusFilters status={status} onStatus={changeStatus} />
        <label className="ml-auto flex cursor-pointer items-center gap-2 text-sm font-medium text-ink-2">
          <input type="checkbox" checked={mineOnly} onChange={event => setMineOnly(event.target.checked)} className="size-4 accent-[var(--color-brand)]" />
          {s.cases.sentByMyUnit}
        </label>
        {canOpen && (
          <a
            href="#/ho-so/mo"
            className="inline-flex min-h-9 items-center rounded-lg bg-brand px-3.5 py-2 text-sm font-medium text-on-brand transition-colors hover:bg-brand-hover"
          >
            {s.cases.openCase}
          </a>
        )}
      </div>

      {error ? (
        <div className="mt-8"><DeskError error={error} onRetry={() => void load()} /></div>
      ) : items === null ? (
        <div className="mt-8"><DeskLoading lines={6} /></div>
      ) : shown.length === 0 && nextCursor === null ? (
        <div className="mt-6"><DeskEmpty title={s.cases.none} className="max-w-none" /></div>
      ) : (
        <>
          <div className="mt-6 overflow-x-auto rounded-xl border border-line bg-surface shadow-card">
            <table className="w-full min-w-[48rem] text-left text-sm">
              <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.subject}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.workflow}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.status}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.sender}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.receiver}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.due}</th>
                  <th scope="col" className="px-4 py-3 font-medium">{s.cases.updated}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {shown.map(item => (
                  <tr key={item.caseId} className="hover:bg-surface-2/60">
                    <td className="px-4 py-3">
                      <a href={`#/ho-so/${item.caseId}`} className="font-medium text-brand hover:underline">
                        {item.subject}
                      </a>
                    </td>
                    <td className="px-4 py-3">{(pack ? recordTypeOf(pack, item.recordType)?.name : undefined) ?? item.recordType}</td>
                    <td className="px-4 py-3">
                      <Badge tone={STATUS_TONES[item.status]}>{statusLabel[item.status]}</Badge>
                      {item.overdue && <span className="ml-2 text-xs font-medium text-danger">{s.cases.overdue}</span>}
                    </td>
                    <td className="px-4 py-3 text-ink-2">{label(item.senderUnit, "unit")}</td>
                    <td className="px-4 py-3 text-ink-2">{label(item.receiverUnit, "unit")}</td>
                    <td className="px-4 py-3 text-ink-2">{item.dueAt ? formatDateTime(item.dueAt) : <span className="text-muted">{s.cases.noStep}</span>}</td>
                    <td className="px-4 py-3 text-ink-2">{formatDateTime(item.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {nextCursor !== null && (
            <div className="mt-4">
              <Button variant="secondary" loading={loadingMore} onClick={loadMore}>
                {loadingMore ? s.cases.loadingMore : s.cases.loadMore}
              </Button>
            </div>
          )}
        </>
      )}
    </DeskPage>
  );
}
