// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useState, type FormEvent } from "react";
import { BookOpenCheck, Send } from "lucide-react";
import { Badge, Button, Card, TextAreaField } from "@junctura/ui";
import { useDesk, isDeskApiError } from "./context";
import type { AssistantAnswer } from "./data";
import { DeskPage } from "./layout";
import { deskStrings as s } from "./strings";

const MAX_QUESTION = 256;

const errorText = (error: unknown): string => {
  if (isDeskApiError(error)) {
    if (error.status === 403) return s.assistant.refused;
    if (error.status === 404 || error.code === "feature_disabled") return s.errors.notFound;
    if (error.status === 503) return s.assistant.unavailable;
  }
  return s.assistant.failed;
};

/** H · Trợ lý hỏi đáp: opt-in answers over the notices and documents the caller may read, always with sources. */
export function AssistantPage() {
  const { api } = useDesk();
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<AssistantAnswer | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [asking, setAsking] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const text = question.trim();
    if (!text || asking) return;
    setAsking(true);
    setError(null);
    setAnswer(null);
    api.postJson<AssistantAnswer>("/api/assistant/ask", { question: text })
      .then(result => {
        if (!result || typeof result.answer !== "string" || !Array.isArray(result.sources)) throw new Error("invalid assistant answer");
        setAnswer(result);
      })
      .catch(setError)
      .finally(() => setAsking(false));
  };

  const count = [...question].length;

  return (
    <DeskPage title={s.assistant.title} lead={s.assistant.lead} current="/lam-viec/tro-ly">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
        <div className="space-y-5">
          <Card>
            <form className="space-y-4" onSubmit={submit}>
              <TextAreaField
                label={s.assistant.label}
                hint={s.assistant.hint}
                placeholder={s.assistant.placeholder}
                value={question}
                maxLength={MAX_QUESTION}
                rows={4}
                onChange={event => setQuestion(event.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <span className="text-xs text-muted tabular-nums">{count}/{MAX_QUESTION}</span>
                <Button type="submit" loading={asking} disabled={!question.trim()} icon={<Send aria-hidden className="size-4" />}>
                  {asking ? s.assistant.asking : s.assistant.submit}
                </Button>
              </div>
            </form>
          </Card>

          {error ? (
            <p role="alert" className="rounded-xl border border-danger-line bg-danger-soft px-4 py-3 text-sm font-medium text-danger">
              {errorText(error)}
            </p>
          ) : null}

          {answer ? (
            <section aria-live="polite" className="rounded-xl border border-line bg-surface p-5 shadow-card">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">{s.assistant.answerTitle}</h2>
              <p className="mt-2.5 whitespace-pre-wrap text-sm leading-relaxed text-ink">{answer.answer}</p>
              <h3 className="mt-5 border-t border-line pt-4 text-xs font-semibold uppercase tracking-wider text-muted">{s.assistant.sourcesTitle}</h3>
              {answer.sources.length === 0 ? (
                <p className="mt-2 text-sm text-ink-2">{s.assistant.noSources}</p>
              ) : (
                <ul className="mt-2.5 divide-y divide-line rounded-lg border border-line">
                  {answer.sources.map(source => (
                    <li key={`${source.kind}:${source.id}`}>
                      <a href={source.url} className="flex flex-wrap items-center gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-surface-2">
                        <Badge tone={source.kind === "notice" ? "neutral" : "ok"}>{s.search.types[source.kind]}</Badge>
                        <span className="min-w-0 break-all text-sm font-medium text-ink">{source.title}</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>

        <aside className="rounded-xl border border-line bg-surface p-4 shadow-card">
          <div className="flex items-start gap-3">
            <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
              <BookOpenCheck className="size-4" />
            </span>
            <div className="min-w-0 space-y-1.5 text-sm">
              <h2 className="font-semibold text-ink">{s.assistant.sourcesTitle}</h2>
              <p className="text-xs leading-relaxed text-ink-2">{s.assistant.hint}</p>
            </div>
          </div>
        </aside>
      </div>
    </DeskPage>
  );
}
