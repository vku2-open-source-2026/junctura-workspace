// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Workspace roles and permissions. DX-OS (Tier 1) knows accounts, units and
// groups and nothing about what a role means for the Workspace; the meaning
// lives here. Which role an account holds is app-owned data in the
// `ws_role_grants` collection, written and read through the enrolled backend
// identity (`/v2/data`, the same public API `ws_notices` uses). The grants are
// app-global records: they belong to no unit, so the backend alone reads and
// writes them and no user bearer ever touches them. Nothing here changes Tier 1.
// docs/ROLES.md documents the model.
import { randomUUID } from "node:crypto";

export const WS_ROLE_GRANTS_COLLECTION = "ws_role_grants";

/** The permissions the Workspace itself defines; none belongs to a sector. */
export const PERMISSIONS = Object.freeze({
  NOTICES_PUBLISH: "notices.publish",
  ROLES_MANAGE: "roles.manage",
});

/** The built-in roles. A role only bundles permissions. */
export const ROLES = Object.freeze([
  Object.freeze({
    id: "workspace-admin",
    name: "Quản trị Workspace",
    description: "Cấp và thu hồi vai trò cho tài khoản.",
    permissions: Object.freeze([PERMISSIONS.ROLES_MANAGE]),
  }),
  Object.freeze({
    id: "publisher",
    name: "Người đăng thông báo",
    description: "Soạn, đăng và ghim thông báo trên Bảng tin của đơn vị.",
    permissions: Object.freeze([PERMISSIONS.NOTICES_PUBLISH]),
  }),
]);

/** The documented ws_role_grants collection schema and its indexed fields. */
export const WS_ROLE_GRANTS_SCHEMA = Object.freeze({
  schema: Object.freeze({
    type: "object",
    required: ["username", "unit", "role", "active", "grantedBy"],
    properties: {
      username: { type: "string", minLength: 1, maxLength: 255 },
      unit: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
      role: { type: "string", pattern: "^[a-z][a-z0-9-]{1,63}$" },
      active: { type: "boolean" },
      grantedBy: { type: "string", minLength: 1, maxLength: 255 },
      revokedBy: { type: "string", minLength: 1, maxLength: 255 },
    },
  }),
  indexed: ["username", "active"],
  uniqueKey: null,
  searchable: [],
  sensitive: [],
});

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9._@-]{0,254}$/;
const UNIT = /^[a-z][a-z0-9-]{1,63}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PAGE = 100;
const MAX_PAGES = 10;
const CACHE_MS = 15_000;

export class RoleError extends Error {
  constructor(status, code) {
    super(code);
    this.name = "RoleError";
    this.status = status;
    this.code = code;
  }
}

const invalid = () => new RoleError(400, "invalid_input");
const unavailable = () => new RoleError(503, "junctura_unavailable");

/** One grant of a stored record, or null when the record is not a readable grant. */
export const grantOf = record => {
  const data = record?.data;
  if (typeof record?.id !== "string" || !UUID.test(record.id) || !data) return null;
  if (typeof data.username !== "string" || !USERNAME.test(data.username)) return null;
  if (typeof data.unit !== "string" || !UNIT.test(data.unit)) return null;
  if (typeof data.role !== "string" || !UNIT.test(data.role)) return null;
  if (typeof data.active !== "boolean" || typeof data.grantedBy !== "string") return null;
  return {
    id: record.id,
    username: data.username,
    unit: data.unit,
    role: data.role,
    active: data.active,
    grantedBy: data.grantedBy,
    grantedAt: typeof record.created_at === "string" ? record.created_at : null,
  };
};

const roleById = id => ROLES.find(role => role.id === id) ?? null;

/** The role and permission set of a list of role ids, in catalog order. */
const summaryOf = ids => {
  const roles = ROLES.filter(role => ids.has(role.id));
  const permissions = new Set(roles.flatMap(role => role.permissions));
  return {
    roles: roles.map(role => ({ id: role.id, name: role.name, permissions: [...role.permissions] })),
    permissions: Object.values(PERMISSIONS).filter(permission => permissions.has(permission)),
  };
};

/**
 * The role service over the enrolled backend client. `admins` are the usernames
 * deployment configuration names as the first Workspace administrators.
 */
