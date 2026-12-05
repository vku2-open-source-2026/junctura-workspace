// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Card, ConfirmDialog, formatDateTime, SelectField, TextAreaField } from "@junctura/ui";
import { useDesk, useLabel, isDeskApiError, type DeskApi } from "../context";
import { DeskPage } from "../layout";
import { DeskError, DeskLoading } from "../states";
import { dataStrings as d } from "./strings";
import {
  accessReviewDecisionPath,
  accessReviewPath,
  withSavedConclusion,
  type ExceptionalAccessReview,
  type ExceptionalAccessReviewPage,
  type ExceptionalAccessReviewResult,
} from "./logic";

const STATE_TONES: Readonly<Record<ExceptionalAccessReview["state"], "ok" | "danger" | "warn">> = {
  pending: "warn",
  valid: "ok",
  invalid: "danger",
};

const stateLabel = (state: ExceptionalAccessReview["state"]): string =>
  state === "pending" ? d.review.statePending : state === "valid" ? d.review.stateValid : d.review.stateInvalid;

const UUID = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/i;

function ReviewReference({ value, label }: { value: string; label: string }) {
  const [copyLabel, setCopyLabel] = useState<string>(d.review.copy);
  const id = value.match(UUID)?.[0];
  if (!id) return <>{value}</>;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyLabel(d.review.copied);
    } catch {
      setCopyLabel(d.review.copyFailed);
    }
  };

  return (
    <span className="inline-flex items-center gap-2 rounded-md border border-line bg-surface-2 px-2 text-xs">
      <span className="font-mono">{id.slice(0, 8)}…{id.slice(-4)}</span>
      <button type="button" onClick={() => void copy()} className="min-h-8 cursor-pointer rounded font-medium text-brand hover:underline"
        aria-label={`${copyLabel} ${label.toLocaleLowerCase("vi")}`}>{copyLabel}</button>
    </span>
  );
}

