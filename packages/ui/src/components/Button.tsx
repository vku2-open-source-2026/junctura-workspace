// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "../lib/cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "lg";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover active:brightness-95 border-transparent shadow-[0_1px_2px_0_rgb(23_47_61_/_0.12)]",
  secondary: "bg-surface text-ink border-control hover:border-ink-2 hover:bg-surface-2 shadow-[0_1px_2px_0_rgb(23_47_61_/_0.04)]",
  ghost: "bg-transparent text-brand border-transparent hover:bg-brand-soft",
  danger: "bg-danger text-on-danger border-transparent hover:opacity-90 shadow-[0_1px_2px_0_rgb(23_47_61_/_0.12)]",
};

const SIZE: Record<ButtonSize, string> = {
  md: "min-h-10 px-4 text-sm",
  lg: "min-h-11 px-5 text-sm font-semibold",
};

/** Native button; `loading` disables it and announces the busy state. */
export function Button({ variant = "primary", size = "md", loading = false, icon, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border font-medium transition-[background-color,border-color,box-shadow,opacity] duration-150 disabled:cursor-not-allowed disabled:opacity-55",
        VARIANT[variant], SIZE[size], className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
}
