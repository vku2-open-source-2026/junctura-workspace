// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0
// Browser download of a generated file. Nothing is written to a host path:
// the bytes stay in an object URL owned by the page and the anchor only names
// the file offered to the reader.
export function downloadBlob(name: string, blob: Blob): void {
  const create = globalThis.URL?.createObjectURL;
  if (typeof create !== "function") throw new Error("download_unsupported");
  const url = create.call(URL, blob);
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    globalThis.URL.revokeObjectURL?.(url);
  }
}

/** Downloads UTF-8 text with an explicit media type (the CSV builder adds its BOM). */
export function downloadText(name: string, text: string, type: string): void {
  downloadBlob(name, new Blob([text], { type }));
}
