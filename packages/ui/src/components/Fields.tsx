// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { ChevronDown } from "lucide-react";
import { useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "../lib/cn";

interface FieldFrameProps {
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  /** Optional control rendered inline beside the input (aligned to the input box, above hint/error). */
  inlineAction?: ReactNode;
}

const CONTROL = "w-full min-h-10 rounded-lg border bg-surface px-3 py-2 text-sm text-ink shadow-[0_1px_2px_0_rgb(23_47_61_/_0.04)] placeholder:text-placeholder transition-[border-color,box-shadow] duration-150 hover:border-ink-2 focus:border-brand focus:ring-2 focus:ring-brand/15 focus:outline-none focus-visible:outline-none disabled:cursor-not-allowed disabled:bg-surface-2 disabled:opacity-70";

function Frame({ id, label, hint, error, required, inlineAction, children }: FieldFrameProps & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
        {required && <span aria-hidden className="ml-0.5 text-danger">*</span>}
      </label>
      {inlineAction ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1">{children}</div>
          <div className="flex shrink-0 items-center gap-2">{inlineAction}</div>
        </div>
      ) : children}
      {hint && !error && <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

const describedBy = (id: string, hint?: string, error?: string) => (error ? `${id}-error` : hint ? `${id}-hint` : undefined);

export type TextFieldProps = FieldFrameProps & Omit<InputHTMLAttributes<HTMLInputElement>, "id">;

/** Labelled text input; the error is announced and tied to the control. */
export function TextField({ label, hint, error, required, inlineAction, className, ...rest }: TextFieldProps) {
  const id = useId();
  return (
    <Frame id={id} label={label} hint={hint} error={error} required={required} inlineAction={inlineAction}>
      <input id={id} required={required} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)}
        className={cn(CONTROL, error ? "border-danger hover:border-danger focus:border-danger focus:ring-danger/15" : "border-control", className)} {...rest} />
    </Frame>
  );
}

export type TextAreaFieldProps = FieldFrameProps & Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "id">;

export function TextAreaField({ label, hint, error, required, inlineAction, className, rows = 4, ...rest }: TextAreaFieldProps) {
  const id = useId();
  return (
    <Frame id={id} label={label} hint={hint} error={error} required={required} inlineAction={inlineAction}>
      <textarea id={id} rows={rows} required={required} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)}
        className={cn(CONTROL, "min-h-24 resize-y leading-relaxed", error ? "border-danger hover:border-danger focus:border-danger focus:ring-danger/15" : "border-control", className)} {...rest} />
    </Frame>
  );
}

export type SelectFieldProps = FieldFrameProps & Omit<SelectHTMLAttributes<HTMLSelectElement>, "id"> & { options: { value: string; label: string }[]; placeholder?: string };

export function SelectField({ label, hint, error, required, inlineAction, className, options, placeholder, ...rest }: SelectFieldProps) {
  const id = useId();
  return (
    <Frame id={id} label={label} hint={hint} error={error} required={required} inlineAction={inlineAction}>
      <div className="relative">
        <select id={id} required={required} aria-invalid={error ? true : undefined} aria-describedby={describedBy(id, hint, error)}
          className={cn(CONTROL, "cursor-pointer appearance-none pr-9", error ? "border-danger hover:border-danger focus:border-danger focus:ring-danger/15" : "border-control", className)} {...rest}>
          {placeholder && <option value="">{placeholder}</option>}
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
      </div>
    </Frame>
  );
}
