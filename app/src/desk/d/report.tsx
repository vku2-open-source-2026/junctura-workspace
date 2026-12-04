// SPDX-FileCopyrightText: 2026 Junctura Contributors
// SPDX-License-Identifier: Apache-2.0

import { Button, Card, formatNumber } from "@junctura/ui";
import { usePack } from "../../pack/data";
import { downloadText } from "../../download";
import { useLabel } from "../context";
import { DeskLoading } from "../states";
import { deskStrings as s } from "../strings";
import { dataStrings as d } from "./strings";
import {
  dimensionTitle,
  groupValueLabel,
  operationsCsv,
  orderedGroups,
  sourceSummary,
  type OperationsDimension,
  type OperationsSource,
  type OperationsSummary,
} from "./reporting";

/** The replayable source of one aggregate figure: a short human line plus the exact Gateway query. */
function SourceNote({ source, query }: { source: OperationsSource; query: string }) {
  return (
    <div className="mt-3 border-t border-line pt-2 text-xs text-muted">
      <p>{d.report.source}: DX-OS · {sourceSummary(source)}</p>
      <details className="mt-1">
        <summary className="cursor-pointer font-medium text-ink-2">{d.report.sourceQuery}</summary>
        <code className="mt-1 block break-all font-mono text-[11px] text-ink-2">{query}</code>
      </details>
    </div>
  );
}

/** One dimension table, in the exact order the CSV uses. */
function DimensionTable({ dimension }: { dimension: OperationsDimension }) {
  const pack = usePack();
  const label = useLabel();
  const groups = orderedGroups(dimension.id, dimension.items);
  return (
    <div className="rounded-lg border border-line bg-surface p-4">
      <h3 className="text-sm font-semibold">{dimensionTitle(dimension.id)}</h3>
      {groups.length === 0 ? (
        <p className="mt-2 text-sm text-ink-2">{d.report.none}</p>
      ) : (
        <table className="mt-2 w-full text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
            <tr>
              <th scope="col" className="py-2 font-medium">{d.report.columnValue}</th>
              <th scope="col" className="py-2 text-right font-medium">{d.report.columnCount}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {groups.map(group => (
              <tr key={`${dimension.id}-${group.key.map(String).join("|")}`}>
                <td className="py-2 pr-3">{groupValueLabel(dimension.id, group, pack, label)}</td>
                <td className="py-2 text-right font-semibold tabular-nums">{formatNumber(group.count)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <SourceNote source={dimension.source} query={dimension.query} />
    </div>
  );
}

/**
 * The operations report: counts by status, record type, sender unit, receiver
 * unit and UTC start day. Every figure is a DX-OS aggregate answer for the
 * caller's own scope; the source of each figure is shown and the CSV is built
 * from these same rows, so the spreadsheet cannot drift from the screen. A
 * failed load shows its own refusal instead of fake zeros, and never takes
 * down the rest of the page.
 */
export function OperationsReport({ summary, error = null, onRetry }: {
  summary: OperationsSummary | null;
  error?: unknown;
  onRetry?: () => void;
}) {
  const pack = usePack();
  const label = useLabel();
  if (error != null) {
    return (
      <Card title={d.report.title} className="mt-4">
        <p role="alert" className="text-sm font-medium text-danger">{d.report.failed}</p>
        <div className="mt-3">
          <Button variant="secondary" onClick={onRetry}>{s.errors.retry}</Button>
        </div>
      </Card>
    );
  }
  if (summary === null) {
    return (
      <Card title={d.report.title} className="mt-4">
        <DeskLoading lines={4} />
      </Card>
    );
  }
  const download = () => {
    const stamp = summary.generatedAt.replace(/[:.]/g, "-");
    downloadText(`bao-cao-dieu-hanh-${stamp}.csv`, operationsCsv(summary, pack, label), "text/csv;charset=utf-8");
  };
  return (
    <Card
      title={d.report.title}
      actions={<Button variant="secondary" onClick={download}>{d.report.download}</Button>}
      className="mt-4"
    >
      <p className="text-sm text-ink-2">{d.report.lead}</p>
      <div className="mt-4 rounded-lg border border-line bg-surface-2/60 p-4">
        <p className="text-sm text-muted">{d.report.total}</p>
        <p className="mt-1 text-3xl font-bold tabular-nums">{formatNumber(summary.total.count)}</p>
        <p className="mt-1 text-xs text-muted">{d.report.resource}: <code className="font-mono">{summary.resource}</code></p>
        <SourceNote source={summary.total.source} query={summary.total.query} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {summary.dimensions.map(dimension => <DimensionTable key={dimension.id} dimension={dimension} />)}
      </div>
    </Card>
  );
}
