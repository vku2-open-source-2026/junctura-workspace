// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, Tabs, TextAreaField, TextField, formatDateTime } from "@junctura/ui";
import type { AccessEntry, AccessPage, CapabilityAccessEntry, ConsentList, ConsentState, PersonalConsent } from "./data";
import { useDesk } from "./context";
import { labelOf, usePack } from "../pack/data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CAPABILITY = /^urn:junctura:capability:[0-9a-f-]{36}:[a-z][a-z0-9-]{0,62}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const PURPOSE = /^[a-z][a-z0-9_]{1,62}$/;
const PAGE_SIZE = 50;
type PersonalTab = "consents" | "access";
type RecipientKind = "app" | "unit";

const consentTone = (state: ConsentState): "ok" | "warn" | "neutral" =>
  state === "active" ? "ok" : state === "expired" ? "warn" : "neutral";

const consentStateLabel = (state: ConsentState): string =>
  state === "active" ? s.personal.consent.stateActive
    : state === "expired" ? s.personal.consent.stateExpired
      : s.personal.consent.stateRevoked;

const outcomeLabel = (outcome: "success" | "denied" | "failed"): string =>
  outcome === "success" ? s.personal.access.outcomeSuccess
    : outcome === "denied" ? s.personal.access.outcomeDenied
      : s.personal.access.outcomeFailed;

const reviewLabel = (review: string | null): string | null =>
  review === "pending" ? s.personal.access.reviewPending
    : review === "justified" ? s.personal.access.reviewJustified
      : review === "unjustified" ? s.personal.access.reviewUnjustified
        : null;

const appName = (app: { appId: string; displayName: string | null }): string => app.displayName ?? app.appId;

/**
 * H · Cổng cá nhân: the signed-in account's own DX-OS `/v1/me/*` rights. Each
 * tab reads the core on every visit; a grant, revocation or flag is followed
 * by a fresh read, so the screen always shows the stored state.
 */
export function PersonalPage() {
  const [tab, setTab] = useState<PersonalTab>("consents");
  return (
    <DeskPage title={s.personal.title} lead={s.personal.lead} current="/lam-viec/ca-nhan">
      <Tabs
        items={[
          { id: "consents", label: s.personal.tabs.consents },
          { id: "access", label: s.personal.tabs.access },
        ]}
        value={tab}
        onChange={id => setTab(id as PersonalTab)}
        label={s.personal.title}
      />
      <div className="mt-6">
        {tab === "consents" ? <ConsentPanel /> : <AccessPanel />}
      </div>
    </DeskPage>
  );
}

