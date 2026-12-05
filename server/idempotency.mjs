// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
import { createHash } from "node:crypto";

/** Format a stable operation digest as a UUID for use as an idempotency key. */
export function operationKey(seed) {
  const digest = createHash("sha256").update(seed).digest("hex");
  const chars = digest.slice(0, 32).split("");
  chars[14] = "4";
  chars[19] = ["8", "9", "a", "b"][parseInt(digest[32], 16) & 3];
  const hex = chars.join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