export function createRoleService({ junctura, admins = [], now = () => Date.now() } = {}) {
  if (typeof junctura?.request !== "function") throw new TypeError("junctura is required");
  const adminNames = new Set(admins.filter(name => USERNAME.test(name)));
  let schemaReady = null;
  const cache = new Map();

  const ensureSchema = () => {
    schemaReady ??= (async () => {
      try {
        const response = await junctura.request(`/v2/data-schemas/${WS_ROLE_GRANTS_COLLECTION}`, { method: "PUT", json: WS_ROLE_GRANTS_SCHEMA });
        await response.body?.cancel();
      } catch {
        throw unavailable();
      }
    })().catch(error => {
      schemaReady = null;
      throw error;
    });
    return schemaReady;
  };

  const readJson = async response => {
    try {
      return await response.json();
    } catch {
      throw unavailable();
    }
  };

  /** Every active grant matching the extra query, paged through the backend. */
  const activeGrants = async extra => {
    await ensureSchema();
    const grants = [];
    let cursor = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      const query = new URLSearchParams({ limit: String(PAGE), order: "desc", "where[active]": "eq:true", ...extra });
      if (cursor) query.set("cursor", cursor);
      let body;
      try {
        body = await readJson(await junctura.request(`/v2/data/${WS_ROLE_GRANTS_COLLECTION}?${query}`));
      } catch (error) {
        if (error instanceof RoleError) throw error;
        throw unavailable();
      }
      if (!Array.isArray(body?.items)) throw unavailable();
      grants.push(...body.items.map(grantOf).filter(grant => grant?.active));
      cursor = typeof body.nextCursor === "string" ? body.nextCursor : null;
      if (!cursor) return grants;
    }
    return grants;
  };

  return Object.freeze({
    /**
     * The roles and permissions of one signed-in account on its selected unit.
     * A failing read leaves the account without extra permissions: it can still
     * sign in and work, it just cannot administer.
     */
    async permissionsFor({ username, facility }) {
      const ids = new Set();
      if (adminNames.has(username)) ids.add("workspace-admin");
      const key = `${username}\n${facility}`;
      const hit = cache.get(key);
      if (hit && hit.until > now()) {
        hit.ids.forEach(id => ids.add(id));
        return summaryOf(ids);
      }
      try {
        const grants = await activeGrants({ "where[username]": `eq:${username}` });
        const held = new Set(grants.filter(grant => grant.username === username && grant.unit === facility && roleById(grant.role)).map(grant => grant.role));
        cache.set(key, { until: now() + CACHE_MS, ids: held });
        held.forEach(id => ids.add(id));
      } catch {
        /* fail closed: no stored grants */
      }
      return summaryOf(ids);
    },

    /** Every active grant, newest first. */
    async listGrants() {
      return activeGrants({});
    },

    /** Give `role` to `username` on `unit`; repeating an active grant returns it unchanged. */
    async grant({ username, unit, role, by }) {
      if (typeof username !== "string" || !USERNAME.test(username)) throw invalid();
      if (typeof unit !== "string" || !UNIT.test(unit)) throw invalid();
      if (typeof role !== "string" || !roleById(role)) throw invalid();
      if (typeof by !== "string" || !by) throw invalid();
      const existing = (await activeGrants({ "where[username]": `eq:${username}` }))
        .find(grant => grant.username === username && grant.unit === unit && grant.role === role);
      if (existing) return existing;
      let created;
      try {
        created = await readJson(await junctura.request(`/v2/data/${WS_ROLE_GRANTS_COLLECTION}`, {
          method: "POST",
          headers: { "idempotency-key": randomUUID() },
          json: { data: { username, unit, role, active: true, grantedBy: by } },
        }));
      } catch (error) {
        if (error instanceof RoleError) throw error;
        throw unavailable();
      }
      const grant = grantOf(created);
      if (!grant) throw unavailable();
      cache.clear();
      return grant;
    },

    /** Withdraw one grant; the record stays with `active=false` and the revoking account. */
    async revoke({ id, by }) {
      if (typeof id !== "string" || !UUID.test(id) || typeof by !== "string" || !by) throw invalid();
      await ensureSchema();
      const path = `/v2/data/${WS_ROLE_GRANTS_COLLECTION}/${id}`;
      for (let attempt = 0; attempt < 2; attempt++) {
        let current;
        try {
          current = await junctura.request(path);
        } catch (error) {
          if (Number(error?.status) === 404) throw new RoleError(404, "not_found");
          throw unavailable();
        }
        const record = await readJson(current);
        const grant = grantOf(record);
        if (!grant || grant.id !== id) throw new RoleError(404, "not_found");
        if (!grant.active) return grant;
        const etag = current.headers.get("etag");
        if (!etag || !/^"[^"]+"$/u.test(etag)) throw unavailable();
        try {
          const response = await junctura.request(path, {
            method: "PATCH",
            headers: { "if-match": etag },
            json: { data: { ...record.data, active: false, revokedBy: by } },
          });
          const result = grantOf(await readJson(response));
          if (!result) throw unavailable();
          cache.clear();
          return result;
        } catch (error) {
          if (Number(error?.status) === 412 && attempt === 0) continue;
          if (error instanceof RoleError) throw error;
          throw unavailable();
        }
      }
      throw unavailable();
    },
  });
}
