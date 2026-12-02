// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ShieldAlert } from "lucide-react";
import { Button, Card, ErrorState, SelectField, TextAreaField, TextField } from "@junctura/ui";
import { generateReference, labelOf, referencePrefix, unitGroupIds, usePack, usePackState, type PackWorkflow } from "../pack/data";
import type { PackFormField } from "../pack/types";
import { isDeskApiError, useDesk } from "./context";
import { latestDefinitionBy, type CaseDetail, type CaseOptions, type DefinitionItem } from "./data";
import { REFERENCE_PATTERN } from "../pack/data";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { deskStrings as s } from "./strings";

/**
 * Open case: start a workflow of the installed pack. Which workflows exist,
 * which groups may open them and what the open form asks all come from the
 * pack; only the reference code is the portal's own field. In same-client
 * mode (Workspace #15) the authorized options of `/api/cases/options` resolve
 * the openable workflows, the actual receiver units and the forms
 * server-side, and the case is created on `/api/cases` under the caller's
 * delegated authority.
 */

/** Renders the pack's open form fields, one controlled input per field. */
function PackOpenFields({ fields, values, onChange }: {
  fields: readonly PackFormField[];
  values: Readonly<Record<string, string>>;
  onChange: (id: string, value: string) => void;
}) {
  const unsupported = fields.filter(field => field.type === "file");
  return (
    <>
      {fields.map(field => {
        if (field.type === "file") return null;
        const common = { label: field.label, required: field.required === true, value: values[field.id] ?? "" };
        if (field.type === "text-multiline") {
          return (
            <TextAreaField key={field.id} {...common} rows={3}
              onChange={event => onChange(field.id, event.target.value)} />
          );
        }
        if (field.type === "select") {
          return (
            <SelectField key={field.id} {...common}
              options={(field.options ?? []).map(option => ({ value: option, label: option }))}
              placeholder={field.required ? undefined : "—"}
              onChange={event => onChange(field.id, event.target.value)} />
          );
        }
        return (
          <TextField key={field.id} {...common}
            type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
            onChange={event => onChange(field.id, event.target.value)} />
        );
      })}
      {unsupported.length > 0 && (
        <p className="text-xs text-muted">
          {s.openCase.unsupportedFields} {unsupported.map(field => field.label).join(", ")}
        </p>
      )}
    </>
  );
}

/** Contextual side panel for opening a case: workflow steps preview and privacy notice. */
function OpenCaseAside({ workflow }: { workflow?: PackWorkflow }) {
  const pack = usePack();
  const label = labelOf(pack);
  return (
    <aside className="space-y-4">
      <div className="flex items-start gap-3 rounded-xl border border-warn-line bg-warn-soft p-4 text-sm text-ink">
        <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warn" />
        <p className="leading-relaxed text-ink-2">{s.openCase.noSensitiveNote}</p>
      </div>
      {workflow && (
        <Card title={workflow.name}>
          {workflow.description && <p className="text-sm leading-relaxed text-ink-2">{workflow.description}</p>}
          {workflow.steps.length > 0 && (
            <ol className="mt-4 space-y-2.5 border-t border-line pt-4">
              {workflow.steps.map((step, index) => (
                <li key={step.id} className="flex items-start gap-2.5 text-sm">
                  <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand tabular-nums">
                    {index + 1}
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-ink">{step.name}</p>
                    <p className="text-xs text-muted">{label(step.role)}</p>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>
      )}
    </aside>
  );
}

export function OpenCasePage() {
  const { sameClient } = useDesk();
  return sameClient ? <SameClientOpenPage /> : <LegacyOpenPage />;
}

function LegacyOpenPage() {
  const { pack, failed } = usePackState();
  const { api, staff } = useDesk();
  const [definitions, setDefinitions] = useState<Record<string, DefinitionItem> | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = useCallback(() => {
    setLoadError(null);
    setDefinitions(null);
    return api.getJson<{ items: readonly DefinitionItem[] }>("/v1/workflows/definitions")
      .then(list => setDefinitions(latestDefinitionBy(list.items)))
      .catch(setLoadError);
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  const openable = useMemo(() => {
    if (!pack) return [];
    const groups = new Set(unitGroupIds(staff));
    return pack.workflows.filter(candidate => groups.has(candidate.open.role));
  }, [pack, staff]);

  if (loadError) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskError error={loadError} onRetry={() => void load()} />
      </DeskPage>
    );
  }
  if (failed) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <ErrorState title={s.errors.packTitle} onRetry={() => window.location.reload()}>{s.errors.pack}</ErrorState>
      </DeskPage>
    );
  }
  if (!definitions || !pack) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskLoading lines={3} />
      </DeskPage>
    );
  }
  const deployed = openable.filter(candidate => candidate.id in definitions);
  if (deployed.length === 0) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskEmpty title={s.openCase.noWorkflow} />
      </DeskPage>
    );
  }
  return <LegacyOpenForm definitions={definitions} openable={deployed} />;
}

