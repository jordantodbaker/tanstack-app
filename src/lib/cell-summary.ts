/**
 * "Everything in this table like this cell": the totals behind the Craft
 * Labor hover summary. Hover "Mason" in the Role column and you get every
 * Mason row in the table — how many, their hours and labor cost, the average
 * rate, and the quantities by unit — with each total's share of the table.
 *
 * Only columns that name a category summarize. A number ("133" in Quantity)
 * or a free-text note isn't a group anyone asks about, so those return null
 * and show no tooltip.
 *
 * Pure: the grid's tooltip calls it with the table's rows.
 */
import type { CbsOption, FefRow } from "./types";
import { computeTotalCost } from "./fef-derive";
import { isBlankId, isUntouchedBlankRow } from "./fef-helpers";
import { computeBoreSize } from "./utils";

export type CellSummaryCtx = {
  /** The catalog by code, for the item's name and unit as the cells show them. */
  cbsByCode?: ReadonlyMap<string, CbsOption>;
};

type Grouping = {
  /** What the column is, for the tooltip's heading. */
  label: string;
  /** The value a row is grouped by; "" when it has none (no tooltip). */
  keyOf: (row: FefRow, ctx: CellSummaryCtx) => string;
  /** How the value reads in the tooltip, when that differs from the key. */
  display?: (key: string, ctx: CellSummaryCtx, row: FefRow) => string;
};

const byItem: Grouping = {
  label: "CBS item",
  // By code, not by the name text: two items can share a name.
  keyOf: (r) => (isBlankId(r.id) ? "" : r.id),
  // The catalog's name, else the row's stored one — as the Name cell does;
  // the Craft Labor grid isn't handed the catalog.
  display: (code, ctx, row) => {
    const name = ctx.cbsByCode?.get(code)?.name || row.name;
    return name ? `${code} — ${name}` : code;
  },
};

const field =
  (f: keyof FefRow) =>
  (r: FefRow): string =>
    String(r[f] ?? "").trim();

/** The columns a cell can be summarized by, keyed by column id. */
export const SUMMARY_COLUMNS: Readonly<Record<string, Grouping>> = {
  id: byItem,
  name: byItem,
  role: { label: "Role", keyOf: field("role") },
  schedule: { label: "Schedule", keyOf: field("schedule") },
  unit: {
    label: "Unit",
    // The unit the cell shows: the catalog's, else the row's own.
    keyOf: (r, ctx) => (ctx.cbsByCode?.get(r.id)?.uom ?? r.unit).trim(),
  },
  sub: {
    label: "Sub",
    keyOf: (r) => (r.sub === "true" ? "Subcontracted" : "Self-performed"),
  },
  shopField: { label: "Shop / Field", keyOf: field("shopField") },
  weldGroupDescription: {
    label: "Weld group",
    keyOf: field("weldGroupDescription"),
  },
  size: { label: "Size", keyOf: field("size") },
  pipeCategory: {
    label: "Pipe category",
    keyOf: (r) => computeBoreSize(r.size).trim(),
  },
};

export type CellSummary = {
  /** The column's name ("Role") and the hovered value ("Mason"). */
  column: string;
  value: string;
  rows: number;
  totalRows: number;
  hours: number;
  totalHours: number;
  cost: number;
  totalCost: number;
  /** Labor cost over the hours that have a rate; null when none do. */
  avgRate: number | null;
  /** Quantity summed per unit, largest first — units don't add across. */
  quantities: { unit: string; quantity: number }[];
  /** Distinct CBS items among the matching rows (not shown when grouping by item). */
  items: number;
};

const num = (s: string): number => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : 0;
};

/**
 * The summary for `row`'s value in `columnId`, over `rows`; null when the
 * column isn't a category or the cell is empty.
 */
export function summarizeCell(
  rows: readonly FefRow[],
  columnId: string,
  row: FefRow,
  ctx: CellSummaryCtx = {},
): CellSummary | null {
  const grouping = SUMMARY_COLUMNS[columnId];
  if (!grouping || isUntouchedBlankRow(row)) return null;
  const key = grouping.keyOf(row, ctx);
  if (key === "") return null;

  const live = rows.filter((r) => !isUntouchedBlankRow(r));
  let hours = 0;
  let totalHours = 0;
  let cost = 0;
  let totalCost = 0;
  let ratedHours = 0;
  let count = 0;
  const qty = new Map<string, number>();
  const items = new Set<string>();

  for (const r of live) {
    const h = num(r.laborHours);
    const c = num(computeTotalCost(r.laborHours, r.laborRate));
    totalHours += h;
    totalCost += c;
    if (grouping.keyOf(r, ctx) !== key) continue;
    count++;
    hours += h;
    cost += c;
    if (r.laborRate !== "") ratedHours += h;
    if (!isBlankId(r.id)) items.add(r.id);
    const q = parseFloat(r.quantity);
    if (Number.isFinite(q)) {
      const unit = SUMMARY_COLUMNS.unit.keyOf(r, ctx) || "(no unit)";
      qty.set(unit, (qty.get(unit) ?? 0) + q);
    }
  }

  return {
    column: grouping.label,
    value: grouping.display ? grouping.display(key, ctx, row) : key,
    rows: count,
    totalRows: live.length,
    hours,
    totalHours,
    cost,
    totalCost,
    avgRate: ratedHours > 0 ? cost / ratedHours : null,
    quantities: [...qty]
      .map(([unit, quantity]) => ({ unit, quantity }))
      .sort((a, b) => b.quantity - a.quantity),
    items: items.size,
  };
}
