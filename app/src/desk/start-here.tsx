// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useState } from "react";
import { Button, Card } from "@junctura/ui";
import { DESK_ROUTES } from "./routes";
import { deskStrings as s } from "./strings";

const operatePath = DESK_ROUTES.find(route => route.path === "/dieu-hanh")?.children[0]?.path ?? "/dieu-hanh";
const stepLinks = ["#/lam-viec", "#/ho-so/mo", "#/lam-viec/bang-tin", `#${operatePath}`];

/** Four quick pointers for a staff member's first visit to the workspace. */
export function StartHere() {
  const [hidden, setHidden] = useState(false);
  if (hidden) return null;
  return (
    <Card title={s.today.startTitle} className="mt-4" actions={<Button variant="secondary" onClick={() => setHidden(true)}>{s.today.startHide}</Button>}>
      <p className="text-sm text-ink-2">{s.today.startLead}</p>
      <ol className="mt-4 space-y-3">
        {s.today.startSteps.map((step, index) => (
          <li key={step.title}>
            <a href={stepLinks[index]} className="block rounded-md hover:underline">
              <span className="font-semibold text-ink">{index + 1}. {step.title}</span>
              <span className="mt-0.5 block text-sm text-ink-2">{step.text}</span>
            </a>
          </li>
        ))}
      </ol>
    </Card>
  );
}
