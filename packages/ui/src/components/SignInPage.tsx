// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { ArrowLeft, ShieldCheck, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { TONE_BOX } from "./Badge";
import { Button } from "./Button";
import { cn } from "../lib/cn";
import { PublicControls } from "./DisplayPrefs";
import { JuncturaMark } from "./JuncturaMark";
import { SkipLink } from "./Safety";

export interface SignInPageProps {
  product: string;
  title?: string;
  subtitle?: string;
  signInLabel?: string;
  onSignIn: () => void;
  /** Back to the landing page. */
  onBack?: () => void;
  /** Why the last attempt failed, or that the session ended. */
  message?: string;
  /** Short text under the button, e.g. which unit and which accounts can sign in. */
  note?: ReactNode;
}

/** Sign-in card on the Junctura pattern background, same layout as Junctura Console. Credentials are entered on the Junctura identity page. */
export function SignInPage({ product, title = "Đăng nhập", subtitle, signInLabel = "Đăng nhập với Junctura", onSignIn, onBack, message, note }: SignInPageProps) {
  const banner = message && (
    <div role="alert" className={cn("flex items-start gap-3 rounded-lg border px-4 py-3", TONE_BOX.warn)}>
      <TriangleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold uppercase tracking-wide">Cảnh báo</p>
        <p className="font-semibold text-ink">{message}</p>
      </div>
    </div>
  );
  return (
    <div className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-app px-4 py-8 text-ink">
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <svg className="absolute inset-0 size-full text-brand/10">
          <defs>
            <pattern id="jh-signin-pattern" width="56" height="56" patternUnits="userSpaceOnUse" patternTransform="rotate(18)">
              <circle cx="2" cy="2" r="1.4" fill="currentColor" />
              <path d="M0 28h56M28 0v56" stroke="currentColor" strokeWidth="0.35" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#jh-signin-pattern)" />
        </svg>
        <div className="absolute -left-24 top-1/4 size-72 rounded-full bg-ok/10 blur-3xl" />
        <div className="absolute -right-20 bottom-1/4 size-80 rounded-full bg-sand/10 blur-3xl" />
      </div>
      <SkipLink />
      <main id="main" tabIndex={-1} className="relative w-full max-w-md outline-none">
        <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-pop">
          <div className="px-6 pb-6 pt-8 text-center sm:px-8">
            <div className="flex justify-center"><JuncturaMark product={product} size={40} /></div>
            <h1 className="mt-4 text-2xl font-bold tracking-tight">{title}</h1>
            {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
            <div className="mt-6 space-y-4 text-left">
              {banner}
              <Button size="lg" className="w-full" onClick={onSignIn} icon={<ShieldCheck aria-hidden className="size-5" />}>{signInLabel}</Button>
              {note && <div className="text-center text-sm text-muted">{note}</div>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-2/60 px-4 py-3">
            <PublicControls />
            {onBack && (
              <button type="button" onClick={onBack} className="inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium text-muted transition-colors hover:bg-surface hover:text-brand">
                <ArrowLeft aria-hidden className="size-3.5" />Về trang giới thiệu
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