/** The pending conclusion form of one access; the server owns the decision trace. */
function ReviewForm({ item, api, onSaved }: {
  item: ExceptionalAccessReview;
  api: DeskApi;
  onSaved: (result: ExceptionalAccessReviewResult) => void;
}) {
  const [decision, setDecision] = useState<"" | "valid" | "invalid">("");
  const [reason, setReason] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [confirmation, setConfirmation] = useState<{ decision: "valid" | "invalid"; reason: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = reason.trim();
    if (!decision || [...text].length < 1 || [...text].length > 500) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setError(null);
    setConfirmation({ decision, reason: text });
  };

  const save = async () => {
    if (!confirmation || submitting) return;
    setSubmitting(true);
    try {
      const result = await api.postJson<ExceptionalAccessReviewResult>(
        accessReviewDecisionPath(item.executionId),
        confirmation,
      );
      if (!result || result.executionId !== item.executionId) throw new Error("review_receipt_invalid");
      onSaved(result);
    } catch (failure) {
      setError(failure);
    } finally {
      setConfirmation(null);
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-2">
      <SelectField
        label={d.review.decisionLabel}
        placeholder={d.review.decisionPlaceholder}
        required
        value={decision}
        onChange={event => {
          const value = event.target.value;
          setDecision(value === "valid" || value === "invalid" ? value : "");
        }}
        options={[
          { value: "valid", label: d.review.decisionValid },
          { value: "invalid", label: d.review.decisionInvalid },
        ]}
      />
      <TextAreaField
        label={d.review.reasonLabel}
        hint={d.review.reasonHint}
        value={reason}
        rows={2}
        maxLength={500}
        onChange={event => setReason(event.target.value)}
      />
      <div className="flex items-end gap-2 sm:col-span-2">
        <Button type="submit" loading={submitting}>{submitting ? d.review.submitting : d.review.submit}</Button>
      </div>
      {invalid && <p role="alert" className="text-sm font-medium text-danger sm:col-span-2">{d.review.invalid}</p>}
      {error != null && (
        <p role="alert" className="text-sm font-medium text-danger sm:col-span-2">
          {isDeskApiError(error) && error.status === 409
            ? d.review.conflict
            : isDeskApiError(error) && error.status === 403 ? d.review.forbidden : d.review.failed}
        </p>
      )}
      <ConfirmDialog open={confirmation !== null} title={d.review.confirmTitle}
        description={confirmation && <>
          <p>{d.review.confirmDescription} <strong>{stateLabel(confirmation.decision)}</strong></p>
          <p className="mt-2 break-words">{confirmation.reason}</p>
        </>}
        confirmLabel={d.review.confirmSubmit} loading={submitting}
        onConfirm={() => void save()} onCancel={() => setConfirmation(null)} />
    </form>
  );
}

/** One review task: the access facts, its justification and the saved conclusion. */
function ReviewCard({ item, api, onSaved }: {
  item: ExceptionalAccessReview;
  api: DeskApi;
  onSaved: (result: ExceptionalAccessReviewResult) => void;
}) {
  const label = useLabel();
  const reviewer = item.reviewer;
  const reviewerUnit = reviewer ? label(reviewer.unit, "unit") : "";
  return (
    <Card
      title={formatDateTime(item.accessedAt)}
      actions={<Badge tone={STATE_TONES[item.state]}>{stateLabel(item.state)}</Badge>}
      className="mt-4"
    >
      <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
        <dt className="text-muted">{d.review.columnExecution}</dt>
        <dd><ReviewReference value={item.executionId} label={d.review.columnExecution} /></dd>
        <dt className="text-muted">{d.review.columnActor}</dt>
        <dd><ReviewReference value={item.actor} label={d.review.columnActor} /></dd>
        <dt className="text-muted">{d.review.columnSubject}</dt>
        <dd><ReviewReference value={item.subjectId} label={d.review.columnSubject} /></dd>
        <dt className="text-muted">{d.review.columnCapability}</dt>
        <dd className="break-all"><ReviewReference value={item.capabilityId} label={d.review.columnCapability} /></dd>
        <dt className="text-muted">{d.review.columnJustification}</dt>
        <dd>{item.justification}</dd>
        {item.state !== "pending" && (
          <>
            <dt className="text-muted">{d.review.columnConclusion}</dt>
            <dd>
              {item.reason ?? d.review.reviewerUnknown}
              {item.reviewedAt && <span className="ml-2 text-xs text-muted">{formatDateTime(item.reviewedAt)}</span>}
            </dd>
            <dt className="text-muted">{d.review.columnReviewer}</dt>
            <dd>{reviewer ? <>
              {reviewer.displayName && reviewer.displayName !== reviewer.subject && <>
                <ReviewReference value={reviewer.displayName} label={d.review.columnReviewer} />{" · "}
              </>}
              <ReviewReference value={reviewer.subject} label={d.review.columnReviewer} />
              {reviewerUnit && <> · {reviewerUnit}</>}
            </> : d.review.reviewerUnknown}</dd>
          </>
        )}
      </dl>
      {item.state === "pending" && <ReviewForm item={item} api={api} onSaved={onSaved} />}
    </Card>
  );
}

/**
 * D · Hậu kiểm truy cập: the managing unit reads the DX-OS exceptional-access
 * review queue with the reviewer's own bearer, sees the justification and any
 * saved conclusion, and records a valid/invalid decision with a reason. The
 * core keeps the reviewer-group check and seals the decision in its audit
 * chain; a caller outside the role or the selected unit sees a refusal.
 */
export function AccessReviewPage() {
  const label = useLabel();
  const { api } = useDesk();
  const [page, setPage] = useState<ExceptionalAccessReviewPage | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSaved(null);
    try {
      const value = await api.getJson<ExceptionalAccessReviewPage>(accessReviewPath());
      if (!value || typeof value.unit !== "string" || !Array.isArray(value.items)) {
        throw new Error("review_page_invalid");
      }
      setPage(value);
    } catch (failure) {
      setPage(null);
      setError(failure);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const onSaved = (result: ExceptionalAccessReviewResult) => {
    setPage(current => current ? { ...current, items: withSavedConclusion(current.items, result) } : current);
    setSaved(result.executionId);
  };

  const forbidden = isDeskApiError(error) && error.status === 403;

  return (
    <DeskPage title={d.review.title} lead={d.review.lead} current="/dieu-hanh/hau-kiem">
      <p className="text-xs text-muted">{d.review.sourceNote}</p>

      {forbidden ? (
        <Card title={d.review.forbiddenTitle} className="mt-6">
          <p className="text-sm text-ink-2">{d.review.forbidden}</p>
        </Card>
      ) : error != null ? (
        <DeskError error={error} onRetry={() => void load()} />
      ) : page === null ? (
        <DeskLoading lines={4} />
      ) : (
        <>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-ink-2">
              {[label(page.unit, "unit"), String(page.items.length)].filter(Boolean).join(" · ")}
            </p>
            <Button variant="secondary" loading={loading} onClick={() => void load()}>
              {loading ? d.review.loading : d.review.refresh}
            </Button>
          </div>
          {saved && <p role="status" className="mt-2 text-sm font-medium text-ok">{d.review.saved}</p>}
          {page.items.length === 0 ? (
            <p className="mt-4 text-sm text-ink-2">{d.review.empty}</p>
          ) : (
            page.items.map(item => (
              <ReviewCard key={item.taskId} item={item} api={api} onSaved={onSaved} />
            ))
          )}
        </>
      )}
    </DeskPage>
  );
}
