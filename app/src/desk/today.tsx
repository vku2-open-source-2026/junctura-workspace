// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, TextAreaField, TextField, formatDateTime } from "@junctura/ui";
import { fieldsOf, openableWorkflows, recordTypeOf, usePack } from "../pack/data";
import type { PackFormField, PackStep } from "../pack/types";
import { isDeskApiError, readableIdentifier, useDesk, useLabel } from "./context";
import {
  type CaseListPage,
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
    <DeskPage title={s.today.title} current="/lam-viec">
      <p className="text-sm text-ink-2">
        {s.today.greeting} <strong className="font-semibold text-ink">{staff.fullName ?? staff.displayName}</strong>
      </p>
      <TodayTasks />
      {sameClient ? <SameClientToday /> : <GatewayToday />}
      <TodayNotices />
      <StartHere
        key={staff.username}
        canOpen={canOpen}
        canOperate={canOperate}
        storageKey={`junctura.start-here.hidden:${staff.username}`}
      />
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

function useTaskInbox(caseId?: string, afterCompletion?: () => void) {
  const { api, staff } = useDesk();
  const [tasks, setTasks] = useState<readonly Task[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [claiming, setClaiming] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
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
              for (const task of page.items) {
                if (caseId === undefined || task.caseId === caseId) items.set(task.taskId, task);
              }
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
  }, [api, caseId]);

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
    afterCompletion?.();
  };

  // The Core holder label is its verified preferredUsername for portal users.
  const isMine = (task: Task) => hasClaim(task, now) && task.claimedBy === staff.displayName;
  return { tasks, error, now, claiming, message, claim, completed, load, isMine };
}

function TaskItems({ inbox, items, inCase = false }: {
  inbox: ReturnType<typeof useTaskInbox>;
  items: readonly Task[];
  inCase?: boolean;
}) {
  return (
    <ul className="mt-2 divide-y divide-line">
      {items.map(task => (
        <TaskItem key={task.taskId} task={task} inCase={inCase} mine={inbox.isMine(task)}
          now={inbox.now} claiming={inbox.claiming !== null} onClaim={() => void inbox.claim(task)}
          onCompleted={inbox.completed} onRefresh={inbox.load} />
      ))}
    </ul>
  );
}

export function CaseCurrentTasks({ caseId, onCompleted }: { caseId: string; onCompleted: () => void }) {
  const inbox = useTaskInbox(caseId, onCompleted);
  return (
    <Card className="mt-6" title={s.detail.currentStep}>
      {inbox.message && <p role="status" className="mt-2 text-sm text-ink-2">{inbox.message}</p>}
      {inbox.error ? <DeskError error={inbox.error} onRetry={() => void inbox.load()} />
        : !inbox.tasks ? <DeskLoading lines={2} />
        : inbox.tasks.length > 0 ? <TaskItems inbox={inbox} items={inbox.tasks} inCase />
        : <p className="mt-2 text-sm text-ink-2">Bạn không có bước nào cần xử lý trong hồ sơ này.</p>}
    </Card>
  );
}

function TodayTasks() {
  const [view, setView] = useState<"list" | "board">("list");
  const inbox = useTaskInbox();
  const { tasks, error, load, now, message, isMine } = inbox;
  if (error) return <DeskError error={error} onRetry={() => void load()} />;
  if (!tasks) return <DeskLoading lines={5} />;

  const mine = tasks.filter(isMine);
  const group = tasks.filter(task => !isMine(task));
  const waiting = group.filter(task => !isDue(task, now));
  const mineActive = mine.filter(task => !isDue(task, now));
  const overdue = tasks.filter(task => isDue(task, now));

  const column = (tasks: readonly Task[], empty: string, title: string) => (
    <Card title={title}>
      {tasks.length === 0 ? (
        <p className="mt-3 text-sm text-ink-2">{empty}</p>
      ) : <TaskItems inbox={inbox} items={tasks} />}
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
          {column(mine, s.today.mineEmpty, s.today.mineTitle)}
          {column(group, s.today.groupEmpty, s.today.groupTitle)}
        </div>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {column(waiting, s.today.boardEmpty, `${s.today.boardWaiting} (${waiting.length})`)}
          {column(mineActive, s.today.boardEmpty, `${s.today.boardMine} (${mineActive.length})`)}
          {column(overdue, s.today.boardEmpty, `${s.today.boardOverdue} (${overdue.length})`)}
        </div>
      )}
    </>
  );
}

