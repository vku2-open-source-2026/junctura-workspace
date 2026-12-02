// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
const DATE = /^(\d{4})-(\d{2})-(\d{2})/;

function formatIsoDatePart(iso: string): string {
  const match = DATE.exec(iso);
  return match ? `${match[3]}/${match[2]}/${match[1]}` : "Chưa rõ";
}

/** "2026-10-28" or an ISO timestamp -> "28/10/2026" (timestamps shifted to UTC+7); anything else -> "Chưa rõ". */
export function formatDate(value: string | null | undefined): string {
  const raw = value ?? "";
  if (raw.includes("T")) {
    const time = Date.parse(raw);
    if (!Number.isNaN(time)) {
      return formatIsoDatePart(new Date(time + 7 * 3_600_000).toISOString());
    }
  }
  return formatIsoDatePart(raw);
}

/** ISO timestamp -> "28/10/2026 09:15" in Vietnam time (UTC+7), 24-hour clock. */
export function formatDateTime(value: string | null | undefined): string {
  const time = Date.parse(value ?? "");
  if (Number.isNaN(time)) return "Chưa rõ";
  const shifted = new Date(time + 7 * 3_600_000).toISOString();
  return `${formatIsoDatePart(shifted)} ${shifted.slice(11, 16)}`;
}

export const formatNumber = (value: number): string => new Intl.NumberFormat("vi-VN").format(value);

export const ageFromBirthYear = (birthYear: number, now: Date = new Date()): number => Math.max(0, now.getUTCFullYear() - birthYear);

/** True when `value` is older than `days` days before `now`; unknown dates count as stale. */
export function isStale(value: string | null | undefined, days: number, now: Date = new Date()): boolean {
  const time = Date.parse(value ?? "");
  return Number.isNaN(time) || now.getTime() - time > days * 86_400_000;
}

export const sexLabel = (sex: string): string => (sex === "male" ? "Nam" : sex === "female" ? "Nữ" : "Chưa rõ");
