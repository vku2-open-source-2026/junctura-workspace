// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, ProvenanceLink, SelectField, Tabs, TextField, formatDateTime, formatNumber } from "@junctura/ui";
import { isDeskApiError, useDesk, useLabel } from "./context";
import type { CaseListPage, UnitDocument, UnitDocumentPage } from "./data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

const ALLOWED_FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_NAME = 120;
const LABEL = /^[a-z][a-z0-9_-]{0,63}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const MAX_LABELS = 10;
const PAGE_SIZE = 50;

/** Parse the comma-separated labels of the form into the object-tag vocabulary. */
function labelsOf(input: string): string[] | null {
  const labels = input.split(",").map(value => value.trim().toLowerCase()).filter(Boolean);
  if (labels.length > MAX_LABELS || new Set(labels).size !== labels.length || !labels.every(label => LABEL.test(label))) return null;
  return labels;
}

/** One document list item with the owner controls and the shared note. */
function DocumentItem({ document, onChanged, detail = false }: { document: UnitDocument; onChanged: (next: UnitDocument) => void; detail?: boolean }) {
  const { api, staff, provenance } = useDesk();
  const label = useLabel();
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(document.labels.join(", "));
  const [share, setShare] = useState("");
  const owner = !document.shared && document.ownerUnit === staff.facility;
  const ownerUnit = label(document.ownerUnit, "unit");
  const sharedUnit = document.sharedWith ? label(document.sharedWith, "unit") : "";

  const download = async () => {
    setMessage(null);
    try {
      const blob = await api.getBlob(`/api/tai-lieu/${document.id}/tep`);
      const url = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = document.name;
      window.document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setMessage(s.documents.downloadFailed);
    }
  };

  const saveLabels = async () => {
    const labels = labelsOf(draft);
    if (labels === null) {
      setMessage(s.documents.invalidLabels);
      return;
    }
    setMessage(null);
    setBusy(true);
    try {
      const updated = await api.patchJson<UnitDocument>(`/api/documents/${document.id}`, { labels });
      setDraft(updated.labels.join(", "));
      setEditing(false);
      onChanged(updated);
    } catch {
      setMessage(s.documents.editFailed);
    } finally {
      setBusy(false);
    }
  };

  const saveShare = async () => {
    const value = share.trim();
    if (value !== "" && !UNIT.test(value)) {
      setMessage(s.documents.editFailed);
      return;
    }
    setMessage(null);
    setBusy(true);
    try {
      const updated = await api.patchJson<UnitDocument>(`/api/documents/${document.id}`, { sharedUnit: value === "" ? null : value });
      setShare("");
      onChanged(updated);
    } catch {
      setMessage(s.documents.editFailed);
    } finally {
      setBusy(false);
    }
  };

  return (
    <li id={`document-${document.id}`} className="px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="min-w-0 break-all text-base font-semibold">{document.name}</h2>
        {detail && <ProvenanceLink {...provenance} collection="ws_unit_documents" recordId={document.id} />}
        <span className="text-xs text-muted">{formatNumber(document.size)} {s.documents.bytes}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <Badge tone="ok">{s.documents.scanned}</Badge>
        {document.labels.map(item => <Badge key={item} tone="neutral">{item}</Badge>)}
      </div>
      <p className="mt-2 text-xs text-muted">
        {[document.uploadedBy.displayName,
          document.shared && ownerUnit ? `${s.documents.fromUnit} ${ownerUnit}` : ownerUnit,
          formatDateTime(document.uploadedAt),
          owner && document.sharedWith && [s.documents.sharedWith, sharedUnit].filter(Boolean).join(" ")].filter(Boolean).join(" · ")}
      </p>
      {document.record && (
        <p className="mt-1 text-xs">
          <a href={`#/ho-so/${document.record.caseId}`} className="font-medium text-brand hover:underline">{s.documents.caseLink}</a>
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="secondary" onClick={() => void download()}>{s.documents.download}</Button>
        {owner && (
          <Button variant="ghost" onClick={() => { setEditing(!editing); setDraft(document.labels.join(", ")); }}>
            {s.documents.editLabels}
          </Button>
        )}
      </div>
      {owner && editing && (
        <div className="mt-3 max-w-xl space-y-2 border-t border-line pt-3">
          <TextField
            label={s.documents.labelsLabel}
            hint={s.documents.labelsHint}
            value={draft}
            maxLength={300}
            onChange={event => setDraft(event.target.value)}
          />
          <Button loading={busy} onClick={() => void saveLabels()}>{s.documents.saveLabels}</Button>
        </div>
      )}
      {owner && (
        <div className="mt-3 max-w-xl space-y-2 border-t border-line pt-3">
          <TextField
            label={s.documents.shareLabel}
            hint={s.documents.shareHint}
            placeholder={sharedUnit || undefined}
            value={share}
            onChange={event => setShare(event.target.value)}
          />
          <Button variant="secondary" loading={busy} disabled={!share.trim() && !document.sharedWith} onClick={() => void saveShare()}>
            {!share.trim() && document.sharedWith ? s.documents.revokeShare : s.documents.saveShare}
          </Button>
        </div>
      )}
      {message && <p role="alert" className="mt-2 text-sm text-danger">{message}</p>}
    </li>
  );
}

/** The upload form: a scan-gated document with optional labels and one linked case. */
function DocumentForm({ onUploaded }: { onUploaded: () => void }) {
  const { api, sameClient } = useDesk();
  const [file, setFile] = useState<File | null>(null);
  const [labels, setLabels] = useState("");
  const [caseId, setCaseId] = useState("");
  const [cases, setCases] = useState<readonly { caseId: string; subject: string }[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const attempt = useRef<{ input: string; key: string } | null>(null);

  useEffect(() => {
    if (!sameClient) return;
    let live = true;
    api.getJson<CaseListPage>("/api/cases?limit=100")
      .then(page => { if (live) setCases(page.items.map(item => ({ caseId: item.caseId, subject: item.subject }))); })
      .catch(() => { if (live) setCases([]); });
    return () => { live = false; };
  }, [api, sameClient]);

  const problemOf = (candidate: File): string | null => {
    if (!ALLOWED_FILE_TYPES.has(candidate.type)) return s.documents.wrongType;
    if (candidate.size === 0) return s.documents.noFile;
    if (candidate.size > MAX_FILE_BYTES) return s.documents.tooLarge;
    if ([...candidate.name].length > MAX_FILE_NAME) return s.documents.nameTooLong;
    return null;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setUploaded(false);
    if (!file) {
      setMessage(s.documents.noFile);
      return;
    }
    const problem = problemOf(file);
    if (problem) {
      setMessage(problem);
      return;
    }
    const parsed = labelsOf(labels);
    if (parsed === null) {
      setMessage(s.documents.invalidLabels);
      return;
    }
    setMessage(null);
    setBusy(true);
    const form = new FormData();
    form.append("file", file);
    form.append("name", file.name);
    if (parsed.length > 0) form.append("labels", JSON.stringify(parsed));
    if (caseId) form.append("caseId", caseId);
    const signature = `${file.name}:${file.size}:${file.lastModified}:${parsed.join(",")}:${caseId}`;
    if (attempt.current?.input !== signature) attempt.current = { input: signature, key: crypto.randomUUID() };
    try {
      await api.postForm<UnitDocument>("/api/documents", form, { "Idempotency-Key": attempt.current.key });
      attempt.current = null;
      setFile(null);
      setLabels("");
      setCaseId("");
      if (input.current) input.current.value = "";
      setUploaded(true);
      onUploaded();
    } catch (error) {
      if (isDeskApiError(error) && error.status === 422 && error.code === "malware_detected") {
        setMessage(s.documents.malware);
      } else if (isDeskApiError(error) && error.status === 413) {
        setMessage(s.documents.tooLarge);
      } else if (isDeskApiError(error) && error.status === 415) {
        setMessage(s.documents.wrongType);
      } else {
        if (isDeskApiError(error) && ["staging_conflict", "idempotency_key_reused"].includes(error.code ?? "")) attempt.current = null;
        setMessage(s.documents.failed);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={s.documents.formTitle} className="mb-6">
      <form className="space-y-4" onSubmit={event => void submit(event)}>
        <label className="block">
          <span className="text-sm font-medium text-ink">{s.documents.choose}</span>
          <input
            ref={input}
            type="file"
            accept="application/pdf,image/png,image/jpeg"
            onChange={event => { setFile(event.target.files?.[0] ?? null); setMessage(null); setUploaded(false); }}
            className="mt-1.5 block w-full cursor-pointer rounded-lg border border-control bg-surface px-3 py-2 text-sm text-ink shadow-[0_1px_2px_0_rgb(23_47_61_/_0.04)] transition-colors hover:border-ink-2 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand hover:file:bg-brand-line/60"
          />
        </label>
        <div className={sameClient ? "grid gap-4 md:grid-cols-2" : "max-w-xl"}>
          <TextField
            label={s.documents.labelsLabel}
            hint={s.documents.labelsHint}
            value={labels}
            maxLength={300}
            onChange={event => { setLabels(event.target.value); setMessage(null); }}
          />
          {sameClient && (
            <SelectField
              label={s.documents.recordLabel}
              hint={s.documents.recordHint}
              placeholder={s.documents.noRecord}
              value={caseId}
              options={cases.map(item => ({ value: item.caseId, label: `${item.subject} · ${item.caseId.slice(0, 8)}` }))}
              onChange={event => setCaseId(event.target.value)}
            />
          )}
        </div>
        {message && <p role="alert" className="text-sm font-medium text-danger">{message}</p>}
        {uploaded && <p role="status" className="text-sm font-medium text-ok">{s.documents.uploaded}</p>}
        <div className="border-t border-line pt-4">
          <Button type="submit" loading={busy}>{busy ? s.documents.submitting : s.documents.submit}</Button>
        </div>
      </form>
    </Card>
  );
}

/**
 * H · Tài liệu đơn vị: the document library of the caller's verified unit,
 * with the owner's scan-gated uploads, label edits and read shares, and the
 * documents another unit has explicitly shared read-only.
 */
export function DocumentsPage({ focusId = null }: { focusId?: string | null }) {
  const { api } = useDesk();
  const [loadedDetail, setFocused] = useState<UnitDocument | null>(null);
  const focused = loadedDetail?.id === focusId ? loadedDetail : null;
  const [tab, setTab] = useState<"owned" | "shared">("owned");
  const [filter, setFilter] = useState("");
  const [applied, setApplied] = useState("");
  const [filterError, setFilterError] = useState<string | null>(null);
  const [documents, setDocuments] = useState<readonly UnitDocument[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);

  const load = useCallback((cursor?: string) => {
    const id = ++request.current;
    setError(null);
    setLoadingMore(Boolean(cursor));
    if (!cursor) setNextCursor(null);
    const params = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (tab === "shared") params.set("shared", "true");
    if (applied) params.set("label", applied);
    if (cursor) params.set("cursor", cursor);
    return api.getJson<UnitDocumentPage>(`/api/documents?${params}`)
      .then(page => {
        if (id !== request.current) return;
        if (!Array.isArray(page?.items)) throw new Error("invalid document page");
        setDocuments(current => cursor && current ? [...current, ...page.items] : page.items);
        setNextCursor(page.nextCursor ?? null);
      })
      .catch(error => { if (id === request.current) setError(error); })
      .finally(() => { if (id === request.current) setLoadingMore(false); });
  }, [api, applied, tab]);

  useEffect(() => {
    setDocuments(null);
    void load();
    return () => { request.current += 1; };
  }, [load]);

  useEffect(() => {
    if (!focusId) { setFocused(null); return; }
    let live = true;
    api.getJson<UnitDocument>(`/api/documents/${focusId}`)
      .then(document => { if (live) setFocused(document); })
      .catch(() => { if (live) setFocused(null); });
    return () => { live = false; };
  }, [api, focusId]);

  const applyFilter = (event: FormEvent) => {
    event.preventDefault();
    const value = filter.trim().toLowerCase();
    if (value && !LABEL.test(value)) {
      setFilterError(s.documents.filterInvalid);
      return;
    }
    setFilterError(null);
    setApplied(value);
  };

  const clearFilter = () => { setFilter(""); setApplied(""); setFilterError(null); };
  const update = (next: UnitDocument) =>
    setDocuments(current => current?.map(item => item.id === next.id ? next : item) ?? null);

  return (
    <DeskPage title={s.documents.title} lead={s.documents.lead} current="/lam-viec/tai-lieu">
      <Tabs
        items={[
          { id: "owned", label: s.documents.tabOwned },
          { id: "shared", label: s.documents.tabShared },
        ]}
        value={tab}
        onChange={id => setTab(id === "shared" ? "shared" : "owned")}
        label={s.documents.title}
        className="mb-4"
      />

      {tab === "owned" && <DocumentForm onUploaded={() => void load()} />}

      <form className="mb-6 rounded-xl border border-line bg-surface p-4 shadow-card" onSubmit={applyFilter}>
        <div className="max-w-2xl">
          <TextField
            label={s.documents.labelFilter}
            hint={s.documents.labelHint}
            error={filterError ?? undefined}
            value={filter}
            maxLength={64}
            onChange={event => { setFilter(event.target.value); setFilterError(null); }}
            inlineAction={
              <>
                <Button type="submit" variant="secondary">{s.documents.filter}</Button>
                {applied && <Button type="button" variant="ghost" onClick={clearFilter}>{s.documents.clearFilter}</Button>}
              </>
            }
          />
        </div>
      </form>

      {error ? (
        <DeskError error={error} onRetry={() => void load()} />
      ) : documents === null ? (
        <DeskLoading lines={4} />
      ) : documents.length === 0 && !focused ? (
        <DeskEmpty title={tab === "shared" ? s.documents.emptyShared : s.documents.empty} className="max-w-none" />
      ) : (
        <>
          {focused && (
            <ul className="mb-4 divide-y divide-line rounded-xl border border-brand bg-surface shadow-card">
              <DocumentItem key={focused.id} document={focused} onChanged={setFocused} detail />
            </ul>
          )}
          <ul className="divide-y divide-line rounded-xl border border-line bg-surface shadow-card">
            {documents.filter(document => document.id !== focused?.id)
              .map(document => <DocumentItem key={document.id} document={document} onChanged={update} />)}
          </ul>
        </>
      )}
      {!error && nextCursor && (
        <p className="mt-4">
          <Button variant="secondary" loading={loadingMore} onClick={() => void load(nextCursor)}>{s.documents.loadMore}</Button>
        </p>
      )}
    </DeskPage>
  );
}
