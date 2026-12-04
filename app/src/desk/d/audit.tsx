// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, formatDateTime, formatNumber, TextField } from "@junctura/ui";
import { downloadBlob } from "../../download";
import { useLabel, useDesk, isDeskApiError } from "../context";
import { DeskPage } from "../layout";
import { DeskError, DeskLoading } from "../states";
import { dataStrings as d, outcomeLabel } from "./strings";
import {
  auditBreakLabel,
  auditEntryResource,
  auditEntrySubject,
  auditEntryTitle,
  auditEntryUnit,
  auditExportPath,
  auditListPath,
  EMPTY_AUDIT_FILTERS,
  isAuditEventPage,
  isAuditVerification,
  type AuditEntry,
  type AuditFilters,
  type AuditVerification,
} from "./reporting";

interface DraftFilters {
  unit: string;
  action: string;
  subjectId: string;
  from: string;
  to: string;
}

type DraftKey = keyof DraftFilters;

const EMPTY_DRAFT: DraftFilters = Object.freeze({ unit: "", action: "", subjectId: "", from: "", to: "" });

const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const ACTION = /^[a-z][a-z0-9_.-]{1,63}$/;

const toIso = (value: string): string | null => {
  if (!value.trim()) return "";
  const time = Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
};

/** Converts the form's local date-time fields to the UTC instants DX-OS filters have. */
function appliedFilters(draft: DraftFilters): AuditFilters | null {
  const unit = draft.unit.trim();
  const action = draft.action.trim();
  const from = toIso(draft.from);
  const to = toIso(draft.to);
  if ((unit && !UNIT.test(unit)) || (action && !ACTION.test(action)) || from === null || to === null) return null;
  if (from && to && Date.parse(from) > Date.parse(to)) return null;
  return { unit, action, subjectId: draft.subjectId.trim(), from, to };
}

const FILTER_FIELDS: readonly { key: DraftKey; type?: string; hint: string }[] = [
  { key: "unit", hint: d.audit.unitHint },
  { key: "action", hint: d.audit.actionHint },
  { key: "subjectId", hint: d.audit.subjectHint },
  { key: "from", type: "datetime-local", hint: "" },
  { key: "to", type: "datetime-local", hint: "" },
];

const filterLabel = (key: DraftKey): string => {
  if (key === "unit") return d.audit.unit;
  if (key === "action") return d.audit.action;
  if (key === "subjectId") return d.audit.subject;
  if (key === "from") return d.audit.from;
  return d.audit.to;
};

/** One row of the inspection result, with the fields the audit projection actually carries. */
const EventRow = ({ entry }: { entry: AuditEntry }) => {
  const label = useLabel();
  const reason = entry.reason ?? entry.reasonCode ?? entry.purpose ?? "—";
  return (
    <tr className="align-top hover:bg-surface-2/60">
      <td className="px-3 py-3 text-sm text-ink-2">{formatDateTime(entry.occurredAt)}</td>
      <td className="px-3 py-3 font-medium">{auditEntryTitle(entry)}</td>
      <td className="px-3 py-3 text-sm text-ink-2">{label(auditEntryUnit(entry), "unit")}</td>
      <td className="px-3 py-3 text-sm text-ink-2">{auditEntrySubject(entry)}</td>
      <td className="px-3 py-3 font-mono text-xs text-ink-2">{auditEntryResource(entry)}</td>
      <td className="px-3 py-3">
        {entry.outcome ? <Badge tone={entry.outcome === "success" ? "ok" : entry.outcome === "denied" ? "danger" : "warn"}>{outcomeLabel(entry.outcome)}</Badge> : "—"}
      </td>
      <td className="px-3 py-3 text-sm text-ink-2">{reason}</td>
    </tr>
  );
};

/** The verdict card: the chain head travels with the verification answer. */
const VerifyResult = ({ verification }: { verification: AuditVerification }) => (
  <div className="mt-4 space-y-3 text-sm">
    <Badge tone={verification.verified ? "ok" : "danger"}>
      {verification.verified ? d.audit.verified : d.audit.broken}
    </Badge>
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[12rem_1fr]">
      <dt className="text-muted">{d.audit.verifyEntries}</dt>
      <dd className="font-semibold tabular-nums">{formatNumber(verification.entries)}</dd>
      <dt className="text-muted">{d.audit.verifyHead}</dt>
      <dd className="break-all font-mono text-xs">{verification.headHash ?? d.audit.verifyNoHead}</dd>
      <dt className="text-muted">{d.audit.verifyTime}</dt>
      <dd>{formatDateTime(verification.verifiedAt)}</dd>
      {!verification.verified && verification.firstBreak && (
        <>
          <dt className="text-muted">{d.audit.verifyBreak}</dt>
          <dd>
            {formatNumber(verification.firstBreak.chainSeq)} — {auditBreakLabel(verification.firstBreak.reason)}
            {verification.firstBreak.eventId && <code className="ml-2 font-mono text-xs">{verification.firstBreak.eventId}</code>}
          </dd>
        </>
      )}
    </dl>
  </div>
);

/**
 * D · Đối soát audit: an authorized reader searches the tenant audit chain by
 * unit, action, data subject and time, verifies the chain and downloads the
 * authorized NDJSON snapshot whose first line is the chain head. Every call
 * goes through the portal backend with the reader's own bearer, so DX-OS is
 * the only authority; a reader without management audit.read sees a refusal
 * instead of an empty or partial view.
 */