function LegacyOpenForm({ definitions, openable }: {
  definitions: Record<string, DefinitionItem>;
  openable: readonly PackWorkflow[];
}) {
  const { api, staff } = useDesk();
  const [workflow, setWorkflow] = useState(openable[0]);
  const [reference, setReference] = useState(() => generateReference(referencePrefix(openable[0].id)));
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  // The same key on repeated clicks makes retries safe; a fresh key only on a new case.
  const idempotencyKey = useRef<string | null>(null);

  const changeWorkflow = (nextId: string) => {
    const next = openable.find(candidate => candidate.id === nextId) ?? openable[0];
    setWorkflow(next);
    setReference(generateReference(referencePrefix(next.id)));
    setValues({});
    setFormError(null);
  };

  const submit = async () => {
    if (!REFERENCE_PATTERN.test(reference)) {
      setFormError(s.openCase.referenceInvalid);
      return;
    }
    if (workflow.open.form.fields.some(field => field.required === true && !(values[field.id] ?? "").trim())) {
      setFormError(s.openCase.requiredEmpty);
      return;
    }
    setFormError(null);
    setApiError(null);
    setSubmitting(true);
    idempotencyKey.current ??= crypto.randomUUID();
    try {
      const created = await api.postJson<{ id?: string }>("/v1/workflows/executions", {
        definitionId: definitions[workflow.id].id,
        input: {
          reference,
          openedBy: staff.facility,
          ...Object.fromEntries(workflow.open.form.fields.map(field => [field.id, values[field.id] ?? ""])),
        },
      }, { idempotencyKey: idempotencyKey.current });
      if (created?.id) {
        window.location.hash = `#/ho-so/${created.id}`;
        return;
      }
      setApiError(null);
      setFormError(s.openCase.failed);
    } catch (error) {
      setApiError(error);
      setFormError(isDeskApiError(error) ? null : s.openCase.failed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <Card>
          <form
            noValidate
            className="space-y-5"
            onSubmit={event => { event.preventDefault(); void submit(); }}
          >
            <SelectField
              label={s.openCase.workflow}
              value={workflow.id}
              onChange={event => changeWorkflow(event.target.value)}
              options={openable.map(option => ({ value: option.id, label: option.name }))}
            />
            <TextField
              label={s.openCase.reference}
              hint={s.openCase.referenceHint}
              error={formError === s.openCase.referenceInvalid ? formError : undefined}
              value={reference}
              onChange={event => { setReference(event.target.value); setFormError(null); }}
              className="font-mono uppercase"
            />
            <PackOpenFields
              fields={workflow.open.form.fields}
              values={values}
              onChange={(id, value) => { setValues(current => ({ ...current, [id]: value })); setFormError(null); }}
            />
            {formError && formError !== s.openCase.referenceInvalid && (
              <p role="alert" className="text-sm font-medium text-danger">{formError}</p>
            )}
            {apiError ? <DeskError error={apiError} onRetry={() => void submit()} /> : null}
            <div className="border-t border-line pt-4">
              <Button type="submit" size="lg" loading={submitting}>{submitting ? s.openCase.submitting : s.openCase.submit}</Button>
            </div>
          </form>
        </Card>
        <OpenCaseAside workflow={workflow} />
      </div>
    </DeskPage>
  );
}

/** Same-client open case: the authorized options and receiver units come from `/api/cases/options`. */
function SameClientOpenPage() {
  const { api } = useDesk();
  const [options, setOptions] = useState<CaseOptions | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);

  const load = useCallback(() => {
    setLoadError(null);
    setOptions(null);
    return api.getJson<CaseOptions>("/api/cases/options")
      .then(setOptions)
      .catch(setLoadError);
  }, [api]);

  useEffect(() => { void load(); }, [load]);

  if (loadError) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskError error={loadError} onRetry={() => void load()} />
      </DeskPage>
    );
  }
  if (!options) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskLoading lines={3} />
      </DeskPage>
    );
  }
  if (options.workflows.length === 0) {
    return (
      <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
        <DeskEmpty title={s.openCase.noWorkflow} />
      </DeskPage>
    );
  }
  return <SameClientOpenForm options={options} />;
}

