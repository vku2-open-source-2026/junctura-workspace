// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { History } from "lucide-react";
import type { JSX } from "react";
import { cn } from "../lib/cn";

export function isProvenanceConfig(value: unknown): value is { consoleUrl: string; ownerAppId: string } {
  if (!value || typeof value !== "object") return false;
  const { consoleUrl, ownerAppId } = value as Record<string, unknown>;
  if (typeof consoleUrl !== "string" || typeof ownerAppId !== "string") return false;
  const base = consoleUrl.trim();
  return /^https?:\/\//i.test(base) && URL.canParse(base)
    && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(ownerAppId);
}

/** Drops trailing "/" characters with a linear scan (a `/\/+$/` regex backtracks quadratically on long runs). */
function withoutTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

type ProvenanceTarget = {
  consoleUrl?: string | null;
  ownerAppId?: string | null;
  collection: string;
};

export function provenanceHref({ consoleUrl, ownerAppId, collection, id }: ProvenanceTarget & { id: string }): string | null {
  const config = { consoleUrl, ownerAppId };
  if (!isProvenanceConfig(config) || !/^[a-z][a-z0-9_-]{0,62}$/.test(collection) || !id) return null;

  const params = new URLSearchParams({ ownerAppId: config.ownerAppId, collection, id });
  const consoleBase = withoutTrailingSlashes(config.consoleUrl.trim().split(/[?#]/, 1)[0]!);
  return `${consoleBase}/#/lineage?${params}`;
}

export function ProvenanceLink({ consoleUrl, ownerAppId, collection, recordId, className }: ProvenanceTarget & {
  recordId: string;
  className?: string;
}): JSX.Element | null {
  const href = provenanceHref({ consoleUrl, ownerAppId, collection, id: recordId });
  if (href === null) return null;

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`Xem nguồn gốc của ${recordId}`}
      className={cn(
        "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border border-control bg-surface px-2.5 text-xs font-medium text-ink shadow-[0_1px_2px_0_rgb(23_47_61_/_0.04)] transition-colors hover:border-ink-2 hover:bg-surface-2 focus-visible:outline-2",
        className,
      )}
    >
      <History aria-hidden className="size-3.5" />
      Xem nguồn gốc
    </a>
  );
}
