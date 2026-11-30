// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { actorIdsOf, workflowKeys, waitsForActor } from "../pack/data";
import type { PackFormField } from "../pack/types";
import type { ExecutionStatus } from "./strings";

/**
 * Engine shapes the desk reads, plus the pack-fed matching. The desk shows no
 * workflow list of its own: which workflows exist, which staff may open and
 * which labels they carry all come from the pack projection.
 */

/** One execution in the workflow history list (newest first, at most 100 per page). */
export interface ExecutionItem {
  id: string;
  definition: { id: string; key: string; name: string; version: number };
  status: "running" | "completed" | "cancelled";
  startedAt?: string | null;
  updatedAt?: string | null;
  title?: string | null;
  currentStep?: { name: string; assignee?: string | null; groups?: readonly string[] } | null;
  /** The engine history list does not return the input; read from the detail when needed. */
  input?: Record<string, unknown> & { openedBy?: unknown };
}

export interface ExecutionList {
  items: readonly ExecutionItem[];
  limit?: number;
}

/** One definition line of the workflow summary, with per-status counts. */
export interface SummaryDefinition {
  key: string;
  name: string;
  application: { id: string; name: string } | null;
  steps: readonly { name: string; owner: string | null }[];
  counts: { running: number; completed: number; cancelled: number };
  updatedAt?: string | null;
}

export interface WorkflowSummary {
  definitions: readonly SummaryDefinition[];
  totals: { definitions: number; running: number; completed: number; cancelled: number };
}

/** A deployed definition version as listed by the engine. */
export interface DefinitionItem {
  id: string;
  key: string;
  version: number;
  name: string;
}

/** The durable engine record of one execution; `input` is what the opener sent. */
export interface ExecutionDetail {
  id: string;
  definitionId: string;
  status: "running" | "completed" | "cancelled";
  input?: Record<string, unknown>;
}

/** The latest deployed definition per workflow key: the highest version wins, whatever the list order. */
export const latestDefinitionBy = (items: readonly DefinitionItem[]): Readonly<Record<string, DefinitionItem>> => {
  const byKey: Record<string, DefinitionItem> = {};
  for (const item of items) {
    const known = byKey[item.key];
    if (!known || Number(item.version) > Number(known.version)) byKey[item.key] = item;
  }
  return byKey;
};

/** True when a running execution waits at a step naming any of the staff's actor ids. */
export const waitsForStaff = (
  item: ExecutionItem,
  staff: { facility: string; groups: readonly string[] },
): boolean => waitsForActor(item, actorIdsOf(staff));

/** True when the case's workflow is one the pack declares. */
export const isPackKey = (pack: Parameters<typeof workflowKeys>[0] | null, key: string): boolean =>
  pack != null && workflowKeys(pack).has(key);

// ---------------------------------------------------------------- shapes of the gateway

/** An author of a note or uploaded file, as the gateway reports it. */
export interface Author {
  displayName: string;
  facility: string;
}

/** The author of a Tier 3 notice: the verified display name and unit. */
export interface NoticeAuthor {
  displayName: string;
  unit: string;
}

/** The recipient target of a notice: everyone, one unit or one group of a unit. */
export type NoticeAudience =
  | { readonly kind: "all" }
  | { readonly kind: "unit"; readonly unit: string }
  | { readonly kind: "group"; readonly unit: string; readonly group: string };

/** One notice of the bulletin board: pinned first, then newest first in the list response. */
export interface Notice {
  id: string;
  title: string;
  body: string;
  author: NoticeAuthor;
  pinned: boolean;
  audience: NoticeAudience;
  createdAt: string;
}

export interface NoticeList {
  items: readonly Notice[];
  nextCursor?: string | null;
}

/** One exchange note of a case, oldest first in the list response. */
export interface CaseNote {
  id: string;
  executionId: string;
  text: string;
  author: Author;
  createdAt: string;
}

export interface NoteList {
  items: readonly CaseNote[];
}

