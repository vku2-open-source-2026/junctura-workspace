// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button, Card } from "@junctura/ui";
import { DESK_ROUTES } from "./routes";
import { deskStrings as s } from "./strings";

const operatePath = DESK_ROUTES.find(route => route.path === "/dieu-hanh")?.children[0]?.path ?? "/dieu-hanh";
const stepLinks = ["#/lam-viec", "#/ho-so/mo", "#/lam-viec/bang-tin", `#${operatePath}`];

function readHidden(storageKey?: string): boolean {
  if (!storageKey) return false;
  try {
    return localStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

/** Quick pointers for a staff member's first visit, filtered to routes they can use. */
export function StartHere({ canOpen = true, canOperate = true, storageKey }: {
  canOpen?: boolean;
  canOperate?: boolean;
  storageKey?: string;
} = {}) {
  const [hidden, setHidden] = useState(() => readHidden(storageKey));
  const setVisibility = (hidden: boolean) => {
    setHidden(hidden);
    if (!storageKey) return;
    try {
      if (hidden) localStorage.setItem(storageKey, "1");
      else localStorage.removeItem(storageKey);
    } catch { /* ignore storage restrictions */ }
  };
  if (hidden) {
    return <Button className="mt-5" variant="ghost" onClick={() => setVisibility(false)}>{s.today.startShow}</Button>;
  }

  const steps = s.today.startSteps
    .map((step, index) => ({ ...step, href: stepLinks[index], key: index }))
    .filter(step => (step.key !== 1 || canOpen) && (step.key !== 3 || canOperate));

  return (
    <Card
      title={s.today.startTitle}
      className="mt-5"
      actions={<Button variant="ghost" onClick={() => setVisibility(true)}>{s.today.startHide}</Button>}
    >
      <p className="text-sm text-ink-2">
        {steps.length === s.today.startSteps.length ? s.today.startLead : s.today.startLeadFiltered}
      </p>
      <ol className={steps.length === 3 ? "mt-4 grid gap-3 lg:grid-cols-3" : "mt-4 grid gap-3 sm:grid-cols-2"}>
        {steps.map((step, index) => (
          <li key={step.title}>
            <a
              href={step.href}
              className="group flex h-full items-start justify-between gap-3 rounded-lg border border-line bg-surface-2/50 p-3.5 transition-colors hover:border-brand/50 hover:bg-brand-soft/40"
            >
              <div className="min-w-0">
                <span className="block text-sm font-semibold text-ink group-hover:text-brand">{index + 1}. {step.title}</span>
                <span className="mt-1 block text-xs leading-relaxed text-ink-2">{step.text}</span>
              </div>
              <ArrowRight aria-hidden className="mt-0.5 size-4 shrink-0 text-muted transition-transform group-hover:translate-x-0.5 group-hover:text-brand" />
            </a>
          </li>
        ))}
      </ol>
    </Card>
  );
}