export function AuditInspectionPage() {
  const { api } = useDesk();
  const [draft, setDraft] = useState<DraftFilters>({ ...EMPTY_DRAFT });
  const [filters, setFilters] = useState<AuditFilters>({ ...EMPTY_AUDIT_FILTERS });
  const [invalid, setInvalid] = useState(false);
  const [items, setItems] = useState<readonly AuditEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState<unknown>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<unknown>(null);
  const request = useRef(0);

  const load = useCallback(async (cursor: string | null) => {
    const id = ++request.current;
    setLoading(true);
    setError(null);
    if (!cursor) setItems(null);
    try {
      const page = await api.getJson<unknown>(auditListPath(filters, cursor));
      if (!isAuditEventPage(page)) throw new Error("audit_page_invalid");
      if (id !== request.current) return;
      setItems(current => cursor ? [...(current ?? []), ...page.items] : page.items);
      setNextCursor(page.nextCursor);
    } catch (failure) {
      if (id === request.current) setError(failure);
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [api, filters]);

  useEffect(() => { void load(null); }, [load]);

  const apply = (event: FormEvent) => {
    event.preventDefault();
    const next = appliedFilters(draft);
    if (!next) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    if (next.unit === filters.unit && next.action === filters.action && next.subjectId === filters.subjectId
      && next.from === filters.from && next.to === filters.to) {
      void load(null);
      return;
    }
    setFilters(next);
  };

  const reset = () => {
    setDraft({ ...EMPTY_DRAFT });
    setInvalid(false);
    setFilters({ ...EMPTY_AUDIT_FILTERS });
  };

  const verify = async () => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const value = await api.postJson<unknown>("/api/audit/verify", {});
      if (!isAuditVerification(value)) throw new Error("audit_verification_invalid");
      setVerification(value);
    } catch (failure) {
      setVerification(null);
      setVerifyError(failure);
    } finally {
      setVerifying(false);
    }
  };

  const exportFile = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const blob = await api.getBlob(auditExportPath(filters));
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      downloadBlob(`audit-${stamp}.ndjson`, new Blob([blob], { type: "application/x-ndjson" }));
    } catch (failure) {
      setExportError(failure);
    } finally {
      setExporting(false);
    }
  };

  const forbidden = isDeskApiError(error) && error.status === 403;

  const page = (
    <DeskPage title={d.audit.title} lead={d.audit.lead} current="/dieu-hanh/doi-soat">
      <p className="text-xs text-muted">{d.audit.sourceNote}</p>

      {forbidden ? (
        <Card title={d.audit.forbiddenTitle} className="mt-6">
          <p className="text-sm text-ink-2">{d.audit.forbidden}</p>
        </Card>
      ) : (
        <>
          <Card title={d.audit.search} className="mt-6">
            <form onSubmit={apply} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FILTER_FIELDS.map(field => (
                <TextField
                  key={field.key}
                  label={filterLabel(field.key)}
                  hint={field.hint || undefined}
                  type={field.type}
                  value={draft[field.key]}
                  onChange={event => setDraft(current => ({ ...current, [field.key]: event.target.value }))}
                />
              ))}
              <div className="flex items-end gap-2 sm:col-span-2 lg:col-span-3">
                <Button type="submit" loading={loading}>{loading ? d.audit.searching : d.audit.search}</Button>
                <Button type="button" variant="secondary" onClick={reset}>{d.audit.reset}</Button>
              </div>
            </form>
            {invalid && <p role="alert" className="mt-3 text-sm font-medium text-danger">{d.audit.filterInvalid}</p>}
          </Card>

          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card title={d.audit.verifyTitle}>
              <p className="text-sm text-ink-2">{d.audit.verifyHint}</p>
              <div className="mt-3">
                <Button variant="secondary" loading={verifying} onClick={() => void verify()}>
                  {verifying ? d.audit.verifying : d.audit.verify}
                </Button>
              </div>
              {verifyError != null && (
                <p role="alert" className="mt-3 text-sm font-medium text-danger">
                  {isDeskApiError(verifyError) && verifyError.status === 403
                    ? d.audit.verifyForbidden
                    : d.audit.verifyFailed}
                </p>
              )}
              {verification && <VerifyResult verification={verification} />}
            </Card>

            <Card title={d.audit.export}>
              <p className="text-sm text-ink-2">{d.audit.exportHint}</p>
              <div className="mt-3">
                <Button variant="secondary" loading={exporting} onClick={() => void exportFile()}>
                  {exporting ? d.audit.exporting : d.audit.export}
                </Button>
              </div>
              {exportError != null && (
                <p role="alert" className="mt-3 text-sm font-medium text-danger">
                  {isDeskApiError(exportError) && exportError.status === 403 ? d.audit.exportForbidden : d.audit.exportFailed}
                </p>
              )}
            </Card>
          </div>

          <Card title={d.audit.resultsTitle} count={items?.length} className="mt-4">
            {error != null && !forbidden ? (
              <DeskError error={error} onRetry={() => void load(null)} />
            ) : items === null ? (
              <DeskLoading lines={5} />
            ) : items.length === 0 ? (
              <p className="text-sm text-ink-2">{d.audit.resultsNone}</p>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[64rem] text-left text-sm">
                    <thead className="border-b border-line bg-surface-2 text-xs uppercase tracking-wide text-muted">
                      <tr>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnTime}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnAction}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnUnit}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnSubject}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnObject}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnOutcome}</th>
                        <th scope="col" className="px-3 py-3 font-medium">{d.audit.columnReason}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {items.map(entry => <EventRow key={entry.eventId} entry={entry} />)}
                    </tbody>
                  </table>
                </div>
                {nextCursor && (
                  <div className="mt-4">
                    <Button variant="secondary" loading={loading} onClick={() => void load(nextCursor)}>
                      {loading ? d.audit.loadingMore : d.audit.loadMore}
                    </Button>
                  </div>
                )}
              </>
            )}
          </Card>
        </>
      )}
    </DeskPage>
  );
  return page;
}
