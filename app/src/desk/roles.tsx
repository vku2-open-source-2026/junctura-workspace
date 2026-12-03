// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Badge, Button, Card, SelectField, TextField, formatDateTime } from "@junctura/ui";
import { isDeskApiError, useDesk } from "./context";
import { DeskPage } from "./layout";
import { DeskEmpty, DeskError, DeskLoading } from "./states";
import { labelOf, usePack } from "../pack/data";
import { deskStrings as s } from "./strings";

interface RoleDefinition {
  id: string;
  name: string;
  description: string;
  permissions: readonly string[];
}

interface RoleGrant {
  id: string;
  username: string;
  unit: string;
  role: string;
  grantedBy: string;
  grantedAt: string | null;
}

interface RolesAnswer {
  permissions: readonly string[];
  roles: readonly RoleDefinition[];
  grants: readonly RoleGrant[];
}

const UNIT_ID = /^[a-z][a-z0-9-]{1,63}$/;
const OWN_UNIT = "own";
const OTHER_UNIT = "other";

/** Quản trị · Vai trò và quyền: which roles exist, who holds them, and the form to give one. */
export function RolesPage() {
  const { api, staff } = useDesk();
  const label = labelOf(usePack());
  const [answer, setAnswer] = useState<RolesAnswer | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);

  const load = useCallback(() => {
    setError(null);
    return api.getJson<RolesAnswer>("/api/roles").then(setAnswer).catch(setError);
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  const revoke = async (grant: RoleGrant) => {
    setRevoking(grant.id);
    setRevokeFailed(false);
    try {
      await api.postJson(`/api/role-grants/${grant.id}/revoke`, {});
      await load();
    } catch {
      setRevokeFailed(true);
    } finally {
      setRevoking(null);
    }
  };

  const roleName = (id: string) => answer?.roles.find(role => role.id === id)?.name ?? id;
  const unitName = (unit: string) => unit === staff.facility ? s.roles.unitOwn : label(unit);

  return (
    <DeskPage title={s.roles.title} lead={s.roles.lead} current="/quan-tri/vai-tro">
      {error ? (
        <DeskError error={error} onRetry={() => void load()} forbidden={s.roles.forbidden} />
      ) : answer === null ? (
        <DeskLoading lines={4} />
      ) : (
        <div className="space-y-6">
          <Card title={s.roles.rolesTitle}>
            <ul className="divide-y divide-line">
              {answer.roles.map(role => (
                <li key={role.id} className="py-3">
                  <p className="font-medium">{role.name}</p>
                  <p className="mt-0.5 text-sm text-ink-2">{role.description}</p>
                  <ul className="mt-2 flex flex-wrap gap-2">
                    {role.permissions.map(permission => (
                      <li key={permission}><Badge tone="brand">{s.roles.permissions[permission] ?? permission}</Badge></li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Card>

          <Card title={s.roles.holdersTitle}>
            {answer.grants.length === 0 ? (
              <DeskEmpty title={s.roles.noHolders} className="max-w-none" />
            ) : (
              <ul className="divide-y divide-line">
                {answer.grants.map(grant => (
                  <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                    <div>
                      <p className="font-medium">{grant.username}</p>
                      <p className="text-sm text-ink-2">
                        {roleName(grant.role)} · {unitName(grant.unit)}
                        {grant.grantedAt ? ` · ${s.roles.since} ${formatDateTime(grant.grantedAt)}` : ""}
                      </p>
                    </div>
                    <Button variant="ghost" loading={revoking === grant.id} onClick={() => void revoke(grant)}>
                      {s.roles.revoke}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {revokeFailed && <p role="alert" className="mt-2 text-sm text-danger">{s.roles.revokeFailed}</p>}
          </Card>

          <GrantForm roles={answer.roles} onGranted={() => void load()} />
        </div>
      )}
    </DeskPage>
  );
}

function GrantForm({ roles, onGranted }: { roles: readonly RoleDefinition[]; onGranted: () => void }) {
  const { api, staff } = useDesk();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState("");
  const [unitChoice, setUnitChoice] = useState(OWN_UNIT);
  const [otherUnit, setOtherUnit] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setDone(false);
    setApiError(null);
    const unit = unitChoice === OWN_UNIT ? staff.facility : otherUnit;
    if (!username.trim() || !role || !UNIT_ID.test(unit)) {
      setFormError(s.roles.invalid);
      return;
    }
    setFormError(null);
    setSubmitting(true);
    try {
      await api.postJson("/api/role-grants", { username: username.trim(), unit, role });
      setUsername("");
      setRole("");
      setUnitChoice(OWN_UNIT);
      setOtherUnit("");
      setDone(true);
      onGranted();
    } catch (failure) {
      setApiError(isDeskApiError(failure) && failure.status === 403 ? s.roles.forbidden : s.roles.grantFailed);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Card title={s.roles.grantTitle}>
      <form className="grid gap-x-6 gap-y-4 md:grid-cols-2" onSubmit={event => void submit(event)}>
        <TextField label={s.roles.usernameLabel} hint={s.roles.usernameHint} value={username} maxLength={255} disabled={submitting}
          error={formError ?? undefined} onChange={event => { setUsername(event.target.value); setFormError(null); }} />
        <SelectField label={s.roles.roleLabel} placeholder={s.roles.rolePlaceholder} value={role} disabled={submitting}
          options={roles.map(item => ({ value: item.id, label: item.name }))}
          onChange={event => { setRole(event.target.value); setFormError(null); }} />
        <SelectField label={s.roles.unitLabel} value={unitChoice} disabled={submitting}
          options={[{ value: OWN_UNIT, label: s.roles.unitOwn }, { value: OTHER_UNIT, label: s.roles.unitOther }]}
          onChange={event => { setUnitChoice(event.target.value); setFormError(null); }} />
        {unitChoice === OTHER_UNIT && (
          <TextField label={s.roles.unitOtherLabel} hint={s.roles.unitOtherHint} value={otherUnit} maxLength={64} disabled={submitting}
            onChange={event => { setOtherUnit(event.target.value.trim()); setFormError(null); }} />
        )}
        <div className="md:col-span-2">
          {apiError && <p role="alert" className="mb-2 text-sm text-danger">{apiError}</p>}
          {done && <p role="status" className="mb-2 text-sm text-ok">{s.roles.granted}</p>}
          <Button type="submit" loading={submitting}>{submitting ? s.roles.submitting : s.roles.submit}</Button>
        </div>
      </form>
    </Card>
  );
}
