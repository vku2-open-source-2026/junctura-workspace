// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, TextAreaField, TextField, formatDateTime } from "@junctura/ui";
import { fieldsOf, labelOf, openableWorkflows, recordTypeOf, usePack } from "../pack/data";
import type { PackFormField, PackStep } from "../pack/types";
import { isDeskApiError, useDesk } from "./context";
import {
  latestDefinitionBy,
  waitsForStaff,
  type CaseListPage,
  type DefinitionItem,
  type ExecutionDetail,
  type ExecutionItem,
  type ExecutionList,
  type Notice,
  type NoticeList,
  type Task,
  type TaskClaim,
  type TaskList,
} from "./data";
import { DeskPage } from "./layout";
import { DeskError, DeskLoading } from "./states";
import { StartHere } from "./start-here";
import { deskStrings as s } from "./strings";

/** Today's task inbox, running cases and latest notices. */
export function TodayPage() {
  const pack = usePack();
  const { sameClient, staff } = useDesk();
  const canOpen = openableWorkflows(pack, staff).length > 0;
  const canOperate = staff.capabilities?.operations === true;
  return (
    <DeskPage title={s.today.title} lead={s.today.lead} current="/lam-viec">
      <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-line bg-surface px-3.5 py-1.5 text-sm text-ink-2 shadow-card">
        <span>{s.today.greeting}</span>
        <span className="font-semibold text-ink">{staff.displayName}</span>
        <span aria-hidden className="text-muted">·</span>
        <span className="text-muted">{labelOf(pack)(staff.facility)}</span>
      </div>
      <StartHere
        canOpen={canOpen}
        canOperate={canOperate}
        storageKey={`junctura.start-here.hidden:${staff.username}`}
      />
      <TodayTasks />
      {sameClient ? <SameClientToday /> : <GatewayToday />}
      <TodayNotices />
    </DeskPage>
  );
}

const RECONNECT_MS = 1000;
const MAX_RECONNECT_MS = 10_000;
const TASK_PATH = "/api/tasks?limit=100";
const TASK_EVENTS = "/api/tasks/events";

const isDue = (task: Task, now: number): boolean =>
  task.overdue || (task.dueAt !== null && Date.parse(task.dueAt) < now);

const hasClaim = (task: Task, now: number): boolean =>
  task.claimedUntil !== null && Date.parse(task.claimedUntil) > now;

const taskError = (error: unknown): string => {
  if (isDeskApiError(error) && error.status === 409) return s.today.completeConflict;
  if (isDeskApiError(error) && error.status === 403) return s.today.completeForbidden;
  if (isDeskApiError(error) && error.status === 503) return s.errors.unavailable;
  return s.today.completeFailed;
};

