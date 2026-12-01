import type { CellTooltipRenderer } from "~/lib/fef-grid/cell-tooltip";
import { summarizeCell, type CellSummary } from "~/lib/cell-summary";
import { formatCurrency, formatNumber, formatShare } from "~/lib/formatting";

/**
 * Craft Labor's hover summary: rest on "Mason" in the Role column and see
 * every Mason row in the table — how many, their hours and labor cost with
 * each one's share of the table, the average rate, and the quantities by
 * unit. Category columns only; see `SUMMARY_COLUMNS`.
 */
export const craftCellSummary: CellTooltipRenderer = ({
  row,
  columnId,
  rows,
  meta,
}) => {
  const summary = summarizeCell(rows, columnId, row, {
    cbsByCode: meta?.cbsByCode,
  });
  return summary ? <CraftLaborSummary summary={summary} /> : null;
};

export function CraftLaborSummary({ summary: s }: { summary: CellSummary }) {
  const byItem = s.column === "CBS item";
  return (
    <div className="space-y-1.5">
      <div>
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
          {s.column}
        </div>
        <div className="font-semibold text-slate-900">{s.value}</div>
        <div className="text-slate-500">
          {formatNumber(s.rows)} of {formatNumber(s.totalRows)} rows
          {!byItem && s.items > 0 && (
            <>
              {" · "}
              {formatNumber(s.items)} CBS item{s.items === 1 ? "" : "s"}
            </>
          )}
        </div>
      </div>
      <dl className="grid grid-cols-[auto_auto_auto] gap-x-3 gap-y-0.5 tabular-nums">
        <dt className="text-slate-500">Labor hours</dt>
        <dd className="text-right font-medium">{formatNumber(s.hours, 1)}</dd>
        <dd className="text-right text-slate-500">
          {formatShare(s.hours, s.totalHours)}
        </dd>
        <dt className="text-slate-500">Labor cost</dt>
        <dd className="text-right font-medium">{formatCurrency(s.cost)}</dd>
        <dd className="text-right text-slate-500">
          {formatShare(s.cost, s.totalCost)}
        </dd>
        <dt className="text-slate-500">Avg rate</dt>
        <dd className="text-right font-medium">
          {s.avgRate === null ? "—" : `${formatCurrency(s.avgRate)}/hr`}
        </dd>
        <dd />
      </dl>
      {s.quantities.length > 0 && (
        <div className="text-slate-500">
          Quantity:{" "}
          <span className="font-medium text-slate-700">
            {s.quantities
              .map((q) => `${formatNumber(q.quantity, 2)} ${q.unit}`)
              .join(" · ")}
          </span>
        </div>
      )}
    </div>
  );
}
