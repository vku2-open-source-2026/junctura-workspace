// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, TextField, TextAreaField, formatDateTime } from "@junctura/ui";
import { isDeskApiError, useDesk } from "./context";
import type { Notice, NoticeAudience, NoticeList } from "./data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { labelOf, usePack } from "../pack/data";
import { deskStrings as s } from "./strings";

const DIRECTORY_ID = /^[a-z][a-z0-9-]{1,63}$/;
const AUDIENCE_OPTIONS = [
  { value: "all", label: s.notices.audienceAll },
  { value: "unit", label: s.notices.audienceUnit },
  { value: "group", label: s.notices.audienceGroup },
];

/**
 * H · Bảng tin: notices addressed to the caller's unit and groups. Only accounts
 * with the verified publication right see the publish form and the pin control.
 */
export function NoticesPage({ focusId = null }: { focusId?: string | null }) {
  const { api, staff } = useDesk();
  const label = labelOf(usePack());
  const [notices, setNotices] = useState<readonly Notice[] | null>(null);
  const [focused, setFocused] = useState<Notice | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);

  useEffect(() => {
    if (!focusId) { setFocused(null); return; }
    let live = true;
    api.getJson<Notice>(`/api/notices/${focusId}`)
      .then(notice => { if (live) setFocused(notice); })
      .catch(() => { if (live) setFocused(null); });
    return () => { live = false; };
  }, [api, focusId]);

  const load = useCallback((cursor?: string) => {
    const id = ++request.current;
    setError(null);
    setLoadingMore(Boolean(cursor));
    if (!cursor) setNextCursor(null);
    const path = cursor ? `/api/notices?cursor=${encodeURIComponent(cursor)}` : "/api/notices";
    return api.getJson<NoticeList>(path)
      .then(list => {
        if (id !== request.current) return;
        setNotices(current => cursor && current ? [...current, ...list.items] : list.items);
        setNextCursor(list.nextCursor ?? null);
      })
      .catch(error => {
        if (id === request.current) setError(error);
      })
      .finally(() => {
        if (id === request.current) setLoadingMore(false);
      });
  }, [api]);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  const audienceText = (audience: NoticeAudience): string =>
    audience.kind === "all" ? s.notices.audienceAll
      : audience.kind === "unit" ? label(audience.unit)
        : `${label(audience.unit)} · ${label(audience.group)}`;

  return (
    <DeskPage title={s.notices.title} lead={s.notices.lead} current="/lam-viec/bang-tin">
      {staff.canPublish && <NoticeForm onPosted={() => void load()} />}
      {error ? (
        <div className="mt-8"><DeskError error={error} onRetry={() => void load()} /></div>
      ) : notices === null ? (
        <div className="mt-8"><DeskLoading lines={4} /></div>
      ) : notices.length === 0 && !focused ? (
        <div className="mt-6"><DeskEmpty title={s.notices.empty} className="max-w-none" /></div>
      ) : (
        <>
          {focused && (
            <ul className="mt-6 divide-y divide-line rounded-xl border border-brand bg-surface shadow-card">
              <li id={`notice-${focused.id}`} className="px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                    {focused.title}
                    {focused.pinned && <Badge tone="brand">{s.notices.pinned}</Badge>}
                  </h2>
                  <p className="text-xs text-muted">{formatDateTime(focused.createdAt)}</p>
                </div>
                <p className="mt-1 whitespace-pre-line text-sm text-ink-2">{focused.body}</p>
                <p className="mt-2 text-xs text-muted">
                  {focused.author.displayName} · {label(focused.author.unit)} · {audienceText(focused.audience)}
                </p>
              </li>
            </ul>
          )}
          <ul className="mt-6 divide-y divide-line rounded-xl border border-line bg-surface shadow-card">
            {notices.filter(notice => notice.id !== focused?.id).map(notice => (
              <li key={notice.id} id={`notice-${notice.id}`} className="px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
                    {notice.title}
                    {notice.pinned && <Badge tone="brand">{s.notices.pinned}</Badge>}
                  </h2>
                  <p className="text-xs text-muted">{formatDateTime(notice.createdAt)}</p>
                </div>
                <p className="mt-1 whitespace-pre-line text-sm text-ink-2">{notice.body}</p>
                <p className="mt-2 text-xs text-muted">
                  {notice.author.displayName} · {label(notice.author.unit)} · {audienceText(notice.audience)}
                </p>
                {staff.canPublish && (
                  <PinButton notice={notice} onChanged={() => void load()} />
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {!error && nextCursor && (
        <p className="mt-4">
          <Button variant="secondary" loading={loadingMore} onClick={() => void load(nextCursor)}>
            {s.notices.loadMore}
          </Button>
        </p>
      )}
    </DeskPage>
  );
}

/** Pin or unpin one notice; only accounts with the publication right reach this. */
function PinButton({ notice, onChanged }: { notice: Notice; onChanged: () => void }) {
  const { api } = useDesk();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const toggle = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.postJson(`/api/notices/${notice.id}/pin`, { pinned: !notice.pinned });
      onChanged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2">
      <Button variant="ghost" loading={busy} onClick={() => void toggle()}>
        {notice.pinned ? s.notices.unpin : s.notices.pin}
      </Button>
      {failed && <p role="alert" className="text-sm text-danger">{s.notices.pinFailed}</p>}
    </div>
  );
}

/** The publish form; rendered only for the accounts with the publication right. */
function NoticeForm({ onPosted }: { onPosted: () => void }) {
  const { api, staff } = useDesk();
  const pack = usePack();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [kind, setKind] = useState<NoticeAudience["kind"]>("all");
  const [unit, setUnit] = useState(staff.facility);
  const [group, setGroup] = useState("");
  const [pinned, setPinned] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [posted, setPosted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const pending = useRef<{ input: string; key: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setPosted(false);
    setApiError(null);
    if (!title || [...title].length > 120 || !body || [...body].length > 2000) {
      setFormError(s.notices.invalid);
      return;
    }
    if ((kind !== "all" && !DIRECTORY_ID.test(unit)) || (kind === "group" && !DIRECTORY_ID.test(group))) {
      setFormError(s.notices.invalidAudience);
      return;
    }
    setFormError(null);
    setSubmitting(true);
    const audience: NoticeAudience = kind === "all" ? { kind } : kind === "unit" ? { kind, unit } : { kind, unit, group };
    const payload = { title, body, audience, ...(pinned ? { pinned } : {}) };
    const input = JSON.stringify(payload);
    try {
      if (pending.current?.input !== input) pending.current = { input, key: crypto.randomUUID() };
      await api.postJson("/api/notices", payload, { idempotencyKey: pending.current.key });
      pending.current = null;
      setTitle("");
      setBody("");
      setKind("all");
      setUnit(staff.facility);
      setGroup("");
      setPinned(false);
      setPosted(true);
      onPosted();
    } catch (publishError) {
      setApiError(
        isDeskApiError(publishError) && publishError.status === 403
          ? s.notices.publishForbidden
          : s.notices.failed,
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card title={s.notices.formTitle} className="mb-8">
      <form className="max-w-xl space-y-4" onSubmit={event => void submit(event)}>
        <TextField
          label={s.notices.titleLabel}
          hint={s.notices.titleHint}
          error={formError ?? undefined}
          value={title}
          disabled={submitting}
          onChange={event => { setTitle(event.target.value); setFormError(null); }}
        />
        <TextAreaField
          label={s.notices.bodyLabel}
          hint={s.notices.bodyHint}
          value={body}
          disabled={submitting}
          rows={4}
          onChange={event => setBody(event.target.value)}
        />
        <SelectField
          label={s.notices.audienceLabel}
          hint={s.notices.audienceHint}
          options={AUDIENCE_OPTIONS}
          value={kind}
          disabled={submitting}
          onChange={event => { setKind(event.target.value as NoticeAudience["kind"]); setFormError(null); }}
        />
        {kind !== "all" && (
          <TextField label={s.notices.unitId} value={unit} maxLength={64} disabled={submitting}
            onChange={event => { setUnit(event.target.value.trim()); setFormError(null); }} />
        )}
        {kind === "group" && (
          <>
            <TextField label={s.notices.groupId} value={group} maxLength={64} list="notice-pack-groups" disabled={submitting}
              onChange={event => { setGroup(event.target.value.trim()); setFormError(null); }} />
            <datalist id="notice-pack-groups">
              {pack?.groups.map(group => <option key={group.id} value={group.id} label={group.name} />)}
            </datalist>
          </>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={pinned} disabled={submitting} onChange={event => setPinned(event.target.checked)} />
          {s.notices.pinOnPublish}
        </label>
        {apiError && <p role="alert" className="text-sm text-danger">{apiError}</p>}
        {posted && <p role="status" className="text-sm text-ok">{s.notices.posted}</p>}
        <Button type="submit" loading={submitting}>{submitting ? s.notices.submitting : s.notices.submit}</Button>
      </form>
    </Card>
  );
}
