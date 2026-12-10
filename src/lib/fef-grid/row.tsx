/**
 * One body row of the take-off grid, memoized, and the blank filler rows that
 * pad a short sheet.
 */
import React from "react";
import { flexRender, type Row, type Table } from "@tanstack/react-table";
import type { FefRow } from "~/lib/types";
import type {
  FefTableMeta,
  FrozenColumn,
  RangeRowHandlers,
} from "~/lib/fef-table-types";
import type { RowProblem } from "~/lib/take-off-problems";

/**
 * Sticky-left CSS for a frozen (pinned leading) data cell, or the default
 * min-width style for a non-frozen one. Shared by the memoized data rows and
 * the filler rows so their frozen offsets can never drift apart.
 */
export function cellFreezeStyle(
  fz: FrozenColumn | null,
  fallbackWidth: number,
): React.CSSProperties {
  return fz
    ? {
        position: "sticky",
        left: fz.left,
        width: fz.width,
        minWidth: fz.width,
        zIndex: 10,
      }
    : { minWidth: fallbackWidth };
}

/**
 * Memoized table row. The big perf win for the FEF / Piping take-off: with
 * 50+ rows × ~20 cells each, an unmemoized typing burst re-renders every
 * cell on every keystroke because the parent's `data` array reference flips
 * on each immutable update. The memo's comparator skips re-render when the
 * underlying row data and zebra position are unchanged — so only the row
 * actually being edited (and any rows that genuinely shifted) re-render.
 *
 * Trade-off: if `table.options.meta` legitimately changes (e.g. the
 * `cbsOptions` query finishes loading after the table has mounted), rows
 * already rendered with stale meta would otherwise keep their old dropdown
 * contents until their underlying data changes. The `metaRev` prop is a
 * memoized identity that flips whenever a query-derived meta array
 * (roleOptions, cbsOptions, etc.) changes reference — including it in the
 * comparator forces every row to re-render with fresh meta after a refetch,
 * without giving up the per-keystroke memoization win for editing.
 */