function SameClientOpenForm({ options }: { options: CaseOptions }) {
  const { api } = useDesk();
  const pack = usePack();
  const [workflow, setWorkflow] = useState(options.workflows[0]);
  const [subject, setSubject] = useState("");
  const [receiver, setReceiver] = useState<string | null>(options.workflows[0].receiverUnits[0]?.id ?? null);
  const [values, setValues] = useState<Readonly<Record<string, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  // The retry key belongs to the exact submitted payload: an unchanged draft
  // retries with its existing key, a modified draft needs a new one.
  const idempotency = useRef(new Map<string, string>());
  const inFlight = useRef(false);

  const changeWorkflow = (nextId: string) => {
    const next = options.workflows.find(candidate => candidate.id === nextId) ?? options.workflows[0];
    setWorkflow(next);
    setReceiver(next.receiverUnits[0]?.id ?? null);
    setValues({});
    setFormError(null);
  };

  const submit = async () => {
    if (inFlight.current) return;
    const description = subject.trim();
    if (!description) {
      setFormError(s.openCase.subjectRequired);
      return;
    }
    if ([...description].length > 255) {
      setFormError(s.openCase.subjectTooLong);
      return;
    }
    if (!receiver) {
      setFormError(s.openCase.receiverRequired);
      return;
    }
    if (workflow.openForm.fields.some(field => field.required === true && !(values[field.id] ?? "").trim())) {
      setFormError(s.openCase.requiredEmpty);
      return;
    }
    setFormError(null);
    setApiError(null);
    // Optional blank inputs stay out of the wire body entirely.
    const body = {
      recordType: workflow.recordType,
      receiverUnit: receiver,
      subject: description,
      input: Object.fromEntries(
        workflow.openForm.fields
          .filter(field => (values[field.id] ?? "").trim() !== "")
          .map(field => [field.id, values[field.id]]),
      ),
    };
    const payload = JSON.stringify(body);
    const key = idempotency.current.get(payload) ?? crypto.randomUUID();
    idempotency.current.set(payload, key);
    inFlight.current = true;
    setSubmitting(true);
    try {
      const created = await api.postJson<CaseDetail>("/api/cases", body, { idempotencyKey: key });
      if (created?.caseId) {
        window.location.hash = `#/ho-so/${created.caseId}`;
        return;
      }
      setApiError(null);
      setFormError(s.openCase.failed);
    } catch (error) {
      setApiError(error);
      setFormError(isDeskApiError(error) ? null : s.openCase.failed);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  };

  const packWorkflow = pack?.workflows.find(candidate => candidate.id === workflow.id);

  return (
    <DeskPage title={s.openCase.title} lead={s.openCase.lead} current="/ho-so/mo">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <Card>
          <form
            noValidate
            className="space-y-5"
            onSubmit={event => { event.preventDefault(); void submit(); }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <SelectField
                label={s.openCase.workflow}
                value={workflow.id}
                onChange={event => changeWorkflow(event.target.value)}
                options={options.workflows.map(option => ({ value: option.id, label: option.name }))}
              />
              {workflow.receiverUnits.length === 0 ? (
                <div className="flex items-end">
                  <p className="text-sm text-danger">{s.openCase.noReceiver}</p>
                </div>
              ) : (
                <SelectField
                  label={s.openCase.receiver}
                  required
                  value={receiver ?? ""}
                  onChange={event => { setReceiver(event.target.value); setFormError(null); }}
                  options={workflow.receiverUnits.map(unit => ({ value: unit.id, label: unit.name }))}
                />
              )}
            </div>
            <TextField
              label={s.openCase.subject}
              hint={s.openCase.subjectHint}
              required
              value={subject}
              onChange={event => { setSubject(event.target.value); setFormError(null); }}
            />
            <PackOpenFields
              fields={workflow.openForm.fields}
              values={values}
              onChange={(id, value) => { setValues(current => ({ ...current, [id]: value })); setFormError(null); }}
            />
            {formError && (
              <p role="alert" className="text-sm font-medium text-danger">{formError}</p>
            )}
            {apiError ? <DeskError error={apiError} onRetry={() => void submit()} /> : null}
            <div className="border-t border-line pt-4">
              <Button type="submit" size="lg" loading={submitting} disabled={workflow.receiverUnits.length === 0}>
                {submitting ? s.openCase.submitting : s.openCase.submit}
              </Button>
            </div>
          </form>
        </Card>
        <OpenCaseAside workflow={packWorkflow} />
      </div>
    </DeskPage>
  );
}