function GatewayToday() {
  const { api, staff } = useDesk();
  const [opened, setOpened] = useState<readonly ExecutionItem[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(async () => {
    setError(null);
    setOpened(null);
    try {
      const list = await api.getJson<ExecutionList>("/v1/workflows/executions?limit=100&status=running");
      const openers = await Promise.all(list.items.map(item =>
        api.getJson<ExecutionDetail>(`/v1/workflows/executions/${item.id}`)
          .then(detail => detail.input?.openedBy).catch(() => null)));
      setOpened(list.items.filter((_, index) => openers[index] === staff.facility));
    } catch (error) {
      setError(error);
    }
  }, [api, staff.facility]);

  useEffect(() => { void load(); }, [load]);

  if (error) return <DeskError error={error} onRetry={() => void load()} />;
  if (!opened) return <DeskLoading lines={5} />;

  return (
    <Card title={s.today.openedByYou} className="mt-8">
      {opened.length === 0 ? (
        <p className="text-sm text-ink-2">{s.today.openedNone}</p>
      ) : (
        <ul className="divide-y divide-line">
          {opened.map(item => (
            <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
              <a href={`#/ho-so/${item.id}`} className="font-medium text-brand hover:underline">{item.title ?? item.definition.name}</a>
              {item.updatedAt && <span className="text-sm text-muted">{formatDateTime(item.updatedAt)}</span>}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function SameClientToday() {
  const pack = usePack();
  const label = useLabel();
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

  return (
    <Card title={s.today.openedByYou} className="mt-8">
      {openedByYou.length === 0 && page.nextCursor == null ? (
        <p className="text-sm text-ink-2">{s.today.openedNone}</p>
      ) : (
        <ul className="divide-y divide-line">
          {openedByYou.map(item => {
            const updatedAt = item.updatedAt ? formatDateTime(item.updatedAt) : null;
            const subject = item.subject?.trim();
            const title = pack && recordTypeOf(pack, item.recordType)?.name;
            const receiver = label(item.receiverUnit, "unit");
            return (
              <li key={item.caseId} className="py-3">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <a href={`#/ho-so/${item.caseId}`} className="font-medium text-brand hover:underline">
                    {title || s.today.caseFallback}
                  </a>
                  {item.overdue
                    ? <Badge tone="danger">{s.today.overdue}</Badge>
                    : <span className="text-xs text-muted">{s.today.caseActive}</span>}
                </div>
                <p className="mt-0.5 text-sm text-ink-2">
                  {subject && subject !== item.caseId ? subject : `${s.today.caseFallback} · ${item.caseId.slice(0, 8)}`}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {[receiver && `${s.today.sentTo} ${receiver}`, updatedAt && `${s.today.updatedAt} ${updatedAt}`].filter(Boolean).join(" · ")}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {page.nextCursor != null && (
        <p className="mt-4">
          <a href="#/ho-so" className="text-sm font-medium text-brand hover:underline">{s.cases.title} →</a>
        </p>
      )}
    </Card>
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

function TaskItem({ task, inCase, mine, now, claiming, onClaim, onCompleted, onRefresh }: {
  task: Task;
  inCase: boolean;
  mine: boolean;
  now: number;
  claiming: boolean;
  onClaim: () => void;
  onCompleted: (taskId: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const pack = usePack();
  const label = useLabel();
  const { sameClient } = useDesk();
  const detailId = sameClient ? task.caseId
    : /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(task.executionId) ? task.executionId : null;
  const step = pack?.workflows.find(candidate => candidate.id === task.definitionKey)?.steps
    .find(candidate => candidate.id === task.stepKey);
  const overdue = isDue(task, now);
  const held = hasClaim(task, now);
  const unit = label(task.unit, "unit");
  const groups = task.candidateGroups.map(id => label(id)).filter(Boolean).join(", ");
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          {detailId && !inCase ? (
            <a href={`#/ho-so/${detailId}`} className="font-medium text-brand hover:underline">{step?.name ?? task.name}</a>
          ) : <span className="font-medium">{step?.name ?? task.name}</span>}
          {!inCase && task.caseId && (
            <p className="mt-0.5 break-words text-sm text-ink-2">
              {task.subject && <span className="mr-2 font-medium">{task.subject}</span>}
              <span className="whitespace-nowrap">{s.cases.code} {task.caseId.slice(0, 8)}</span>
            </p>
          )}
          {!inCase && (task.senderUnit || task.createdAt) && (
            <p className="mt-0.5 text-xs text-muted">
              {task.senderUnit && <span>{s.cases.sender}: {label(task.senderUnit, "unit") || readableIdentifier(task.senderUnit)}</span>}
              {task.senderUnit && task.createdAt && " · "}
              {task.createdAt && <span>Ngày mở <time dateTime={task.createdAt}>{formatDateTime(task.createdAt)}</time></span>}
            </p>
          )}
          {unit && <p className="mt-0.5 text-sm text-ink-2">{unit}</p>}
        </div>
        {overdue && <Badge tone="danger">{s.today.overdue}</Badge>}
      </div>
      <p className="mt-1 text-xs text-muted">
        <span className="font-medium">{s.today.dueAt}: </span>
        {task.dueAt ? formatDateTime(task.dueAt) : s.today.noDue}
      </p>
      {groups && <p className="mt-0.5 text-xs text-muted">
        <span className="font-medium">{s.today.groups}: </span>
        {groups}
      </p>}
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
          return <SelectField key={field.id} {...common} placeholder={s.selectPlaceholder}
            options={(field.options ?? []).map(option => ({ value: option, label: option }))} />;
        }
        return <TextField key={field.id} {...common} type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
          step={field.type === "number" ? "any" : undefined} />;
      })}
      {error && <p role="alert" className="text-sm font-medium text-danger">{error}</p>}
      <Button type="submit" loading={busy}>{busy ? s.today.submitting : s.today.submit}</Button>
    </form>
  );
}
