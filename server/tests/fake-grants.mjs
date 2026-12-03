// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";

/** An in-memory stand-in for the backend's `/v2/data` route over `ws_role_grants`. */
export function fakeBackend({ down = false } = {}) {
  const records = new Map();
  const calls = [];
  let version = 0;
  const reply = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
  const fail = status => Object.assign(new Error(`status ${status}`), { status });
  return {
    records,
    calls,
    async request(path, { method = "GET", json, headers = {} } = {}) {
      calls.push({ method, path, json, headers });
      if (down) throw fail(503);
      const url = new URL(path, "https://core.test");
      if (url.pathname === "/v2/data-schemas/ws_role_grants") return reply(200, {});
      const item = /^\/v2\/data\/ws_role_grants\/([0-9a-f-]{36})$/.exec(url.pathname);
      if (item) {
        const record = records.get(item[1]);
        if (!record) throw fail(404);
        if (method === "PATCH") {
          if (headers["if-match"] !== `"${record.version}"`) throw fail(412);
          record.data = json.data;
          record.version = ++version;
        }
        return reply(200, { id: record.id, collection: "ws_role_grants", created_at: record.created_at, data: record.data }, { etag: `"${record.version}"` });
      }
      if (url.pathname !== "/v2/data/ws_role_grants") throw fail(404);
      if (method === "POST") {
        const record = { id: randomUUID(), created_at: "2026-12-03T10:00:00Z", data: json.data, version: ++version };
        records.set(record.id, record);
        return reply(201, { id: record.id, collection: "ws_role_grants", created_at: record.created_at, data: record.data });
      }
      const wanted = [...url.searchParams].filter(([key]) => key.startsWith("where[")).map(([key, value]) => [key.slice(6, -1), value.replace(/^eq:/, "")]);
      const items = [...records.values()]
        .filter(record => wanted.every(([field, value]) => String(record.data[field]) === value))
        .map(record => ({ id: record.id, collection: "ws_role_grants", created_at: record.created_at, data: record.data }));
      return reply(200, { items, nextCursor: null });
    },
  };
}