export const FefTableRow = React.memo(
  function FefTableRow({
    row,
    rowIndex,
    selected: _selected,
    metaRev: _metaRev,
    meta,
    getRowProblems,
    selMin,
    selMax,
    selBottom,
    rangeHandlers,
    frozen,
  }: {
    row: Row<FefRow>;
    rowIndex: number;
    /** Participates in the memo comparator so a selection toggle re-renders
     *  just this row. Cells read selection state from `table.options.meta`. */
    selected: boolean;
    /** Memo-only identity that flips when the meta arrays sourced from
     *  queries (roleOptions, cbsOptions, etc.) change reference. */
    metaRev: object;
    /** The lookups `getRowProblems` reads. Not in the comparator: `metaRev`
     *  flips whenever one of them does. */
    meta?: FefTableMeta;
    getRowProblems?: (row: FefRow, meta?: FefTableMeta) => RowProblem[];
    /** Inclusive visible-column range selected on THIS row, or -1/-1 when the
     *  row is outside the current range selection. Primitives so the memo
     *  comparator skips rows whose selection didn't change. */
    selMin: number;
    selMax: number;
    /** True when this is the bottom row of the selection (renders the fill
     *  handle on its right-most selected cell). */
    selBottom: boolean;
    /** Present only when range editing is enabled on this table. */
    rangeHandlers?: RangeRowHandlers;
    /** Sticky-left offset+width per visible column (null = not frozen). Stable
     *  ref (memoized) so it doesn't defeat the row memo. */
    frozen?: (FrozenColumn | null)[];
  }) {
    void _selected;
    void _metaRev;
    const problems = getRowProblems?.(row.original, meta) ?? [];
    const invalid = problems.length > 0;
    const problemColumns = new Set(problems.flatMap((p) => p.columns));
    // Invalid rows get a faint red wash + thicker red left border so they
    // stand out against the alternating zebra without obscuring the inputs.
    const baseBg = rowIndex % 2 === 0 ? "bg-white" : "bg-gray-50";
    const rowClass = invalid
      ? `${baseBg} bg-red-50 border-l-4 border-l-red-500`
      : baseBg;
    return (
      <tr className={rowClass}>
        <td
          aria-hidden="true"
          onClick={
            rangeHandlers
              ? () => rangeHandlers.onRowHeaderClick(row.index)
              : undefined
          }
          // The row's cells say this in the grid's own tooltip; the gutter is
          // not a cell, so it says it here.
          title={
            invalid
              ? problems.map((p) => p.message).join("\n")
              : rangeHandlers
                ? "Select row"
                : undefined
          }
          style={{ width: 44, minWidth: 44 }}
          className={`sticky left-0 z-10 select-none border border-gray-300 bg-gray-100 px-1 text-center text-xs ${
            invalid ? "font-semibold text-red-600" : "text-gray-500"
          }${
            rangeHandlers ? " cursor-pointer hover:bg-gray-200" : ""
          }`}
        >
          {row.index + 1}
        </td>
        {row.getVisibleCells().map((cell, colIndex) => {
          const inSel = selMin >= 0 && colIndex >= selMin && colIndex <= selMax;
          const isFillCorner = selBottom && colIndex === selMax;
          const fz = frozen?.[colIndex] ?? null;
          const toFix = problemColumns.has(cell.column.id);
          return (
            <td
              key={cell.id}
              data-row={row.index}
              data-col={colIndex}
              style={cellFreezeStyle(fz, cell.column.getSize())}
              className={`relative border border-gray-300${
                fz ? ` ${baseBg}` : ""
              }${
                inSel
                  ? " outline outline-1 -outline-offset-1 outline-blue-500"
                  : toFix
                    ? " outline outline-2 -outline-offset-2 outline-red-500"
                    : ""
              }`}
              onMouseDown={
                rangeHandlers
                  ? (e) =>
                      rangeHandlers.onCellPointerDown(row.index, colIndex, e)
                  : undefined
              }
              onFocusCapture={
                rangeHandlers
                  ? () => rangeHandlers.onCellFocus(row.index, colIndex)
                  : undefined
              }
              onContextMenu={
                rangeHandlers
                  ? (e) =>
                      rangeHandlers.onCellContextMenu(row.index, colIndex, e)
                  : undefined
              }
            >
              {flexRender(cell.column.columnDef.cell, cell.getContext())}
              {inSel && (
                // Translucent wash above the cell's own input so the selection
                // reads over the white editors; pointer-events-none keeps
                // typing/clicking working through it.
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 z-[1] bg-blue-400/15"
                />
              )}
              {isFillCorner && rangeHandlers && (
                <span
                  aria-hidden="true"
                  title="Drag to fill down"
                  onMouseDown={rangeHandlers.onFillHandleDown}
                  className="absolute -bottom-[3px] -right-[3px] z-[2] h-2 w-2 cursor-crosshair border border-white bg-blue-600"
                />
              )}
            </td>
          );
        })}
      </tr>
    );
  },
  (prev, next) =>
    // Reference-equality on `row.original` is correct because the FEF state
    // setter does immutable updates: only the edited row gets a new object;
    // sibling rows keep the same reference. `getRowProblems` is expected
    // to be a stable module-level function (e.g. `takeOffRowProblems`).
    // `selected` participates so a checkbox toggle re-renders just the
    // affected row, not every row in the table. `metaRev` flips only when a
    // query-derived meta array changes reference, so query refetches (e.g.
    // an admin added a Role) re-render every row's dropdowns with fresh
    // options without disturbing the editing-speed memoization. The sel*
    // primitives re-render only the rows whose range-selection changed;
    // `rangeHandlers` is a stable object.
    prev.row.original === next.row.original &&
    prev.rowIndex === next.rowIndex &&
    prev.selected === next.selected &&
    prev.metaRev === next.metaRev &&
    prev.getRowProblems === next.getRowProblems &&
    prev.selMin === next.selMin &&
    prev.selMax === next.selMax &&
    prev.selBottom === next.selBottom &&
    prev.rangeHandlers === next.rangeHandlers &&
    prev.frozen === next.frozen,
);

/**
 * Blank rows after the last real one, so a short sheet still reads as a grid
 * `minRows` tall. Hidden from assistive tech; numbered and zebra-striped to
 * continue the sheet.
 */
export function FillerRows({
  table,
  frozen,
  minRows,
}: {
  table: Table<FefRow>;
  frozen?: (FrozenColumn | null)[];
  minRows: number;
}) {
  return (
    <>
      {Array.from(
        {
          length: Math.max(0, minRows - table.getRowModel().rows.length),
        },
        (_, i) => {
          const overallIdx = table.getRowModel().rows.length + i;
          const visibleColumns = table.getVisibleLeafColumns();
          return (
            <tr
              key={`__filler-${i}`}
              aria-hidden="true"
              className={overallIdx % 2 === 0 ? "bg-white" : "bg-gray-50"}
            >
              <td
                style={{ width: 44, minWidth: 44 }}
                className="sticky left-0 z-10 border border-gray-300 bg-gray-100 px-1 text-center text-xs text-gray-400"
              >
                {overallIdx + 1}
              </td>
              {visibleColumns.map((col, colIndex) => {
                const fz = frozen?.[colIndex] ?? null;
                return (
                  <td
                    key={col.id}
                    style={cellFreezeStyle(fz, col.getSize())}
                    className={`border border-gray-300 px-3 py-2${
                      fz
                        ? overallIdx % 2 === 0
                          ? " bg-white"
                          : " bg-gray-50"
                        : ""
                    }`}
                  >
                    &nbsp;
                  </td>
                );
              })}
            </tr>
          );
        },
      )}
    </>
  );
}
