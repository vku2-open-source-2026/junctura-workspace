// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, ConfirmDialog, Dialog, IdChip, ProvenanceLink, TextAreaField, Timeline, formatDateTime, formatNumber, type TimelineItem, type Tone } from "@junctura/ui";
import { actorIdsOf, usePack, workflowsOfRecordType } from "../pack/data";
import { isDeskApiError, useDesk, useLabel } from "./context";
import {
  waitsForStaff,
  type CaseDetail as SameClientCaseDetail,
  type CaseHistoryEntry,
  type CaseHistoryPage,
  type CaseAttachment,
  type CaseAttachmentPage,
  type CaseNote,
  type CaseNoteEntry,
  type CaseNotePage,
  type ExecutionDetail,
  type ExecutionItem,
  type ExecutionList,
  type FileList,
  type FileMeta,
  type NoteList,
} from "./data";
import { DeskPage } from "./layout";
import { DeskError, DeskLoading } from "./states";
import { deskStrings as s, statusLabel, type ExecutionStatus } from "./strings";
import { CaseCurrentTasks } from "./today";

const STATUS_TONES: Readonly<Record<ExecutionStatus, Tone>> = {
  running: "brand",
  completed: "ok",
  cancelled: "neutral",
};

/**
 * Case detail: the workflow steps with progress, the complete action, the
 * opener's input with the pack's field labels, the notes and the attachments.
 * In same-client mode (Workspace #15) the authorized case record, its history,
 * notes and attachments come from the `/api/cases*` routes under the caller's
 * delegated authority; current tasks use the same inbox actions as Today.
 */

/** One readable line of the opener's input: pack label when known, raw key otherwise. */
const InputLine = ({ label, value }: { label: string; value: string }) => (
  <div>
    <dt className="text-xs uppercase tracking-wide text-muted">{label}</dt>
    <dd className="mt-0.5 whitespace-pre-line text-sm">{value}</dd>
  </div>
);

export function CaseDetailPage({ id }: { id: string }) {
  const { sameClient } = useDesk();
  return sameClient ? <SameClientDetail key={id} id={id} /> : <GatewayCaseDetail id={id} />;
}

