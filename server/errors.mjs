// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// The one error shape of the portal API: a stable HTTP status and a machine
// code, serialized by app.mjs as `{ "error": code }`. Modules outside the
// request handler raise it too, so validation stays testable in isolation.
export class ApiError extends Error {
  constructor(status, code, details) {
    super(code);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