function TodayTasks() {
  const pack = usePack();
  const { api, staff } = useDesk();
  const [tasks, setTasks] = useState<readonly Task[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [view, setView] = useState<"list" | "board">("list");
  const [now, setNow] = useState(Date.now);
  const pending = useRef<Promise<void> | null>(null);
  const needsRefresh = useRef(false);

  const load = useCallback(() => {
    needsRefresh.current = true;
    pending.current ??= (async () => {
      try {
        while (needsRefresh.current) {
          needsRefresh.current = false;
          try {
            let path = TASK_PATH;
            const cursors = new Set<string>();
            const items = new Map<string, Task>();
            for (;;) {
              const page = await api.getJson<TaskList>(path);
              for (const task of page.items) items.set(task.taskId, task);
              if (!page.nextCursor) break;
              if (cursors.has(page.nextCursor)) throw new Error("Repeated task cursor");
              cursors.add(page.nextCursor);
              path = `${TASK_PATH}&cursor=${encodeURIComponent(page.nextCursor)}`;
            }
            setTasks([...items.values()]);
            setNow(Date.now());
            setError(null);
          } catch (loadError) {
            setError(loadError);
          }
        }
      } finally {
        pending.current = null;
      }
    })();
    return pending.current;
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    const changes = (tasks ?? []).flatMap(task => [task.dueAt, task.claimedUntil])
      .filter((time): time is string => time !== null)
      .map(Date.parse)
      .filter(time => time >= now);
    if (!changes.length) return;
    const delay = Math.min(2_147_483_647, Math.max(1, Math.min(...changes) - Date.now() + 1));
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [tasks, now]);

  useEffect(() => {
    const stream = api.streamEvents;
    if (!stream) return;
    let live = true;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wait = RECONNECT_MS;

    const connect = async () => {
      controller = new AbortController();
      try {
        await stream(TASK_EVENTS, {
          signal: controller.signal,
          onOpen: () => {
            if (!live) return;
            wait = RECONNECT_MS;
            void load();
          },
          onEvent: event => {
            if (live && event.startsWith("workflow.task.")) void load();
          },
        });
      } catch {
        // Reconnect after an interrupted stream or a refused connection.
      }
      if (!live) return;
      void load();
      timer = setTimeout(() => { void connect(); }, wait);
      wait = Math.min(MAX_RECONNECT_MS, wait * 2);
    };

    void connect();
    return () => {
      live = false;
      controller?.abort();
      clearTimeout(timer);
    };
  }, [api, load]);

  const claim = async (task: Task) => {
    setClaiming(task.taskId);
    setMessage(null);
    try {
      const claimed = await api.postJson<TaskClaim>(`/api/tasks/${encodeURIComponent(task.taskId)}/claim`, { taskRef: task.taskRef });
      if (claimed) {
        setTasks(current => current?.map(item => item.taskId === task.taskId
          ? { ...item, claimedBy: claimed.claimedBy, claimedUntil: claimed.claimedUntil }
          : item) ?? current);
      }
      setMessage(s.today.claimed);
    } catch (claimError) {
      setMessage(isDeskApiError(claimError) && claimError.status === 409 ? s.today.claimConflict : taskError(claimError));
    } finally {
      await load();
      setClaiming(null);
    }
  };

  const completed = (taskId: string) => {
    setTasks(current => current?.filter(task => task.taskId !== taskId) ?? current);
    setMessage(s.today.completionAccepted);
    void load();
  };

  if (error) return <DeskError error={error} onRetry={() => void load()} />;
  if (!tasks) return <DeskLoading lines={5} />;

  const label = labelOf(pack);
  // The Core holder label is its verified preferredUsername for portal users.
  const isMine = (task: Task) => hasClaim(task, now) && task.claimedBy === staff.displayName;
  const mine = tasks.filter(isMine);
  const group = tasks.filter(task => !isMine(task));
  const waiting = group.filter(task => !isDue(task, now));
  const mineActive = mine.filter(task => !isDue(task, now));
  const overdue = tasks.filter(task => isDue(task, now));

  const column = (tasks: readonly Task[], empty: string, title: string) => (
    <Card title={`${title} (${tasks.length})`}>
      {tasks.length === 0 ? (
        <p className="mt-3 text-sm text-ink-2">{empty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {tasks.map(task => (
            <TaskItem key={task.taskId} task={task} label={label} mine={isMine(task)}
              now={now} claiming={claiming !== null} onClaim={() => void claim(task)} onCompleted={completed} onRefresh={load} />
          ))}
        </ul>
      )}
    </Card>
  );

  return (
    <>
      {message && <p role="status" className="mt-2 text-sm text-ink-2">{message}</p>}

      <div role="group" aria-label={s.today.viewLabel} className="mt-6 inline-flex rounded-lg border border-line bg-surface p-1 shadow-card">
        <button
          type="button"
          aria-pressed={view === "list"}
          onClick={() => setView("list")}
          className={view === "list"
            ? "cursor-pointer rounded-md bg-brand px-3.5 py-1.5 text-sm font-medium text-on-brand transition-colors"
            : "cursor-pointer rounded-md px-3.5 py-1.5 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"}
        >
          {s.today.viewList}
        </button>
        <button
          type="button"
          aria-pressed={view === "board"}
          onClick={() => setView("board")}
          className={view === "board"
            ? "cursor-pointer rounded-md bg-brand px-3.5 py-1.5 text-sm font-medium text-on-brand transition-colors"
            : "cursor-pointer rounded-md px-3.5 py-1.5 text-sm font-medium text-ink-2 transition-colors hover:bg-surface-2 hover:text-ink"}
        >
          {s.today.viewBoard}
        </button>
      </div>
      <p className="mt-2 text-xs text-muted">{view === "list" ? s.today.viewHintList : s.today.viewHintBoard}</p>

      {view === "list" ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card title={s.today.mineTitle}>
            <p className="text-xs text-muted">{s.today.mineLead}</p>
            {mine.length === 0 ? (
              <p className="mt-3 text-sm text-ink-2">{s.today.mineEmpty}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {mine.map(task => (
                  <TaskItem key={task.taskId} task={task} label={label} mine
                    now={now} claiming={claiming !== null} onClaim={() => void claim(task)} onCompleted={completed} onRefresh={load} />
                ))}
              </ul>
            )}
          </Card>

          <Card title={s.today.groupTitle}>
            <p className="text-xs text-muted">{s.today.groupLead}</p>
            {group.length === 0 ? (
              <p className="mt-3 text-sm text-ink-2">{s.today.groupEmpty}</p>
            ) : (
              <ul className="mt-2 divide-y divide-line">
                {group.map(task => (
                  <TaskItem key={task.taskId} task={task} label={label} mine={false}
                    now={now} claiming={claiming !== null} onClaim={() => void claim(task)} onCompleted={completed} onRefresh={load} />
                ))}
              </ul>
            )}
          </Card>
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {column(waiting, s.today.boardEmpty, s.today.boardWaiting)}
          {column(mineActive, s.today.boardEmpty, s.today.boardMine)}
          {column(overdue, s.today.boardEmpty, s.today.boardOverdue)}
        </div>
      )}
    </>
  );
}

function GatewayToday() {
  const pack = usePack();
  const { api, staff } = useDesk();
  const [running, setRunning] = useState<readonly ExecutionItem[] | null>(null);
  const [openers, setOpeners] = useState<ReadonlyMap<string, string | null>>(new Map());
  const [definitions, setDefinitions] = useState<Readonly<Record<string, DefinitionItem>> | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    setError(null);
    setRunning(null);
    const engineList = api.getJson<ExecutionList>("/v1/workflows/executions?limit=100&status=running");
    // The engine list does not carry the input; read each case's openedBy from its own record.
    const engineInputs = engineList.then(list => {
      setRunning(list.items);
      return Promise.all(
        list.items.map(item => api.getJson<ExecutionDetail>(`/v1/workflows/executions/${item.id}`)
          .then(detail => [item.id, typeof detail.input?.openedBy === "string" ? detail.input.openedBy : null] as const)
          .catch(() => [item.id, null] as const)),
      ).then(entries => setOpeners(new Map(entries)));
    });
    const definitionsList = api.getJson<{ items: readonly DefinitionItem[] }>("/v1/workflows/definitions")
      .then(list => setDefinitions(latestDefinitionBy(list.items)))
      .catch(() => setDefinitions({}));
    return Promise.all([engineList, engineInputs, definitionsList]).then(() => undefined).catch(error => {
      setError(error);
    });
  }, [api]);

  useEffect(() => { void load().catch(() => undefined); }, [load]);

  if (error) return <DeskError error={error} onRetry={() => void load()} />;
  if (!running) return <DeskLoading lines={5} />;

  const waiting = running.filter(item => waitsForStaff(item, staff));
  const openedByYou = running.filter(item => openers.get(item.id) === staff.facility);
  const canOpen = openableWorkflows(pack, staff).some(workflow => definitions != null && workflow.id in definitions);

  return (
    <div className="mt-8 grid gap-4 lg:grid-cols-2">
      <Card title={s.today.waitingMine}>
        {waiting.length === 0 ? (
          <p className="text-sm text-ink-2">{s.today.waitingNone}</p>
        ) : (
          <ul className="divide-y divide-line">
            {waiting.map(item => (
              <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <a href={`#/ho-so/${item.id}`} className="font-medium text-brand hover:underline">{item.title ?? item.id}</a>
                <span className="text-sm text-ink-2">{item.definition.name}</span>
                <span className="text-sm text-muted">
                  <span className="sr-only">{s.today.stepWaiting}: </span>
                  {item.currentStep?.name ?? s.cases.noStep}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={s.today.openedByYou}>
        {openedByYou.length === 0 ? (
          <p className="text-sm text-ink-2">{s.today.openedNone}</p>
        ) : (
          <ul className="divide-y divide-line">
            {openedByYou.map(item => (
              <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <a href={`#/ho-so/${item.id}`} className="font-medium text-brand hover:underline">{item.title ?? item.id}</a>
                <span className="text-sm text-ink-2">{item.definition.name}</span>
                <span className="text-sm text-muted">{item.updatedAt ? formatDateTime(item.updatedAt) : "—"}</span>
              </li>
            ))}
          </ul>
        )}
        {canOpen && (
          <p className="mt-4">
            <a href="#/ho-so/mo" className="text-sm font-medium text-brand hover:underline">{s.today.openCase} →</a>
          </p>
        )}
      </Card>
    </div>
  );
}

function SameClientToday() {
  const pack = usePack();
  const { api, staff } = useDesk();
  const [page, setPage] = useState<CaseListPage | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(() => {
    setError(null);
    setPage(null);
    return api.getJson<CaseListPage>("/api/cases?status=running&limit=20").then(setPage).catch(setError);
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  if (error) return <DeskError error={error} onRetry={() => void load()} />;
  if (!page) return <DeskLoading lines={5} />;

  const openedByYou = page.items.filter(item => item.senderUnit === staff.facility);
  const canOpen = openableWorkflows(pack, staff).length > 0;

  return (
    <div className="mt-8">
      <Card title={s.today.openedByYou}>
        {openedByYou.length === 0 && page.nextCursor === null ? (
          <p className="text-sm text-ink-2">{s.today.openedNone}</p>
        ) : (
          <ul className="divide-y divide-line">
            {openedByYou.map(item => (
              <li key={item.caseId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
                <a href={`#/ho-so/${item.caseId}`} className="font-mono text-xs font-medium text-brand hover:underline">{item.caseId}</a>
                <span className="text-sm text-ink-2">{(pack ? recordTypeOf(pack, item.recordType)?.name : undefined) ?? item.recordType}</span>
                <span className="text-sm text-muted">
                  {item.overdue ? <span className="font-medium text-danger">{s.cases.overdue}</span> : (item.updatedAt ? formatDateTime(item.updatedAt) : "—")}
                </span>
              </li>
            ))}
          </ul>
        )}
        {page.nextCursor !== null && (
          <p className="mt-4">
            <a href="#/ho-so" className="text-sm font-medium text-brand hover:underline">{s.cases.title} →</a>
          </p>
        )}
        {canOpen && (
          <p className="mt-4">
            <a href="#/ho-so/mo" className="text-sm font-medium text-brand hover:underline">{s.today.openCase} →</a>
          </p>
        )}
      </Card>
    </div>
  );
}

function TodayNotices() {
  const { api } = useDesk();
  const [notices, setNotices] = useState<readonly Notice[] | null>(null);
  const [noticeError, setNoticeError] = useState<unknown>(null);
  const loadNotices = useCallback(() => {
    setNoticeError(null);
    setNotices(null);
    return api.getJson<NoticeList>("/api/notices?limit=3")
      .then(list => setNotices(list.items))
      .catch(setNoticeError);
  }, [api]);

  useEffect(() => { void loadNotices(); }, [loadNotices]);
  return (
    <Card title={s.today.latestNotices} className="mt-4">
      {noticeError ? (
        <DeskError error={noticeError} onRetry={() => void loadNotices()} />
      ) : notices === null ? (
        <DeskLoading lines={2} />
      ) : notices.length === 0 ? (
        <p className="text-sm text-ink-2">{s.today.noNotices}</p>
      ) : (
        <ul className="divide-y divide-line">
          {notices.slice(0, 3).map(notice => (
            <li key={notice.id} className="py-3">
              <a href={`#/lam-viec/bang-tin/${notice.id}`} className="font-medium text-ink hover:text-brand hover:underline">{notice.title}</a>
              <p className="mt-0.5 line-clamp-2 text-sm text-ink-2">{notice.body}</p>
              <p className="mt-0.5 text-xs text-muted">
                {s.notices.postedBy} {notice.author.displayName} · {formatDateTime(notice.createdAt)}
                {" · "}
                <a href={`#/lam-viec/bang-tin/${notice.id}`} className="font-medium text-brand hover:underline">{s.notices.readFull}</a>
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4">
        <a href="#/lam-viec/bang-tin" className="text-sm font-medium text-brand hover:underline">{s.today.allNotices} →</a>
      </p>
    </Card>
  );
}

function TaskItem({ task, label, mine, now, claiming, onClaim, onCompleted, onRefresh }: {
  task: Task;
  label: (id: string) => string;
  mine: boolean;
  now: number;
  claiming: boolean;
  onClaim: () => void;
  onCompleted: (taskId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const pack = usePack();
  const { sameClient } = useDesk();
  const detailId = sameClient ? task.caseId
    : /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(task.executionId) ? task.executionId : null;
  const step = pack?.workflows.find(candidate => candidate.id === task.definitionKey)?.steps
    .find(candidate => candidate.id === task.stepKey);
  const overdue = isDue(task, now);
  const held = hasClaim(task, now);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          {detailId ? (
            <a href={`#/ho-so/${detailId}`} className="font-medium text-brand hover:underline">{step?.name ?? task.name}</a>
          ) : <span className="font-medium">{step?.name ?? task.name}</span>}
          <p className="mt-0.5 text-sm text-ink-2">{label(task.unit)}</p>
        </div>
        {overdue && <Badge tone="danger">{s.today.overdue}</Badge>}
      </div>
      <p className="mt-1 text-xs text-muted">
        <span className="font-medium">{s.today.dueAt}: </span>
        {task.dueAt ? formatDateTime(task.dueAt) : s.today.noDue}
      </p>
      <p className="mt-0.5 text-xs text-muted">
        <span className="font-medium">{s.today.groups}: </span>
        {task.candidateGroups.map(label).join(", ")}
      </p>
      {held && !mine && (
        <p className="mt-1 text-xs text-warn">
          {s.today.heldBy}: {task.claimedBy}
          {task.claimedUntil ? ` ${s.today.heldUntil} ${formatDateTime(task.claimedUntil)}` : ""}
        </p>
      )}
      {!held && (
        <Button className="mt-3" variant="secondary" disabled={claiming} onClick={onClaim}>
          {s.today.claim}
        </Button>
      )}
      {mine && <TaskForm task={task} step={step} onCompleted={onCompleted} onRefresh={onRefresh} />}
    </li>
  );
}

/** The completion form of the task's pack step: decision, optional reason and the step fields. */
function TaskForm({ task, step, onCompleted, onRefresh }: {
  task: Task;
  step: PackStep | undefined;
  onCompleted: (taskId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const { api } = useDesk();
  const [decision, setDecision] = useState("");
  const [reason, setReason] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [files, setFiles] = useState<Record<string, File | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const previous = useRef<{ body: string; key: string } | null>(null);
  const uploaded = useRef(new WeakMap<File, { key: string; fileRef?: string }>());

  if (!step) return <p className="mt-3 text-sm text-danger">{s.today.stepMissing}</p>;
  const selected = step.decisions.find(candidate => candidate.id === decision);
  const fields = fieldsOf(step.form);
  const path = `/api/tasks/${encodeURIComponent(task.taskId)}`;

  const setValue = (field: PackFormField, value: string) => {
    setValues(current => ({ ...current, [field.id]: value }));
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!decision) {
      setError(s.today.decisionRequired);
      return;
    }
    if (selected?.requiresReason === true && reason.trim().length === 0) {
      setError(s.today.reasonRequired);
      return;
    }
    if (fields.some(field => field.required && (field.type === "file"
      ? !files[field.id] : !(values[field.id] ?? "").trim()))) {
      setError(s.today.formRequired);
      return;
    }
    for (const file of Object.values(files)) {
      if (!file) continue;
      if (!["application/pdf", "image/png", "image/jpeg"].includes(file.type)) {
        setError(s.detail.files.wrongType);
        return;
      }
      if (file.size === 0 || file.size > 5 * 1024 * 1024) {
        setError(file.size === 0 ? s.detail.files.noFile : s.detail.files.tooLarge);
        return;
      }
      if ([...file.name].length > 120) {
        setError(s.detail.files.nameTooLong);
        return;
      }
    }
    setBusy(true);
    setError(null);
    try {
      const form: Record<string, string | number> = {};
      for (const field of fields) {
        const file = files[field.id];
        if (field.type === "file" && file) {
          const attempt = uploaded.current.get(file) ?? { key: crypto.randomUUID() };
          uploaded.current.set(file, attempt);
          if (!attempt.fileRef) {
            try {
              const uploadedFile = await api.postBytes<{ fileRef: string }>(`${path}/files`, file, {
                "Content-Type": file.type,
                "X-File-Name": encodeURIComponent(file.name),
                "X-Task-Ref": task.taskRef,
                "Idempotency-Key": attempt.key,
              });
              attempt.fileRef = uploadedFile.fileRef;
            } catch (uploadError) {
              if (isDeskApiError(uploadError) && ["staging_conflict", "idempotency_key_reused"].includes(uploadError.code ?? "")) {
                uploaded.current.delete(file);
              }
              setError(isDeskApiError(uploadError) && uploadError.code === "malware_detected"
                ? s.detail.files.malware : taskError(uploadError));
              return;
            }
          }
          form[field.id] = attempt.fileRef;
        } else if ((values[field.id] ?? "").trim()) {
          form[field.id] = field.type === "number" ? Number(values[field.id]) : values[field.id];
        }
      }
      const body = {
        taskRef: task.taskRef,
        decision,
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(Object.keys(form).length ? { form } : {}),
      };
      const serialized = JSON.stringify(body);
      if (previous.current?.body !== serialized) previous.current = { body: serialized, key: crypto.randomUUID() };
      await api.postJson(`${path}/complete`, body, { idempotencyKey: previous.current.key });
      onCompleted(task.taskId);
    } catch (completeError) {
      setError(taskError(completeError));
      if (isDeskApiError(completeError) && completeError.status === 409) void onRefresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-4 space-y-3 border-t border-line pt-4" onSubmit={event => { void submit(event); }}>
      <p className="text-xs text-muted">{s.today.formHint}</p>
      <SelectField
        label={s.today.decisionLabel}
        placeholder={s.today.decisionPlaceholder}
        disabled={busy}
        value={decision}
        options={step.decisions.map(candidate => ({ value: candidate.id, label: candidate.label }))}
        onChange={event => { setDecision(event.target.value); setError(null); }}
      />
      {selected?.requiresReason === true && (
        <TextAreaField
          label={s.today.reasonLabel}
          hint={s.today.reasonHint}
          disabled={busy}
          rows={2}
          maxLength={500}
          value={reason}
          onChange={event => { setReason(event.target.value); setError(null); }}
        />
      )}
      {fields.map(field => {
        if (field.type === "file") {
          return <TextField key={field.id} type="file" label={field.label} hint={s.detail.files.lead}
            disabled={busy} required={field.required === true} accept="application/pdf,image/png,image/jpeg"
            onChange={event => {
              const file = event.target.files?.[0];
              setFiles(current => ({ ...current, [field.id]: file }));
              setError(null);
            }} />;
        }
        const common = {
          label: field.label,
          disabled: busy,
          required: field.required === true,
          value: values[field.id] ?? "",
          onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setValue(field, event.target.value),
        };
        if (field.type === "text-multiline") return <TextAreaField key={field.id} {...common} rows={3} />;
        if (field.type === "select") {
          return <SelectField key={field.id} {...common} options={(field.options ?? []).map(option => ({ value: option, label: option }))} />;
        }
        return <TextField key={field.id} {...common} type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
          step={field.type === "number" ? "any" : undefined} />;
      })}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Button type="submit" loading={busy}>{busy ? s.today.submitting : s.today.submit}</Button>
    </form>
  );
}