function GatewayCaseDetail({ id }: { id: string }) {
  const label = useLabel();
  const pack = usePack();
  const { api, staff } = useDesk();
  const [detail, setDetail] = useState<ExecutionDetail | null>(null);
  const [item, setItem] = useState<ExecutionItem | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [confirming, setConfirming] = useState(false);
  const [completing, setCompleting] = useState(false);

  const load = useCallback(() => {
    setError(null);
    return Promise.all([
      api.getJson<ExecutionDetail>(`/v1/workflows/executions/${id}`),
      api.getJson<ExecutionList>("/v1/workflows/executions?limit=100"),
    ])
      .then(([detailResult, listResult]) => {
        setDetail(detailResult);
        setItem(listResult.items.find(candidate => candidate.id === id) ?? null);
      })
      .catch(setError);
  }, [api, id]);

  useEffect(() => { void load(); }, [load]);

  const complete = async () => {
    setCompleting(true);
    try {
      await api.postJson(`/v1/workflows/executions/${id}/complete`, {});
      await load();
    } catch (completeError) {
      setError(completeError);
      setItem(null);
      setDetail(null);
    } finally {
      setCompleting(false);
      setConfirming(false);
    }
  };

  if (error) {
    return (
      <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
        <DeskError error={error} onRetry={() => void load()} />
      </DeskPage>
    );
  }
  if (!detail) {
    return (
      <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
        <DeskLoading />
      </DeskPage>
    );
  }

  const workflow = pack && item ? pack.workflows.find(candidate => candidate.id === item.definition.key) : undefined;
  const currentName = item?.currentStep?.name ?? null;
  // The manifest steps are the presentation order; the engine names the current step as the BPMN task name.
  const steps = workflow?.steps ?? [];
  const currentIndex = currentName === null || !workflow ? -1 : steps.findIndex(step => step.name === currentName);
  const canComplete = item != null && waitsForStaff(item, staff);
  // Readonly view for accounts none of whose actor ids any step of this workflow ever names.
  const actors = actorIdsOf(staff);
  const involved = workflow != null && steps.some(step => actors.includes(step.role));
  const openedBy = typeof detail.input?.openedBy === "string" ? detail.input.openedBy : null;
  const reference = typeof detail.input?.reference === "string" ? detail.input.reference : null;
  const openFields = workflow ? workflow.open.form.fields : [];
  const extraInput = openFields
    .filter(field => field.type !== "file" && detail.input != null && typeof detail.input[field.id] === "string" && field.id !== "reference" && field.id !== "openedBy")
    .map(field => ({ id: field.id, label: field.label, value: String(detail.input?.[field.id]) }));
  const unlabelledInput = detail.input == null ? [] : Object.entries(detail.input)
    .filter(([key, value]) => typeof value === "string" && key !== "reference" && key !== "openedBy" && !openFields.some(field => field.id === key))
    .map(([key, value]) => ({ id: key, label: key, value: String(value) }));

  return (
    <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
      <p><a href="#/ho-so" className="text-sm font-medium text-brand hover:underline">← {s.detail.backToList}</a></p>

      <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{item?.title ?? reference ?? detail.id}</h2>
          <Badge tone={STATUS_TONES[detail.status]}>{statusLabel[detail.status]}</Badge>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.reference}</dt>
            <dd className="mt-0.5 font-mono text-sm">{reference ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.openedBy}</dt>
            <dd className="mt-0.5 text-sm">{openedBy ? label(openedBy, "unit") : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.workflow}</dt>
            <dd className="mt-0.5 text-sm">{item?.definition.name ?? detail.definitionId}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.updated}</dt>
            <dd className="mt-0.5 text-sm">{item?.updatedAt ? new Date(item.updatedAt).toLocaleString("vi-VN", { hour12: false }) : "—"}</dd>
          </div>
        </dl>
        {item?.currentStep && (
          <p className="mt-4 text-sm text-ink-2">
            <span className="font-medium">{s.detail.currentStep}: </span>
            {item.currentStep.name}
            {item.currentStep.assignee ? ` (${item.currentStep.assignee})` : ""}
          </p>
        )}
        {workflow && !involved && <p className="mt-4 text-sm text-muted">{s.detail.readonly}</p>}
        {canComplete && (
          <div className="mt-5">
            <Button onClick={() => setConfirming(true)} loading={completing}>
              {s.detail.completeStep} {currentName}
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <h3 className="text-base font-semibold">{s.detail.form.title}</h3>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          {extraInput.concat(unlabelledInput).map(line => (
            <InputLine key={line.id} label={line.label} value={line.value} />
          ))}
          {extraInput.length === 0 && unlabelledInput.length === 0 && (
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.form.none}</dt>
              <dd className="mt-0.5 text-sm">{s.detail.form.none}</dd>
            </div>
          )}
        </dl>
      </div>

      {workflow && (
        <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
          <h3 className="text-base font-semibold">{s.detail.steps}</h3>
          <ol className="mt-4 space-y-3">
            {steps.map((step, index) => {
              const done = detail.status === "completed" || (currentIndex >= 0 && index < currentIndex);
              const current = detail.status === "running" && index === currentIndex;
              return (
                <li key={step.id} className="flex items-start gap-3">
                  <span
                    aria-hidden
                    className={
                      done
                        ? "grid size-7 shrink-0 place-items-center rounded-full bg-ok-soft text-sm font-semibold text-ok"
                        : current
                          ? "grid size-7 shrink-0 place-items-center rounded-full bg-brand text-sm font-semibold text-on-brand"
                          : "grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-sm font-semibold text-muted"
                    }
                  >
                    {index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">
                      {step.name}
                      {done && <span className="ml-2 text-xs font-normal text-ok">{s.detail.stepDone}</span>}
                      {current && <span className="ml-2 text-xs font-normal text-brand">{s.detail.stepCurrent}</span>}
                      {!done && !current && <span className="ml-2 text-xs font-normal text-muted">{s.detail.stepFuture}</span>}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      <span className="sr-only">{s.detail.responsible}: </span>
                      {label(step.role)}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <CaseNotes id={id} />
        <CaseFiles id={id} />
      </div>

      <ConfirmDialog
        open={confirming}
        title={s.detail.confirmTitle}
        description={s.detail.confirmDescription}
        confirmLabel={s.detail.confirmLabel}
        loading={completing}
        onConfirm={() => void complete()}
        onCancel={() => setConfirming(false)}
      />
    </DeskPage>
  );
}

/**
 * Same-client case detail: the authorized record, one merged timeline of
 * completed steps, readable notes and attachments, plus the note composer and
 * the retry-safe attachment form. Every read and write runs on the authorized
 * `/api/cases*` routes; the legacy app-authority flows never run here.
 */
function SameClientDetail({ id }: { id: string }) {
  const label = useLabel();
  const pack = usePack();
  const { api, provenance } = useDesk();
  const [selectedRecord, setSelectedRecord] = useState<
    | { collection: "ws_case_notes"; item: CaseNoteEntry }
    | { collection: "ws_case_files"; item: CaseAttachment }
    | null
  >(null);
  const [detail, setDetail] = useState<SameClientCaseDetail | null>(null);
  const [history, setHistory] = useState<readonly CaseHistoryEntry[] | null>(null);
  const [historyCursor, setHistoryCursor] = useState<string | null>(null);
  const [notes, setNotes] = useState<readonly CaseNoteEntry[] | null>(null);
  const [files, setFiles] = useState<readonly CaseAttachment[] | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [noteError, setNoteError] = useState<string | null>(null);
  const [sendingNote, setSendingNote] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileMessage, setFileMessage] = useState<string | null>(null);
  const fileUploaded = fileMessage === s.detail.files.uploaded;
  const [uploading, setUploading] = useState(false);
  const noteAttempt = useRef<{ body: string; key: string } | null>(null);
  const fileAttempt = useRef<{ file: File; key: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const historyVersion = useRef(0);

  const load = useCallback((keepVisible = false) => {
    const version = ++historyVersion.current;
    setError(null);
    setHistoryCursor(null);
    setLoadingMore(false);
    if (!keepVisible) {
      setDetail(null);
      setHistory(null);
      setNotes(null);
      setFiles(null);
    }
    return Promise.all([
      api.getJson<SameClientCaseDetail>(`/api/cases/${id}`),
      api.getJson<CaseHistoryPage>(`/api/cases/${id}/history`),
      keepVisible ? null : api.getJson<CaseNotePage>(`/api/cases/${id}/notes?limit=100`),
      keepVisible ? null : api.getJson<CaseAttachmentPage>(`/api/cases/${id}/files?limit=100`),
    ])
      .then(([detailResult, historyPage, notePage, filePage]) => {
        if (version !== historyVersion.current) return;
        setDetail(detailResult);
        setHistory(historyPage.items);
        setHistoryCursor(historyPage.nextCursor);
        if (notePage) setNotes(notePage.items);
        if (filePage) setFiles(filePage.items);
      })
      .catch(loadError => { if (version === historyVersion.current) setError(loadError); });
  }, [api, id]);

  useEffect(() => { void load(); }, [load]);

  const loadMoreHistory = useCallback(() => {
    if (!historyCursor || loadingMore) return;
    const version = historyVersion.current;
    setLoadingMore(true);
    api.getJson<CaseHistoryPage>(`/api/cases/${id}/history?${new URLSearchParams({ cursor: historyCursor })}`)
      .then(page => {
        if (version !== historyVersion.current) return;
        setHistory(current => [...(current ?? []), ...page.items]);
        setHistoryCursor(page.nextCursor);
        setError(null);
      })
      .catch(loadError => { if (version === historyVersion.current) setError(loadError); })
      .finally(() => { if (version === historyVersion.current) setLoadingMore(false); });
  }, [api, id, historyCursor, loadingMore]);

  const sendNote = async () => {
    const value = text.trim();
    if (!value) return;
    setNoteError(null);
    setSendingNote(true);
    // The same draft keeps its key across a failed send, so a retry cannot
    // create the note twice; an edited draft gets a fresh key.
    if (noteAttempt.current?.body !== value) noteAttempt.current = { body: value, key: crypto.randomUUID() };
    try {
      const created = await api.postJson<CaseNoteEntry>(`/api/cases/${id}/notes`, { text: value }, {
        idempotencyKey: noteAttempt.current.key,
      });
      if (created) setNotes(current => [created, ...(current ?? [])]);
      else await load();
      setText("");
      noteAttempt.current = null;
    } catch {
      setNoteError(s.detail.notes.failed);
    } finally {
      setSendingNote(false);
    }
  };

  const pickFile = (candidate: File | null) => {
    setFile(candidate);
    setFileMessage(null);
    fileAttempt.current = null;
  };

  const uploadFile = async () => {
    if (!file) {
      setFileMessage(s.detail.files.noFile);
      return;
    }
    const problem = ALLOWED_FILE_TYPES.has(file.type)
      ? file.size === 0 ? s.detail.files.noFile : file.size > MAX_FILE_BYTES ? s.detail.files.tooLarge
        : [...file.name].length > MAX_FILE_NAME ? s.detail.files.nameTooLong : null
      : s.detail.files.wrongType;
    if (problem) {
      setFileMessage(problem);
      return;
    }
    setFileMessage(null);
    setUploading(true);
    if (fileAttempt.current?.file !== file) fileAttempt.current = { file, key: crypto.randomUUID() };
    const attempt = fileAttempt.current;
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("name", file.name);
      const created = await api.postForm<CaseAttachment>(`/api/cases/${id}/files`, form, {
        "Idempotency-Key": attempt.key,
      });
      setFiles(current => [created, ...(current ?? [])]);
      setFile(null);
      fileAttempt.current = null;
      if (inputRef.current) inputRef.current.value = "";
      setFileMessage(s.detail.files.uploaded);
    } catch (uploadError) {
      if (isDeskApiError(uploadError) && uploadError.code === "malware_detected") {
        setFileMessage(s.detail.files.malware);
      } else if (isDeskApiError(uploadError) && uploadError.status === 413) {
        setFileMessage(s.detail.files.tooLarge);
      } else if (isDeskApiError(uploadError) && uploadError.status === 415) {
        setFileMessage(s.detail.files.wrongType);
      } else {
        if (isDeskApiError(uploadError) && ["staging_conflict", "idempotency_key_reused"].includes(uploadError.code ?? "")) {
          fileAttempt.current = null;
        }
        setFileMessage(s.detail.files.failed);
      }
    } finally {
      setUploading(false);
    }
  };

  const download = async (meta: CaseAttachment) => {
    setFileMessage(null);
    try {
      const blob = await api.getBlob(`/api/tep/${meta.id}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = meta.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setFileMessage(s.detail.files.downloadFailed);
    }
  };

  if (error) {
    return (
      <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
        <DeskError error={error} onRetry={() => void load()} />
      </DeskPage>
    );
  }
  if (!detail || !history || !notes || !files) {
    return (
      <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
        <DeskLoading />
      </DeskPage>
    );
  }

  const workflow = pack ? workflowsOfRecordType(pack, detail.recordType)[0] : undefined;
  const openFields = workflow ? workflow.open.form.fields : [];
  const formLines = Object.entries(detail.input)
    .map(([key, value]) => ({ id: key, label: openFields.find(field => field.id === key)?.label ?? key, value }));

  const timeline: TimelineItem[] = [
    ...history.map(entry => {
      const step = workflow?.steps.find(step => step.id === entry.stepKey);
      const decision = step?.decisions.find(decision => decision.id === entry.decision);
      const fieldLabel = (id: string) => step?.form?.fields.find(field => field.id === id)?.label ?? id;
      return {
        id: `history-${entry.taskId}`,
        time: entry.completedAt,
        title: step?.name ?? entry.stepKey,
        description: (
          <>
            <span>{label(entry.unit, "unit")}</span>
            {entry.decision && <span className="ml-2">{decision?.label ?? entry.decision}</span>}
            {entry.reason && <span className="mt-1 block whitespace-pre-line">{entry.reason}</span>}
            {Object.entries(entry.form ?? {}).map(([id, value]) => (
              <span key={id} className="mt-2 block break-words">
                <span className="block text-xs font-medium text-muted">{fieldLabel(id)}</span>
                <span className="whitespace-pre-line">{value}</span>
              </span>
            ))}
            {entry.files && entry.files.length > 0 && (
              <span className="mt-3 block">
                <span className="block font-medium">Tệp đính kèm của bước</span>
                <span role="list" className="mt-1 grid gap-1">
                  {entry.files.map(file => (
                    <span key={file.fieldId} role="listitem" className="flex flex-wrap items-center gap-2">
                      <span>{fieldLabel(file.fieldId)}</span>
                      <IdChip value={file.objectId} />
                    </span>
                  ))}
                </span>
              </span>
            )}
          </>
        ),
        tone: "brand" as const,
      };
    }),
    ...notes.map(note => ({
      id: `note-${note.id}`,
      time: note.createdAt,
      title: s.detail.notes.entryTitle,
      description: (
        <>
          <span className="block whitespace-pre-line">{note.text}</span>
          <span className="mt-1 block text-xs text-muted">
            {[note.author.displayName, label(note.author.unit, "unit"), formatDateTime(note.createdAt)].filter(Boolean).join(" · ")}
          </span>
          {provenance && (
            <button type="button" aria-haspopup="dialog" className="mt-1 text-xs font-medium text-brand hover:underline"
              onClick={() => setSelectedRecord({ collection: "ws_case_notes", item: note })}>
              {s.detail.recordDetails}
            </button>
          )}
        </>
      ),
      tone: "neutral" as const,
    })),
    ...files.map(meta => ({
      id: `file-${meta.id}`,
      time: meta.uploadedAt,
      title: meta.name,
      description: (
        <>
          <span className="block text-xs text-muted">
            {[meta.uploadedBy.displayName, label(meta.uploadedBy.unit, "unit"),
              `${formatNumber(meta.size)} ${s.detail.files.bytes}`].filter(Boolean).join(" · ")}
          </span>
          <button
            type="button"
            className="mt-1 text-xs font-medium text-brand hover:underline"
            onClick={() => void download(meta)}
          >
            {s.detail.files.download}
          </button>
          {provenance && (
            <button type="button" aria-haspopup="dialog" className="ml-3 text-xs font-medium text-brand hover:underline"
              onClick={() => setSelectedRecord({ collection: "ws_case_files", item: meta })}>
              {s.detail.recordDetails}
            </button>
          )}
        </>
      ),
      tone: "ok" as const,
    })),
  ].sort((a, b) => {
    const difference = Date.parse(b.time) - Date.parse(a.time);
    return difference === 0 ? a.id.localeCompare(b.id) : difference;
  });

  return (
    <DeskPage title={s.detail.title} current={`/ho-so/${id}`}>
      {provenance && (
        <Dialog open={selectedRecord !== null}
          title={selectedRecord?.collection === "ws_case_files" ? selectedRecord.item.name : s.detail.notes.entryTitle}
          onClose={() => setSelectedRecord(null)}
          footer={<Button variant="secondary" onClick={() => setSelectedRecord(null)}>{s.detail.closeRecordDetails}</Button>}>
          {selectedRecord && (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <IdChip value={selectedRecord.item.id} />
                <ProvenanceLink {...provenance} collection={selectedRecord.collection} recordId={selectedRecord.item.id} />
              </div>
              {selectedRecord.collection === "ws_case_notes" && <p className="mt-3 whitespace-pre-line">{selectedRecord.item.text}</p>}
              {selectedRecord.collection === "ws_case_files" && (
                <p className="mt-3">{formatNumber(selectedRecord.item.size)} {s.detail.files.bytes} · {selectedRecord.item.mediaType}</p>
              )}
            </>
          )}
        </Dialog>
      )}
      <p><a href="#/ho-so" className="text-sm font-medium text-brand hover:underline">← {s.detail.backToList}</a></p>

      <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold">{detail.subject}</h2>
          <div className="flex items-center gap-2">
            {detail.overdue && <span className="text-xs font-medium text-danger">{s.cases.overdue}</span>}
            <Badge tone={STATUS_TONES[detail.status]}>{statusLabel[detail.status]}</Badge>
          </div>
        </div>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.cases.code}</dt>
            <dd className="mt-0.5 font-mono text-xs">{detail.caseId}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.workflow}</dt>
            <dd className="mt-0.5 text-sm">{recordTypeName(pack, detail.recordType)}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.openedBy}</dt>
            <dd className="mt-0.5 text-sm">
              {[detail.openedBy.displayName, label(detail.openedBy.unit, "unit")].filter(Boolean).join(" · ")}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.cases.sender}</dt>
            <dd className="mt-0.5 text-sm">{label(detail.senderUnit, "unit")}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.cases.receiver}</dt>
            <dd className="mt-0.5 text-sm">{label(detail.receiverUnit, "unit")}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.cases.due}</dt>
            <dd className="mt-0.5 text-sm">
              {detail.dueAt ? new Date(detail.dueAt).toLocaleString("vi-VN", { hour12: false }) : "—"}
              {detail.urgency ? <span className="ml-2 text-xs text-muted">{detail.urgency}</span> : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.updated}</dt>
            <dd className="mt-0.5 text-sm">{formatDateTime(detail.updatedAt)}</dd>
          </div>
        </dl>
      </div>

      {detail.status === "running" && <CaseCurrentTasks caseId={detail.caseId} onCompleted={() => void load(true)} />}

      <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <h3 className="text-base font-semibold">{s.detail.form.title}</h3>
        <dl className="mt-4 grid gap-3 sm:grid-cols-2">
          {formLines.map(line => (
            <InputLine key={line.id} label={line.label} value={line.value} />
          ))}
          {formLines.length === 0 && (
            <div>
              <dt className="text-xs uppercase tracking-wide text-muted">{s.detail.form.none}</dt>
              <dd className="mt-0.5 text-sm">{s.detail.form.none}</dd>
            </div>
          )}
        </dl>
      </div>

      <div className="mt-6 rounded-lg border border-line bg-surface p-5 shadow-card">
        <h3 className="text-base font-semibold">{s.detail.timeline.title}</h3>
        <p className="mt-0.5 text-xs text-muted">{s.detail.timeline.lead}</p>
        {timeline.length === 0 ? (
          <p className="mt-4 text-sm text-ink-2">{s.detail.timeline.empty}</p>
        ) : (
          <div className="mt-4">
            <Timeline label={s.detail.timeline.label} items={timeline} />
          </div>
        )}
        {historyCursor !== null && (
          <div className="mt-4">
            <Button variant="secondary" loading={loadingMore} onClick={loadMoreHistory}>
              {loadingMore ? s.cases.loadingMore : s.detail.historyLoadMore}
            </Button>
          </div>
        )}
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="rounded-lg border border-line bg-surface shadow-card">
          <header className="border-b border-line px-5 py-3">
            <h3 className="text-base font-semibold">{s.detail.notes.title}</h3>
            <p className="mt-0.5 text-xs text-muted">{s.detail.notes.lead}</p>
          </header>
          <form
            className="space-y-3 px-5 py-4"
            onSubmit={event => { event.preventDefault(); void sendNote(); }}
          >
            <TextAreaField
              label={s.detail.notes.input}
              hint={s.detail.notes.inputHint}
              error={noteError ?? undefined}
              value={text}
              maxLength={1000}
              rows={3}
              onChange={event => { setText(event.target.value); setNoteError(null); }}
            />
            <Button type="submit" loading={sendingNote} disabled={text.trim().length === 0}>
              {sendingNote ? s.detail.notes.submitting : s.detail.notes.submit}
            </Button>
          </form>
        </div>

        <div className="rounded-lg border border-line bg-surface shadow-card">
          <header className="border-b border-line px-5 py-3">
            <h3 className="text-base font-semibold">{s.detail.files.title}</h3>
            <p className="mt-0.5 text-xs text-muted">{s.detail.files.lead}</p>
          </header>
          <form
            className="space-y-3 px-5 py-4"
            onSubmit={event => { event.preventDefault(); void uploadFile(); }}
          >
            <label className="block">
              <span className="text-sm font-medium">{s.detail.files.choose}</span>
              <input
                ref={inputRef}
                type="file"
                accept="application/pdf,image/png,image/jpeg"
                aria-describedby={fileMessage ? "case-file-message" : undefined}
                onChange={event => pickFile(event.target.files?.[0] ?? null)}
                className="mt-1 block w-full rounded-lg border border-control bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:py-1 file:text-sm file:font-medium file:text-brand"
              />
            </label>
            {fileMessage && (
              <p id="case-file-message" role={fileUploaded ? "status" : "alert"} className={fileUploaded ? "text-sm text-ok" : "text-sm text-danger"}>
                {fileMessage}
              </p>
            )}
            <Button type="submit" loading={uploading}>{uploading ? s.detail.files.submitting : s.detail.files.submit}</Button>
          </form>
        </div>
      </div>
    </DeskPage>
  );
}

/** The pack's display name of a record type, falling back to the raw id. */
const recordTypeName = (pack: ReturnType<typeof usePack>, recordType: string): string =>
  pack?.recordTypes.find(entry => entry.id === recordType)?.name ?? recordType;

/** P · Trao đổi: the exchange notes of the case, oldest first, plus the input for a new note. */
function CaseNotes({ id }: { id: string }) {
  const { api } = useDesk();
  const [notes, setNotes] = useState<readonly CaseNote[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const load = useCallback(() => {
    setError(null);
    return api.getJson<NoteList>(`/api/ho-so/${id}/ghi-chu`)
      .then(list => setNotes(list.items))
      .catch(setError);
  }, [api, id]);

  useEffect(() => { void load(); }, [load]);

  const send = async () => {
    const value = text.trim();
    if (!value) return;
    setSendError(null);
    setSending(true);
    try {
      const created = await api.postJson<CaseNote>(`/api/ho-so/${id}/ghi-chu`, { text: value });
      setText("");
      if (created) setNotes(current => [...(current ?? []), created]);
      else await load();
    } catch {
      setSendError(s.detail.notes.failed);
    } finally {
      setSending(false);
    }
  };

  const label = useLabel();

  return (
    <div className="rounded-lg border border-line bg-surface shadow-card">
      <header className="border-b border-line px-5 py-3">
        <h3 className="text-base font-semibold">{s.detail.notes.title}</h3>
        <p className="mt-0.5 text-xs text-muted">{s.detail.notes.lead}</p>
      </header>
      <div className="px-5 py-4">
        {error ? (
          <DeskError error={error} onRetry={() => void load()} />
        ) : notes === null ? (
          <DeskLoading lines={3} />
        ) : notes.length === 0 ? (
          <p className="text-sm text-ink-2">{s.detail.notes.empty}</p>
        ) : (
          <ol className="space-y-3">
            {notes.map(note => (
              <li key={note.id} className="rounded-lg border border-line bg-surface-2 px-4 py-3">
                <p className="whitespace-pre-line text-sm">{note.text}</p>
                <p className="mt-1 text-xs text-muted">
                  {[note.author.displayName, label(note.author.facility, "unit"), formatDateTime(note.createdAt)].filter(Boolean).join(" · ")}
                </p>
              </li>
            ))}
          </ol>
        )}
        <form
          className="mt-4 space-y-3 border-t border-line pt-4"
          onSubmit={event => { event.preventDefault(); void send(); }}
        >
          <TextAreaField
            label={s.detail.notes.input}
            hint={s.detail.notes.inputHint}
            error={sendError ?? undefined}
            value={text}
            maxLength={1000}
            rows={3}
            onChange={event => { setText(event.target.value); setSendError(null); }}
          />
          <Button type="submit" loading={sending} disabled={text.trim().length === 0}>
            {sending ? s.detail.notes.submitting : s.detail.notes.submit}
          </Button>
        </form>
      </div>
    </div>
  );
}

/** The attachment kinds the gateway accepts and the byte cap it enforces. */
const ALLOWED_FILE_TYPES = new Set(["application/pdf", "image/png", "image/jpeg"]);
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_FILE_NAME = 120;

/** P · Tệp đính kèm: the attachments of the case, with a validated upload and a blob download. */
function CaseFiles({ id }: { id: string }) {
  const { api } = useDesk();
  const [files, setFiles] = useState<readonly FileMeta[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    setError(null);
    return api.getJson<FileList>(`/api/ho-so/${id}/tep`)
      .then(list => setFiles(list.items))
      .catch(setError);
  }, [api, id]);

  useEffect(() => { void load(); }, [load]);

  /** Checks kind, size and name length before anything is sent. */
  const problemOf = (candidate: File): string | null => {
    if (!ALLOWED_FILE_TYPES.has(candidate.type)) return s.detail.files.wrongType;
    if (candidate.size > MAX_FILE_BYTES) return s.detail.files.tooLarge;
    if (candidate.name.length > MAX_FILE_NAME) return s.detail.files.nameTooLong;
    return null;
  };

  const pick = (candidate: File | null) => {
    setFile(candidate);
    setMessage(null);
  };

  const upload = async () => {
    if (!file) {
      setMessage(s.detail.files.noFile);
      return;
    }
    const problem = problemOf(file);
    if (problem) {
      setMessage(problem);
      return;
    }
    setMessage(null);
    setBusy(true);
    try {
      await api.postBytes<FileMeta>(`/api/ho-so/${id}/tep`, file, {
        "Content-Type": file.type,
        "X-File-Name": encodeURIComponent(file.name),
      });
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setMessage(s.detail.files.uploaded);
      await load();
    } catch (uploadError) {
      if (isDeskApiError(uploadError) && uploadError.status === 422) setMessage(s.detail.files.malware);
      else if (isDeskApiError(uploadError) && uploadError.status === 413) setMessage(s.detail.files.tooLarge);
      else if (isDeskApiError(uploadError) && uploadError.status === 415) setMessage(s.detail.files.wrongType);
      else setMessage(s.detail.files.failed);
    } finally {
      setBusy(false);
    }
  };

  /** Downloads with the session token via getBlob, hands the blob to the browser, revokes the URL. */
  const download = async (meta: FileMeta) => {
    setMessage(null);
    try {
      const blob = await api.getBlob(`/api/tep/${meta.id}`);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = meta.name;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setMessage(s.detail.files.downloadFailed);
    }
  };

  return (
    <div className="rounded-lg border border-line bg-surface shadow-card">
      <header className="border-b border-line px-5 py-3">
        <h3 className="text-base font-semibold">{s.detail.files.title}</h3>
        <p className="mt-0.5 text-xs text-muted">{s.detail.files.lead}</p>
      </header>
      <div className="px-5 py-4">
        {error ? (
          <DeskError error={error} onRetry={() => void load()} />
        ) : files === null ? (
          <DeskLoading lines={3} />
        ) : files.length === 0 ? (
          <p className="text-sm text-ink-2">{s.detail.files.empty}</p>
        ) : (
          <ul className="space-y-3">
            {files.map(fileMeta => (
              <li key={fileMeta.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-lg border border-line bg-surface-2 px-4 py-3">
                <span className="min-w-0 break-all font-medium">{fileMeta.name}</span>
                <span className="text-xs text-muted">{formatNumber(fileMeta.bytes)} {s.detail.files.bytes}</span>
                <Button variant="secondary" onClick={() => void download(fileMeta)}>{s.detail.files.download}</Button>
              </li>
            ))}
          </ul>
        )}
        <form
          className="mt-4 space-y-3 border-t border-line pt-4"
          onSubmit={event => { event.preventDefault(); void upload(); }}
        >
          <label className="block">
            <span className="text-sm font-medium">{s.detail.files.choose}</span>
            <input
              ref={inputRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg"
              aria-describedby={message ? "case-file-message" : undefined}
              onChange={event => pick(event.target.files?.[0] ?? null)}
              className="mt-1 block w-full rounded-lg border border-control bg-surface px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-brand-soft file:px-3 file:py-1 file:text-sm file:font-medium file:text-brand"
            />
          </label>
          {message && <p id="case-file-message" role="alert" className="text-sm text-danger">{message}</p>}
          <Button type="submit" loading={busy}>{busy ? s.detail.files.submitting : s.detail.files.submit}</Button>
        </form>
      </div>
    </div>
  );
}