/** The caller's consents: current state, a revoke control and a grant form. */
function ConsentPanel() {
  const { api } = useDesk();
  const label = labelOf(usePack());
  const [consents, setConsents] = useState<readonly PersonalConsent[] | null>(null);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);

  const load = useCallback(() => {
    const id = ++request.current;
    setError(null);
    return api.getJson<ConsentList>("/api/me/consents")
      .then(page => {
        if (id !== request.current) return;
        if (!Array.isArray(page?.consents)) throw new Error("invalid consent page");
        setConsents(page.consents);
      })
      .catch(loadError => {
        if (id === request.current) setError(loadError);
      });
  }, [api]);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  return (
    <div className="space-y-8">
      <ConsentForm onGranted={() => void load()} />
      {error ? (
        <DeskError error={error} onRetry={() => void load()} forbidden={s.personal.consent.forbidden} />
      ) : consents === null ? (
        <DeskLoading lines={3} />
      ) : consents.length === 0 ? (
        <DeskEmpty title={s.personal.consent.empty} />
      ) : (
        <Card title={s.personal.consent.title}>
          <p className="-mt-2 mb-4 text-sm text-ink-2">{s.personal.consent.lead}</p>
          <ul className="divide-y divide-line">
            {consents.map(consent => (
              <li key={consent.consentId} className="py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h3 className="min-w-0 break-all text-base font-semibold">
                    {consent.capabilityTitle ?? consent.capabilityId}
                  </h3>
                  <Badge tone={consentTone(consent.state)}>{consentStateLabel(consent.state)}</Badge>
                </div>
                <p className="mt-1 text-sm text-ink-2">
                  {consent.consumer
                    ? `${s.personal.consent.consumerApp}: ${appName(consent.consumer)}`
                    : `${s.personal.consent.consumerUnit}: ${label(consent.recipientUnit ?? "")}`}
                </p>
                <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs text-muted sm:grid-cols-2">
                  <div><dt className="inline font-medium">{s.personal.consent.purposes}: </dt><dd className="inline">{consent.purposes.join(", ")}</dd></div>
                  <div><dt className="inline font-medium">{s.personal.consent.created}: </dt><dd className="inline">{formatDateTime(consent.createdAt)}</dd></div>
                  <div><dt className="inline font-medium">{s.personal.consent.expires}: </dt><dd className="inline">{formatDateTime(consent.expiresAt)}</dd></div>
                  {consent.revokedAt && <div><dt className="inline font-medium">{s.personal.consent.revoked}: </dt><dd className="inline">{formatDateTime(consent.revokedAt)}</dd></div>}
                </dl>
                {consent.state === "active" && <RevokeButton consent={consent} onRevoked={() => void load()} />}
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

/** Revokes one active consent; the subsequent read shows the state the core stored. */
function RevokeButton({ consent, onRevoked }: { consent: PersonalConsent; onRevoked: () => void }) {
  const { api } = useDesk();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const revoke = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.postJson(`/api/me/consents/${consent.consentId}/revoke`, {});
      onRevoked();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3">
      <Button variant="secondary" loading={busy} onClick={() => void revoke()}>
        {busy ? s.personal.consent.revoking : s.personal.consent.revoke}
      </Button>
      {failed && <p role="alert" className="mt-1 text-sm text-danger">{s.personal.consent.revokeFailed}</p>}
    </div>
  );
}

/** The grant form; the core resolves the subject from the session's own bearer. */
function ConsentForm({ onGranted }: { onGranted: () => void }) {
  const { api } = useDesk();
  const [kind, setKind] = useState<RecipientKind>("app");
  const [capabilityId, setCapabilityId] = useState("");
  const [appId, setAppId] = useState("");
  const [unit, setUnit] = useState("");
  const [purposes, setPurposes] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [granted, setGranted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const pending = useRef<{ input: string; key: string } | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setApiError(null);
    setGranted(false);
    const list = purposes.split(",").map(value => value.trim()).filter(Boolean);
    const expiry = new Date(expiresAt);
    if (!CAPABILITY.test(capabilityId.trim()) || (kind === "app" ? !UUID.test(appId.trim()) : !UNIT.test(unit.trim()))
      || list.length < 1 || list.length > 8 || new Set(list).size !== list.length
      || !list.every(value => PURPOSE.test(value))
      || !expiresAt || Number.isNaN(expiry.getTime()) || expiry.getTime() <= Date.now()) {
      setFormError(s.personal.consent.invalid);
      return;
    }
    setFormError(null);
    setSubmitting(true);
    const payload = {
      capabilityId: capabilityId.trim(),
      purposes: list,
      expiresAt: expiry.toISOString(),
      ...(kind === "app" ? { consumerAppId: appId.trim() } : { recipientUnit: unit.trim() }),
    };
    const input = JSON.stringify(payload);
    try {
      if (pending.current?.input !== input) pending.current = { input, key: crypto.randomUUID() };
      await api.postJson("/api/me/consents", payload, { idempotencyKey: pending.current.key });
      pending.current = null;
      setCapabilityId("");
      setAppId("");
      setUnit("");
      setPurposes("");
      setExpiresAt("");
      setGranted(true);
      onGranted();
    } catch {
      setApiError(s.personal.consent.failed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card title={s.personal.consent.formTitle}>
      <form className="max-w-xl space-y-4" onSubmit={event => void submit(event)}>
        <p className="-mt-2 text-sm text-ink-2">{s.personal.consent.formLead}</p>
        <TextField
          label={s.personal.consent.capabilityLabel}
          hint={s.personal.consent.capabilityHint}
          value={capabilityId}
          disabled={submitting}
          onChange={event => { setCapabilityId(event.target.value); setFormError(null); }}
        />
        <SelectField
          label={s.personal.consent.recipientLabel}
          options={[
            { value: "app", label: s.personal.consent.recipientApp },
            { value: "unit", label: s.personal.consent.recipientUnit },
          ]}
          value={kind}
          disabled={submitting}
          onChange={event => { setKind(event.target.value as RecipientKind); setFormError(null); }}
        />
        {kind === "app" ? (
          <TextField
            label={s.personal.consent.appLabel}
            hint={s.personal.consent.appHint}
            value={appId}
            disabled={submitting}
            onChange={event => { setAppId(event.target.value); setFormError(null); }}
          />
        ) : (
          <TextField
            label={s.personal.consent.unitLabel}
            hint={s.personal.consent.unitHint}
            value={unit}
            disabled={submitting}
            onChange={event => { setUnit(event.target.value); setFormError(null); }}
          />
        )}
        <TextField
          label={s.personal.consent.purposesLabel}
          hint={s.personal.consent.purposesHint}
          value={purposes}
          disabled={submitting}
          onChange={event => { setPurposes(event.target.value); setFormError(null); }}
        />
        <TextField
          label={s.personal.consent.expiresLabel}
          hint={s.personal.consent.expiresHint}
          type="datetime-local"
          value={expiresAt}
          disabled={submitting}
          onChange={event => { setExpiresAt(event.target.value); setFormError(null); }}
        />
        {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}
        {apiError && <p role="alert" className="text-sm text-danger">{apiError}</p>}
        {granted && <p role="status" className="text-sm text-ok">{s.personal.consent.createdDone}</p>}
        <Button type="submit" loading={submitting}>{submitting ? s.personal.consent.submitting : s.personal.consent.submit}</Button>
      </form>
    </Card>
  );
}

/** The caller's merged access history, with flagging and emergency feedback. */
function AccessPanel() {
  const { api } = useDesk();
  const label = labelOf(usePack());
  const [entries, setEntries] = useState<readonly AccessEntry[] | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const request = useRef(0);

  const load = useCallback((cursor?: string) => {
    const id = ++request.current;
    setError(null);
    setLoadingMore(Boolean(cursor));
    if (!cursor) setNextCursor(null);
    const query = new URLSearchParams({ limit: String(PAGE_SIZE) });
    if (cursor) query.set("cursor", cursor);
    return api.getJson<AccessPage>(`/api/me/data-access?${query}`)
      .then(page => {
        if (id !== request.current) return;
        if (!Array.isArray(page?.entries)) throw new Error("invalid access page");
        setEntries(current => cursor && current ? [...current, ...page.entries] : page.entries);
        setNextCursor(page.nextCursor ?? null);
      })
      .catch(loadError => {
        if (id === request.current) setError(loadError);
      })
      .finally(() => {
        if (id === request.current) setLoadingMore(false);
      });
  }, [api]);

  useEffect(() => {
    void load();
    return () => { request.current += 1; };
  }, [load]);

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{s.personal.access.title}</h2>
          <p className="mt-1 max-w-2xl text-sm text-ink-2">{s.personal.access.lead}</p>
        </div>
        <Button variant="secondary" onClick={() => void load()}>{s.personal.access.refresh}</Button>
      </div>
      {error ? (
        <div className="mt-6"><DeskError error={error} onRetry={() => void load()} forbidden={s.personal.access.forbidden} /></div>
      ) : entries === null ? (
        <div className="mt-6"><DeskLoading lines={4} /></div>
      ) : entries.length === 0 ? (
        <div className="mt-6"><DeskEmpty title={s.personal.access.empty} /></div>
      ) : (
        <ul className="mt-6 divide-y divide-line rounded-lg border border-line bg-surface shadow-card">
          {entries.map(entry => (
            <li key={entry.accessId} className="px-5 py-4">
              <AccessEntryView entry={entry} label={label} onChanged={() => void load()} />
            </li>
          ))}
        </ul>
      )}
      {!error && nextCursor && (
        <p className="mt-4">
          <Button variant="secondary" loading={loadingMore} onClick={() => void load(nextCursor)}>
            {loadingMore ? s.personal.access.loadingMore : s.personal.access.loadMore}
          </Button>
        </p>
      )}
    </div>
  );
}

/** One access entry: who read, why, its flags and the subject's controls. */
function AccessEntryView({
  entry,
  label,
  onChanged,
}: {
  entry: AccessEntry;
  label: (id: string) => string;
  onChanged: () => void;
}) {
  const emergency = entry.source === "capability" && (entry.emergency || entry.exceptionalAccess === true);
  const review = entry.source === "capability" ? reviewLabel(entry.review) : null;
  return (
    <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold">
          <Badge tone={entry.source === "capability" ? "brand" : "neutral"}>
            {entry.source === "capability" ? s.personal.access.sourceCapability : s.personal.access.sourceApplication}
          </Badge>
          {entry.source === "capability" ? entry.capability.title ?? entry.capability.capabilityId : appName(entry.app)}
        </h3>
        <p className="text-xs text-muted">{formatDateTime(entry.accessedAt)}</p>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {emergency && <Badge tone="warn">{s.personal.access.emergency}</Badge>}
        {review && <Badge tone={entry.source === "capability" && entry.review === "unjustified" ? "danger" : "neutral"}>{review}</Badge>}
        {entry.flaggedAt && <Badge tone="danger">{s.personal.access.flagged}</Badge>}
      </div>
      <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs text-muted sm:grid-cols-2">
        {entry.source === "capability" ? (
          <>
            <div><dt className="inline font-medium">{s.personal.access.consumer}: </dt><dd className="inline">{appName(entry.consumer)}</dd></div>
            <div><dt className="inline font-medium">{s.personal.access.provider}: </dt><dd className="inline">{appName(entry.provider)}</dd></div>
            <div><dt className="inline font-medium">{s.personal.access.capability}: </dt><dd className="inline break-all">{entry.capability.title ?? entry.capability.capabilityId}</dd></div>
            <div><dt className="inline font-medium">{s.personal.access.state}: </dt><dd className="inline">{entry.state}</dd></div>
          </>
        ) : (
          <>
            <div><dt className="inline font-medium">{s.personal.access.app}: </dt><dd className="inline">{appName(entry.app)}</dd></div>
            <div><dt className="inline font-medium">{s.personal.access.action}: </dt><dd className="inline">{entry.action}</dd></div>
            <div><dt className="inline font-medium">{s.personal.access.outcome}: </dt><dd className="inline">{outcomeLabel(entry.outcome)}</dd></div>
            {entry.reader && <div><dt className="inline font-medium">{s.personal.access.reader}: </dt><dd className="inline">{entry.reader}</dd></div>}
            {entry.unit && <div><dt className="inline font-medium">{s.personal.access.unit}: </dt><dd className="inline">{label(entry.unit)}</dd></div>}
          </>
        )}
        <div><dt className="inline font-medium">{s.personal.access.purpose}: </dt><dd className="inline">{entry.purpose}</dd></div>
      </dl>
      {entry.flaggedAt === null && <FlagButton entry={entry} onFlagged={onChanged} />}
      {entry.source === "capability" && emergency && <EmergencyFeedback entry={entry} />}
    </>
  );
}

/** Marks one visible entry as suspicious; the following read shows the stored flag. */
function FlagButton({ entry, onFlagged }: { entry: AccessEntry; onFlagged: () => void }) {
  const { api } = useDesk();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const flag = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await api.postJson(`/api/me/data-access/${entry.accessId}/flag`, { reason: "unrecognized" });
      onFlagged();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3">
      <Button variant="ghost" loading={busy} onClick={() => void flag()}>
        {busy ? s.personal.access.flagging : s.personal.access.flag}
      </Button>
      {failed && <p role="alert" className="mt-1 text-sm text-danger">{s.personal.access.flagFailed}</p>}
    </div>
  );
}

/** The subject's feedback on one break-glass access; the core binds it to the subject. */
function EmergencyFeedback({ entry }: { entry: CapabilityAccessEntry }) {
  const { api } = useDesk();
  const [decision, setDecision] = useState("unrecognized");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sent, setSent] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailed(false);
    setSent(false);
    setBusy(true);
    try {
      await api.postJson(
        `/api/me/emergency-accesses/${entry.executionId}/feedback`,
        { decision, ...(message.trim() ? { message: message.trim() } : {}) },
      );
      setSent(true);
      setMessage("");
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="mt-4 max-w-xl space-y-3 border-t border-line pt-4" onSubmit={event => void submit(event)}>
      <h4 className="text-sm font-semibold">{s.personal.access.feedbackTitle}</h4>
      <SelectField
        label={s.personal.access.feedbackDecision}
        options={[
          { value: "recognized", label: s.personal.access.feedbackRecognized },
          { value: "unrecognized", label: s.personal.access.feedbackUnrecognized },
          { value: "other", label: s.personal.access.feedbackOther },
        ]}
        value={decision}
        disabled={busy}
        onChange={event => { setDecision(event.target.value); setSent(false); }}
      />
      <TextAreaField
        label={s.personal.access.feedbackMessage}
        hint={s.personal.access.feedbackMessageHint}
        value={message}
        rows={2}
        maxLength={500}
        disabled={busy}
        onChange={event => { setMessage(event.target.value); setSent(false); }}
      />
      {failed && <p role="alert" className="text-sm text-danger">{s.personal.access.feedbackFailed}</p>}
      {sent && <p role="status" className="text-sm text-ok">{s.personal.access.feedbackDone}</p>}
      <Button type="submit" loading={busy}>
        {busy ? s.personal.access.feedbackSubmitting : s.personal.access.feedbackSubmit}
      </Button>
    </form>
  );
}
