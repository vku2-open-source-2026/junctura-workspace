// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Pure presentation logic of the operations report and the audit inspection.
// The report never recomputes a count: it renders the DX-OS aggregate answer
// and builds the spreadsheet export from the very rows on screen, so the file
// and the figures always agree. Both use the same record type and unit labels.
import { formatDate } from "@junctura/ui";
import { recordTypeOf, workflowOf, type PackProjection } from "../../pack/data";
import type { DeskLabel } from "../context";
import { statusLabel, type ExecutionStatus } from "../strings";

export type AggregateKey = readonly (string | number | boolean | null)[];

export interface OperationsGroup {
  key: AggregateKey;
  count: number;
}

export interface OperationsSource {
  resource?: string;
  scope?: string;
  tenantId?: string;
  appId?: string | null;
  groupBy?: readonly string[];
  from?: string | null;
  to?: string | null;
  status?: string | null;
  definitionKey?: string | null;
  [key: string]: unknown;
}

export interface OperationsDimension {
  id: string;
  groupBy: string;
  items: readonly OperationsGroup[];
  source: OperationsSource;
  query: string;
}

export interface OperationsSummary {
  resource: string;
  generatedAt: string;
  total: { count: number; source: OperationsSource; query: string };
  dimensions: readonly OperationsDimension[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;

/** Minimal shape check of `GET /api/operations/summary`; a malformed answer is never rendered as zero. */
export function isOperationsSummary(value: unknown): value is OperationsSummary {
  if (!isRecord(value) || typeof value.resource !== "string" || typeof value.generatedAt !== "string") return false;
  const total = value.total;
  if (!isRecord(total) || !isCount(total.count) || !isRecord(total.source) || typeof total.query !== "string") return false;
  if (!Array.isArray(value.dimensions)) return false;
  return value.dimensions.every(dimension =>
    isRecord(dimension) && typeof dimension.id === "string" && typeof dimension.groupBy === "string"
    && typeof dimension.query === "string" && isRecord(dimension.source)
    && Array.isArray(dimension.items) && dimension.items.every(item =>
      isRecord(item) && Array.isArray(item.key) && isCount(item.count)));
}

/** The visible title of one dimension of the report. */
export const dimensionTitle = (id: string): string => {
  const titles: Readonly<Record<string, string>> = {
    status: "Trạng thái",
    recordType: "Loại hồ sơ",
    senderUnit: "Đơn vị gửi",
    receiverUnit: "Đơn vị nhận",
    day: "Ngày bắt đầu (UTC)",
  };
  return titles[id] ?? id;
};

const STATUS_ORDER: readonly string[] = ["running", "completed", "cancelled"];

const keyValue = (group: OperationsGroup): string => {
  const value = group.key[0];
  return value == null ? "" : String(value);
};

/** The displayed value of one aggregate key: pack labels, status text or the raw identifier. */
export function groupValueLabel(dimension: string, group: OperationsGroup, pack: PackProjection | null, label: DeskLabel): string {
  const value = keyValue(group);
  if (!value) return "—";
  if (dimension === "status") return statusLabel[value as ExecutionStatus] ?? value;
  if (dimension === "recordType") {
    if (pack == null) return value;
    const workflow = workflowOf(pack, value);
    const recordType = workflow == null ? undefined : recordTypeOf(pack, workflow.recordType);
    return recordType?.name ?? workflow?.name ?? recordTypeOf(pack, value)?.name ?? label(value);
  }
  if (dimension === "day") return formatDate(value);
  if (dimension === "senderUnit" || dimension === "receiverUnit") return label(value, "unit");
  return value;
}

/** Groups in the order the screen and the CSV both show: known statuses, newest days, then busiest. */
export function orderedGroups(dimension: string, items: readonly OperationsGroup[]): readonly OperationsGroup[] {
  const label = keyValue;
  if (dimension === "status") {
    return [...items].sort((a, b) => {
      const left = STATUS_ORDER.indexOf(label(a));
      const right = STATUS_ORDER.indexOf(label(b));
      return (left < 0 ? STATUS_ORDER.length : left) - (right < 0 ? STATUS_ORDER.length : right)
        || label(a).localeCompare(label(b));
    });
  }
  if (dimension === "day") return [...items].sort((a, b) => label(b).localeCompare(label(a)));
  return [...items].sort((a, b) => b.count - a.count || label(a).localeCompare(label(b)));
}

/** Quotes one CSV field: commas, quotes and line breaks stay inside the cell. */
const csvField = (value: string): string =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll("\"", "\"\"")}"` : value;

/**
 * The UTF-8 spreadsheet export of exactly the visible report: a BOM for
 * spreadsheet programs, CRLF rows, the overall total first and then every
 * dimension in screen order and with the same labels. Counts are raw integers
 * so a spreadsheet reads them as numbers.
 */
export function operationsCsv(summary: OperationsSummary, pack: PackProjection | null, label: DeskLabel): string {
  const rows: string[][] = [["Chiều thống kê", "Giá trị", "Số hồ sơ"]];
  rows.push(["Tổng số", "", String(summary.total.count)]);
  for (const dimension of summary.dimensions) {
    for (const group of orderedGroups(dimension.id, dimension.items)) {
      rows.push([dimensionTitle(dimension.id), groupValueLabel(dimension.id, group, pack, label), String(group.count)]);
    }
  }
  return `\uFEFF${rows.map(row => row.map(csvField).join(",")).join("\r\n")}\r\n`;
}

const SCOPE_LABELS: Readonly<Record<string, string>> = {
  "delegated-participant": "phạm vi tham gia",
  "tenant-management": "phạm vi quản trị tenant",
};

/** A compact description of the reproducible DX-OS query shown under each figure. */
export function sourceSummary(source: OperationsSource): string {
  const parts: string[] = [];
  if (source.resource) parts.push(source.resource);
  if (source.scope) parts.push(SCOPE_LABELS[source.scope] ?? source.scope);
  if (source.tenantId) parts.push(`tenant ${source.tenantId}`);
  if (source.appId) parts.push(`ứng dụng ${source.appId}`);
  if (source.groupBy?.length) parts.push(`nhóm theo ${source.groupBy.join(", ")}`);
  else parts.push("không nhóm");
  const filters: string[] = [];
  if (source.status) filters.push(`trạng thái ${source.status}`);
  if (source.definitionKey) filters.push(`quy trình ${source.definitionKey}`);
  if (source.from || source.to) filters.push(`bắt đầu từ ${source.from ?? "…"} đến ${source.to ?? "…"}`);
  parts.push(filters.length ? `lọc ${filters.join(", ")}` : "không lọc");
  return parts.join(" · ");
}

// ---------------------------------------------------------------- audit inspection

/** The inspection filters of the DX-OS audit API, kept exactly as documented. */
export interface AuditFilters {
  unit: string;
  action: string;
  subjectId: string;
  from: string;
  to: string;
}

export const EMPTY_AUDIT_FILTERS: AuditFilters = Object.freeze({ unit: "", action: "", subjectId: "", from: "", to: "" });

/** The query string of a paged list or of the NDJSON export; empty fields never reach DX-OS. */
export function auditQuery(filters: AuditFilters, options: { paged: boolean; cursor?: string | null }): string {
  const query = new URLSearchParams();
  // On inspection routes `unit` is the DX-OS audit filter; the portal's own
  // verified-unit selector travels separately as `portalUnit`.
  const names = [["unit", "unit"], ["action", "action"], ["subjectId", "subjectId"], ["from", "from"], ["to", "to"]] as const;
  for (const [field, name] of names) {
    if (filters[field].trim()) query.set(name, filters[field].trim());
  }
  if (options.paged) {
    query.set("limit", "50");
    if (options.cursor) query.set("cursor", options.cursor);
  }
  const encoded = query.toString();
  return encoded ? `?${encoded}` : "";
}

export const auditListPath = (filters: AuditFilters, cursor: string | null = null): string =>
  `/api/audit/events${auditQuery(filters, { paged: true, cursor })}`;

export const auditExportPath = (filters: AuditFilters): string =>
  `/api/audit/export${auditQuery(filters, { paged: false })}`;

/** One entry of `GET /api/audit/events`: the platform projection or an application audit entry. */
export interface AuditEntry {
  eventId: string;
  occurredAt: string;
  event?: string;
  action?: string;
  source?: string;
  resourceType?: string;
  resourceId?: string | null;
  actorAppId?: string | null;
  subject?: string;
  subjectId?: string;
  unit?: string | null;
  outcome?: string;
  reasonCode?: string | null;
  reason?: string | null;
  actor?: { kind?: string; subject?: string };
  resourceRef?: { type?: string; id?: string; collection?: string };
  purpose?: string;
}

export interface AuditEventPage {
  items: readonly AuditEntry[];
  nextCursor: string | null;
}

export function isAuditEventPage(value: unknown): value is AuditEventPage {
  return isRecord(value) && Array.isArray(value.items)
    && (value.nextCursor === null || typeof value.nextCursor === "string")
    && value.items.every(item => isRecord(item) && typeof item.eventId === "string" && typeof item.occurredAt === "string");
}

export interface AuditFirstBreak {
  chainSeq: number;
  eventId: string | null;
  reason: string;
}

export interface AuditVerification {
  verified: boolean;
  entries: number;
  newlySealed: number;
  headHash: string | null;
  firstBreak: AuditFirstBreak | null;
  verifiedAt: string;
}

export function isAuditVerification(value: unknown): value is AuditVerification {
  if (!isRecord(value) || typeof value.verified !== "boolean" || !isCount(value.entries)
    || !isCount(value.newlySealed) || typeof value.verifiedAt !== "string") return false;
  if (!(value.headHash === null || (typeof value.headHash === "string" && /^sha256:[0-9a-f]{64}$/.test(value.headHash)))) return false;
  return value.firstBreak === null || (isRecord(value.firstBreak) && Number.isInteger(value.firstBreak.chainSeq)
    && typeof value.firstBreak.reason === "string");
}

/** The action an entry records, or its platform event name. */
export const auditEntryTitle = (entry: AuditEntry): string => entry.action ?? entry.event ?? "—";

/** The unit an entry belongs to, when the projection carries one. */
export const auditEntryUnit = (entry: AuditEntry): string => entry.unit ?? "—";

/** The data subject or acting identity an entry names, for the read-only row. */
export const auditEntrySubject = (entry: AuditEntry): string =>
  entry.subjectId ?? entry.actor?.subject ?? entry.subject ?? "—";

/** The object an entry touched: an application resource reference or the platform resource pair. */
export function auditEntryResource(entry: AuditEntry): string {
  if (entry.resourceRef?.id) {
    return `${entry.resourceRef.type ?? "record"}:${entry.resourceRef.id}`;
  }
  const type = entry.resourceType ?? "";
  const id = entry.resourceId ?? "";
  return [type, id].filter(Boolean).join(":") || "—";
}

/** Why a verification reported a broken chain, in plain Vietnamese. */
export const auditBreakLabel = (reason: string): string => {
  const labels: Readonly<Record<string, string>> = {
    missing_entry: "Thiếu một mục trong chuỗi",
    chain_link_mismatch: "Liên kết băm giữa hai mục không khớp",
    content_modified: "Nội dung một mục đã bị sửa",
    head_mismatch: "Đầu chuỗi không khớp mục cuối",
  };
  return labels[reason] ?? reason;
};