/** Metadata of one attachment of a case, oldest first in the list response. */
export interface FileMeta {
  id: string;
  executionId: string;
  name: string;
  type: string;
  bytes: number;
  author: Author;
  createdAt: string;
}

export interface FileList {
  items: readonly FileMeta[];
}

// ---------------------------------------------------------------- same-client cases

/**
 * The same-client case shapes of the authorized `/api/cases*` routes
 * (Workspace #15): the execution is the authoritative record; a summary
 * carries the contract's small subject field, and the submitted form input
 * and internal metadata travel through the authorized case detail alone.
 */

export interface CaseSummary {
  caseId: string;
  executionId: string;
  recordType: string;
  status: ExecutionStatus;
  senderUnit: string;
  receiverUnit: string;
  /** Short display description of the case. */
  subject: string;
  urgency?: string;
  dueAt: string | null;
  overdue: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CaseListPage {
  items: readonly CaseSummary[];
  nextCursor: string | null;
}

/** The authorized case detail: the summary plus the server-generated metadata and submitted form input. */
export interface CaseDetail extends CaseSummary {
  openedBy: { displayName: string; unit: string };
  input: Record<string, string>;
}

/** One completed step of the case history, as the standard history route reports it. */
export interface CaseHistoryEntry {
  taskId: string;
  stepKey: string;
  unit: string;
  decision?: string | null;
  reason?: string | null;
  completedAt: string;
}

export interface CaseHistoryPage {
  items: readonly CaseHistoryEntry[];
  nextCursor: string | null;
}

/** One readable note of a case, newest first in the list response. */
export interface CaseNoteEntry {
  id: string;
  caseId: string;
  executionId: string;
  text: string;
  author: NoticeAuthor;
  createdAt: string;
}

export interface CaseNotePage {
  items: readonly CaseNoteEntry[];
  nextCursor: string | null;
}

/** One readable attachment metadata record of a case; bytes download separately. */
export interface CaseAttachment {
  id: string;
  caseId: string;
  name: string;
  mediaType: string;
  size: number;
  uploadedBy: NoticeAuthor;
  uploadedAt: string;
}

export interface CaseAttachmentPage {
  items: readonly CaseAttachment[];
  nextCursor: string | null;
}

/** The source record a unified search result points at. */
export type SearchTarget =
  | { readonly kind: "case"; readonly caseId: string; readonly executionId: string }
  | { readonly kind: "notice"; readonly noticeId: string }
  | { readonly kind: "document"; readonly documentId: string };

/** One unified search result over cases, notices and unit documents. */
export interface SearchItem {
  type: "case" | "notice" | "document";
  id: string;
  title: string;
  subtitle?: string;
  target: SearchTarget;
}

export interface SearchPage {
  items: readonly SearchItem[];
  nextCursor: string | null;
}

/** One notice or document the opt-in assistant used for its answer. */
export interface AssistantSource {
  kind: "notice" | "document";
  id: string;
  title: string;
  /** Relative portal link (`#/…`) to the exact source record. */
  url: string;
}

/** The answer and its mandatory source list; empty sources mean no data was found. */
export interface AssistantAnswer {
  answer: string;
  sources: readonly AssistantSource[];
}

/** The hash route of a search hit, pointing at its source record. */
export const searchTargetPath = (target: SearchTarget): string =>
  target.kind === "case" ? `/ho-so/${target.caseId}`
    : target.kind === "notice" ? `/lam-viec/bang-tin/${target.noticeId}`
      : `/lam-viec/tai-lieu/${target.documentId}`;

/** One linked record of a unit document: the exact case and its execution. */
export interface DocumentRecordLink {
  caseId: string;
  executionId: string;
}

/** The malware scan state of a unit document; only available documents are listed. */
export type DocumentState = "pending" | "available" | "rejected";

/** One unit document metadata record; bytes download separately. */
export interface UnitDocument {
  id: string;
  name: string;
  mediaType: string;
  size: number;
  labels: readonly string[];
  ownerUnit: string;
  shared: boolean;
  sharedWith: string | null;
  record: DocumentRecordLink | null;
  uploadedBy: NoticeAuthor;
  uploadedAt: string;
  state: DocumentState;
}

export interface UnitDocumentPage {
  items: readonly UnitDocument[];
  nextCursor: string | null;
}

export interface CaseOptionsWorkflow {
  id: string;
  name: string;
  description?: string;
  recordType: string;
  recordTypeName?: string;
  senderGroups: readonly string[];
  receiverGroups: readonly string[];
  openRole: string;
  openForm: { fields: readonly { id: string; label: string; type: PackFormField["type"]; required?: boolean; options?: readonly string[] }[] };
  receiverUnitTypes: readonly string[];
  receiverUnits: readonly { id: string; name: string; unitType: string }[];
  dueInDays: number | null;
}

/** The authorized open options of the caller's verified unit, resolved from the active pack. */
export interface CaseOptions {
  senderUnit: { id: string; name: string };
  unitTypes: readonly { id: string; name: string }[];
  groups: readonly { id: string; name: string }[];
  workflows: readonly CaseOptionsWorkflow[];
}

// ---------------------------------------------------------------- task inbox (GET /api/tasks)

/** One pending workflow task of the caller's verified groups and units. */
export interface Task {
  taskId: string;
  taskRef: string;
  caseId: string | null;
  executionId: string;
  definitionKey: string;
  stepKey: string;
  name: string;
  unit: string;
  candidateGroups: readonly string[];
  dueAt: string | null;
  overdue: boolean;
  claimedBy: string | null;
  claimedUntil: string | null;
}

export interface TaskList {
  items: readonly Task[];
  nextCursor: string | null;
}

/** The active claim DX-OS returned for the caller. */
export interface TaskClaim {
  taskId: string;
  claimedBy: string;
  claimedUntil: string;
}

// ---------------------------------------------------------------- personal data rights (`/api/me/*`)

/** One application or provider display reference of a consent or access entry. */
export interface AccessApp {
  appId: string;
  displayName: string | null;
}

/** The state of a subject's own consent, as the core reports it. */
export type ConsentState = "active" | "expired" | "revoked";

/** One consent of the signed-in subject: to an app or to one recipient unit. */
export interface PersonalConsent {
  consentId: string;
  consumer?: AccessApp;
  recipientUnit?: string;
  capabilityId: string;
  capabilityTitle: string | null;
  purposes: readonly string[];
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  state: ConsentState;
}

export interface ConsentList {
  consents: readonly PersonalConsent[];
}

/** The capability reference of one capability access entry. */
export interface AccessCapability {
  capabilityId: string;
  version: string;
  title: string | null;
}

/** One linked record or object of an application access entry. */
export type AccessResourceRef =
  | { readonly type: "record"; readonly collection: string; readonly id: string }
  | { readonly type: "object"; readonly id: string }
  | { readonly type: "workflowExecution"; readonly id: string };

interface AccessEntryBase {
  accessId: string;
  accessedAt: string;
  purpose: string;
  flaggedAt: string | null;
}

/** One capability call visible to the signed-in subject. */
export interface CapabilityAccessEntry extends AccessEntryBase {
  source: "capability";
  executionId: string;
  state: string;
  emergency: boolean;
  review: string | null;
  consumer: AccessApp;
  provider: AccessApp;
  capability: AccessCapability;
  exceptionalAccess?: boolean;
}

/** One application event visible to the signed-in subject. */
export interface ApplicationAccessEntry extends AccessEntryBase {
  source: "application";
  app: AccessApp;
  action: string;
  outcome: "success" | "denied" | "failed";
  reader?: string;
  unit?: string;
  consentId?: string;
  requestId?: string;
  reasonCode?: "consent_revoked" | "consent_expired" | null;
  resourceRef?: AccessResourceRef;
}

export type AccessEntry = CapabilityAccessEntry | ApplicationAccessEntry;

export interface AccessPage {
  entries: readonly AccessEntry[];
  nextCursor: string | null;
  truncated: boolean;
  generatedAt: string;
}
