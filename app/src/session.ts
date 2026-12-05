// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

/**
 * Staff identity of the signed-in workspace, resolved by the backend from the
 * caller's verified Directory membership (`GET /api/me` — see server/staff.mjs).
 * The frontend keeps no account fixture of its own: a signed-in user is staff
 * exactly when the backend answers, and the returned facility and groups are
 * the ones the portal works with.
 */

/** Operations surfaces DX-OS authorizes for the signed-in caller. */
export interface StaffCapabilities {
  operations: boolean;
  audit: boolean;
  accessReview: boolean;
  dataMap: boolean;
}

export interface Staff {
  username: string;
  displayName: string;
  fullName?: string;
  /** The verified unit of the caller, as the Directory advertises it. */
  facility: string;
  unitName?: string;
  /** The verified group paths (`/{unit}/{group}`) of the caller. */
  groups: readonly string[];
  /** True when the caller may publish to the shared bulletin board. */
  canPublish: boolean;
  /** The Workspace roles the caller holds on the selected unit (names, for display). */
  roles?: readonly { id: string; name: string }[];
  /** The Workspace permissions those roles carry; absent means none. */
  permissions?: readonly string[];
  /** Server-enabled opt-in features; absent means all of them are off. */
  features?: { assistant: boolean };
  /** Caller-verified operations capabilities; absent fails closed in the menu. */
  capabilities?: StaffCapabilities;
}

export interface StaffUnit {
  id: string;
  name: string | null;
}

const isText = (value: unknown): value is string => typeof value === "string" && value.length > 0;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

export function staffUnitsFromMe(value: unknown): StaffUnit[] | null {
  if (!isRecord(value) || !Array.isArray(value.units) || value.units.length < 2) return null;
  const units: StaffUnit[] = [];
  for (const unit of value.units) {
    if (!isRecord(unit) || typeof unit.id !== "string" || !/^[a-z][a-z0-9-]{1,63}$/.test(unit.id)
      || (unit.name !== null && !isText(unit.name))) return null;
    units.push({ id: unit.id, name: unit.name });
  }
  return new Set(units.map(unit => unit.id)).size === units.length ? units : null;
}

/** Validates a successful `/api/me` answer. */
export function staffFromMe(value: unknown): Staff | null {
  if (!isRecord(value)) return null;
  const { username, displayName, facility, groups, canPublish, features, capabilities, roles, permissions } = value;
  if (!isText(username) || !isText(displayName) || !isText(facility)) return null;
  if (!Array.isArray(groups) || !groups.every(isText)) return null;
  if (typeof canPublish !== "boolean") return null;
  const staff: Staff = { username, displayName, facility, groups, canPublish };
  if (isText(value.fullName)) staff.fullName = value.fullName;
  if (roles !== undefined) {
    if (!Array.isArray(roles) || !roles.every(role => isRecord(role) && isText(role.id) && isText(role.name))) return null;
    staff.roles = roles.map(role => ({ id: role.id as string, name: role.name as string }));
  }
  if (permissions !== undefined) {
    if (!Array.isArray(permissions) || !permissions.every(isText)) return null;
    staff.permissions = permissions;
  }
  if (features !== undefined) {
    if (!isRecord(features) || typeof features.assistant !== "boolean") return null;
    staff.features = { assistant: features.assistant };
  }
  if (capabilities !== undefined) {
    if (
      !isRecord(capabilities)
      || typeof capabilities.operations !== "boolean"
      || typeof capabilities.audit !== "boolean"
      || typeof capabilities.accessReview !== "boolean"
      || typeof capabilities.dataMap !== "boolean"
    ) return null;
    staff.capabilities = {
      operations: capabilities.operations,
      audit: capabilities.audit,
      accessReview: capabilities.accessReview,
      dataMap: capabilities.dataMap,
    };
  }
  return staff;
}

/**
 * The staff profile for a signed-in session, or null for an unusable response.
 * Fetch errors surface through the caller.
 */
export async function fetchStaffProfile(getJson: (path: string) => Promise<unknown>, unit?: string): Promise<Staff | null> {
  return staffFromMe(await getJson(unit ? `/api/me?${new URLSearchParams({ unit })}` : "/api/me"));
}
