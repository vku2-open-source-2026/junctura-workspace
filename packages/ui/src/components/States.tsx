// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { CircleAlert, Inbox, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Button } from "./Button";

function StateFrame({ icon, iconClass, title, children, action, role, className }: { icon: ReactNode; iconClass?: string; title: string; children?: ReactNode; action?: ReactNode; role?: "alert" | "status"; className?: string }) {
  return (
    <div role={role} className={cn("mx-auto flex max-w-md flex-col items-center gap-2 rounded-xl border border-dashed border-line bg-surface px-6 py-10 text-center", className)}>
      <span aria-hidden className={cn("grid size-11 place-items-center rounded-full bg-surface-2 text-muted", iconClass)}>{icon}</span>
      <h2 className="mt-1 text-base font-semibold text-ink">{title}</h2>
      {children && <p className="max-w-md text-sm text-ink-2">{children}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

/** Nothing to show yet: say what the user can do next. */
export function EmptyState({ title, children, action, className }: { title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return <StateFrame icon={<Inbox className="size-5" />} title={title} action={action} className={className}>{children}</StateFrame>;
}

/** What happened, why if known, and what to do next. Never shows technical detail. */
export function ErrorState({ title = "Có lỗi xảy ra", children, onRetry, className }: { title?: string; children?: ReactNode; onRetry?: () => void; className?: string }) {
  return (
    <StateFrame role="alert" icon={<CircleAlert className="size-5 text-danger" />} iconClass="bg-danger-soft text-danger" title={title} className={className}
      action={onRetry && <Button variant="secondary" onClick={onRetry}>Thử lại</Button>}>
      {children}
    </StateFrame>
  );
}

/** The signed-in person lacks the role, consent or access. Say who can grant it. */
export function PermissionState({ title = "Bạn chưa có quyền xem nội dung này", children, className }: { title?: string; children?: ReactNode; className?: string }) {
  return <StateFrame icon={<Lock className="size-5" />} title={title} className={className}>{children}</StateFrame>;
}

/** Placeholder blocks while data loads; announced once as "Đang tải". */
export function Skeleton({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div role="status" aria-live="polite" className={cn("space-y-3", className)}>
      <span className="sr-only">Đang tải</span>
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} aria-hidden className="h-4 animate-[jh-pulse_1.6s_ease-in-out_infinite] rounded bg-surface-2" style={{ width: `${100 - (index % 3) * 18}%` }} />
      ))}
    </div>
  );
}
