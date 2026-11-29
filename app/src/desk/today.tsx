// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, TextAreaField, TextField, formatDateTime } from "@junctura/ui";
import { fieldsOf, labelOf, usePack } from "../pack/data";
import type { PackFormField, PackStep } from "../pack/types";
import { isDeskApiError, useDesk } from "./context";
import type { Task, TaskClaim, TaskList } from "./data";
import { DeskPage } from "./layout";
import { DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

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

/**
 * H · Việc hôm nay: the caller's claimed tasks and the pending tasks of their
 * groups, with claims, the pack step form and the deadline flag. The list is
 * refreshed when the DX-OS live event feed reports a task event; after a
 * disconnect the page refreshes and reconnects, because that feed has no replay.
 */
export function TodayPage() {
  const pack = usePack();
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
          onOpen: () => { if (live) void load(); },
          onEvent: (event) => {
            if (live && event.startsWith("workflow.task.")) {
              wait = RECONNECT_MS;
              void load();
            }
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
      const claimed = await api.postJson<TaskClaim>(`/api/tasks/${encodeURIComponent(task.taskId)}/claim`);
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

  if (error) {
    return (
      <DeskPage title={s.today.title} lead={s.today.lead} current="/lam-viec">
        <DeskError error={error} onRetry={() => void load()} />
      </DeskPage>
    );
  }
  if (!tasks) {
    return (
      <DeskPage title={s.today.title} lead={s.today.lead} current="/lam-viec">
        <DeskLoading lines={5} />
      </DeskPage>
    );
  }

  const label = labelOf(pack);
  // The Core holder label is its verified preferredUsername for portal users.
  const isMine = (task: Task) => hasClaim(task, now) && task.claimedBy === staff.username;
  const mine = tasks.filter(isMine);
  const group = tasks.filter(task => !isMine(task));

  return (
    <DeskPage title={s.today.title} lead={s.today.lead} current="/lam-viec">
      <p className="text-lg text-ink-2">
        {s.today.greeting} <span className="font-semibold text-ink">{staff.displayName}</span>
        {" · "}{label(staff.facility)}
      </p>
      {message && <p role="status" className="mt-2 text-sm text-ink-2">{message}</p>}

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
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
    </DeskPage>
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
  const step = pack?.workflows.find(candidate => candidate.id === task.definitionKey)?.steps
    .find(candidate => candidate.id === task.stepKey);
  const overdue = isDue(task, now);
  const held = hasClaim(task, now);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <a href={`#/ho-so/${task.caseId}`} className="font-medium text-brand hover:underline">{step?.name ?? task.name}</a>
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
              if (isDeskApiError(uploadError) && uploadError.code === "staging_conflict") uploaded.current.delete(file);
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
