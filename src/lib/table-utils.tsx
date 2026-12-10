import React from "react";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type VisibilityState,
  type PaginationState,
  type RowData,
  type TableMeta,
} from "@tanstack/react-table";
import type { FefRow } from "~/lib/types";
import type { RowProblem } from "~/lib/take-off-problems";
import {
  getMaterialsSectionRows,
  setMaterialsSectionRows,
} from "./materialsStore";
import { createDebug } from "./logger";
// Cell editors, CellSelect and their helpers live in `fef-cells`, and the
// pager and column filter in `table-controls`; both are re-exported here so
// existing `~/lib/table-utils` imports still resolve (this module is the
// public entry point for the FEF table).
import { TAKE_OFF_INITIAL_ROWS } from "./fef-cells";
import { TablePagination } from "./table-controls";
export * from "./fef-cells";
export * from "./table-controls";
// The shared type surface and the range-editing hook live in their own
// modules; both are re-exported here so `~/lib/table-utils` stays the public
// entry point for the FEF table and existing imports keep resolving.
import type {
  ColumnGroup,
  FefTableMeta,
  FefTableState,
  ServerPagination,
} from "./fef-table-types";
export * from "./fef-table-types";
import { useGridRangeEditing } from "./use-grid-range-editing";
import { useViewportFillHeight } from "./use-viewport-fill-height";
import {
  MAX_COL_WIDTH,
  MIN_COL_WIDTH,
  useColumnWidths,
} from "./fef-grid/column-widths";
import { FefTableRow, FillerRows } from "./fef-grid/row";
import { GridFindBar } from "./fef-grid/find-bar";
import {
  CellTooltip,
  useCellTooltip,
  type CellTooltipRenderer,
} from "./fef-grid/cell-tooltip";
import { useGridOptions } from "./fef-grid/grid-options";
import { GridHeader } from "./fef-grid/header";
import { GridContextMenu, SelectionStats } from "./fef-grid/selection-chrome";
export { useGridRangeEditing } from "./use-grid-range-editing";
export { __columnWidthStorage } from "./fef-grid/column-widths";

const debug = createDebug("fef");

// ── Shared FEF table state + content ────────────────────────────────────────

export function useFefTableState(
  opts: {
    initialRows?: FefRow[];
    /** Persists row data in the materials store under this key when set. */
    sectionKey?: string;
  } = {},
): FefTableState {
  const { initialRows, sectionKey } = opts;

  const [data, setDataState] = React.useState<FefRow[]>(() => {
    if (sectionKey) {
      const cached = getMaterialsSectionRows(sectionKey);
      if (cached) return cached;
    }
    return initialRows ?? TAKE_OFF_INITIAL_ROWS;
  });
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>(
    [],
  );

  const setData = React.useCallback<
    React.Dispatch<React.SetStateAction<FefRow[]>>
  >(
    (updater) => {
      setDataState((old) => {
        const next =
          typeof updater === "function"
            ? (updater as (p: FefRow[]) => FefRow[])(old)
            : updater;
        if (sectionKey) setMaterialsSectionRows(sectionKey, next);
        return next;
      });
    },
    [sectionKey],
  );

  return { data, setData, columnFilters, setColumnFilters };
}

/** A labeled band of columns for the two-row grouped header. `columnIds` are
 *  matched against leaf column ids; grouped columns must be contiguous in the
 *  column order and must not straddle the frozen-column boundary.
 *  `defaultCollapsed` opens the sheet with the group hidden. `banner: false`
 *  makes it a show/hide *toggle only* (a chip, no header band) — for logical
 *  groups whose columns aren't contiguous, like the computed Labor & Cost set. */

/** The computed labor/cost output columns — ID, Sub, Unit, Labor Factor/Hours/
 *  Rate, Total Cost. A non-contiguous logical group shown as a single toggle
 *  chip (was the standalone "Show Details" button). Hidden by default so the
 *  take-off opens as a lean input view. Columns absent on a given sheet are
 *  simply ignored by the visibility toggle. */
export const LABOR_COST_GROUP: ColumnGroup = {
  label: "Labor & Cost",
  banner: false,
  defaultCollapsed: true,
  // "id" is deliberately NOT here. It used to be, which meant the CBS code was
  // hidden by default along with the computed columns — tolerable only while
  // the Name cell rendered "code: name" and carried the code itself. Now that
  // Name shows just the name, the code has to be a column of its own, always
  // visible and frozen beside it.
  columnIds: [
    "sub",
    "unit",
    "laborFactor",
    "laborHours",
    "unitHours",
    "laborRate",
    "totalCost",
    "unitRate",
  ],
};

export function FefTableContent({
  state,
  meta,
  columns,
  columnGroups,
  onToggleGroup,
  serverPagination,
  columnVisibility,
  onColumnVisibilityChange,
  minRows,
  getRowProblems,
  enableRangeEditing,
  columnWidthKey,
  frozenColumnCount = 0,
  frozenThroughColumnId,
  cellTooltip,
}: {
  state: FefTableState;
  meta?: FefTableMeta;
  columns: ColumnDef<FefRow, string>[];
  /** When set, renders an Excel-style banner row of group labels above the
   *  column headers. Omit for a plain single-row header. */
  columnGroups?: ColumnGroup[];
  /** Clicking a group banner calls this with the group label — used to collapse
   *  the group (owner hides its columns). Omit to make banners non-interactive. */
  onToggleGroup?: (label: string) => void;
  serverPagination?: ServerPagination;
  columnVisibility?: VisibilityState;
  onColumnVisibilityChange?: React.Dispatch<
    React.SetStateAction<VisibilityState>
  >;
  /** Pads the table with blank visual rows so it always appears at least
   *  this many rows tall. Useful for keeping the Take Off table close to
   *  viewport height even when only a few real rows exist. */
  minRows?: number;
  /**
   * Optional per-row validator: what's wrong with the row, if anything. A row
   * with problems is tinted red and the cells to fix are outlined. Take Off
   * passes this; other sections leave it undefined and render unmarked.
   */
  getRowProblems?: (row: FefRow, meta?: FefTableMeta) => RowProblem[];
  /**
   * Enables Excel-style range editing on the grid: Shift+Click / Shift+Arrow
   * to select a rectangle, Ctrl+C / Ctrl+V to copy-paste (including to and
   * from Excel), Ctrl+D and the corner fill handle to fill down, and Delete
   * to clear. Only the Take Off sheet opts in.
   */
  enableRangeEditing?: boolean;
  /**
   * Enables drag-to-resize column edges and remembers the widths under this
   * key (localStorage, per sheet). Omit to keep fixed widths.
   */
  columnWidthKey?: string;
  /** Number of leading visible columns to freeze (pin) horizontally, in
   *  addition to the always-frozen row-number gutter. 0 = none. */
  frozenColumnCount?: number;
  /**
   * Freeze through this column instead of a fixed count — every visible
   * column up to and including it stays pinned.
   *
   * A count is positional, so it silently freezes something else whenever
   * column visibility changes: the take-off froze through Name only while ID
   * was hidden inside a collapsed group, and expanding that group pushed Name
   * out of the frozen set and off-screen. Naming the column makes the intent
   * ("keep the row identifiable") survive a visibility change.
   *
   * Falls back to `frozenColumnCount` when the column is not currently visible.
   */
  frozenThroughColumnId?: string;
  /**
   * A tooltip for a cell the pointer rests on: return what to show, or null
   * for none. Off unless given. The Craft Labor table uses it to summarize
   * every row sharing the hovered value.
   */
  cellTooltip?: CellTooltipRenderer;
}) {
  const { data, setData, columnFilters, setColumnFilters } = state;
  const [localPageIndex, setLocalPageIndex] = React.useState(0);

  // Any filter change re-cuts the pages under the reader, so page 4 of the
  // unfiltered sheet is usually past the end of the filtered one — an empty
  // grid that reads as "the filter matched nothing". Go back to the first
  // page of the new result set instead.
  React.useEffect(() => {
    setLocalPageIndex(0);
  }, [columnFilters]);

  const {
    columnSizing,
    handleColumnSizingChange,
    resetColumnWidth,
    resizable,
  } = useColumnWidths(columnWidthKey);

  const pagination: PaginationState = serverPagination
    ? {
        pageIndex: serverPagination.pageIndex,
        pageSize: serverPagination.pageSize,
      }
    : { pageIndex: localPageIndex, pageSize: 25 };

  const { metaRev, writeCtx, mappedMeta } = useGridOptions(
    meta,
    columnVisibility,
  );

  const table = useReactTable({
    data,
    columns,
    manualPagination: !!serverPagination,
    pageCount: serverPagination
      ? Math.ceil(serverPagination.totalCount / serverPagination.pageSize)
      : undefined,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onColumnFiltersChange: setColumnFilters,
    onPaginationChange: (updater) => {
      const next =
        typeof updater === "function" ? updater(pagination) : updater;
      if (serverPagination) {
        serverPagination.onPageChange(next.pageIndex);
      } else {
        setLocalPageIndex(next.pageIndex);
      }
    },
    onColumnVisibilityChange,
    // "onEnd" commits the new width once, on mouse-up. "onChange" would push a
    // width through React state on every mousemove, re-rendering every cell of
    // every row — thousands of them on the take-off — for each frame of a drag.
    // The handle itself previews the drag by translating, so it still tracks
    // the cursor.
    enableColumnResizing: resizable,
    columnResizeMode: "onEnd",
    defaultColumn: { minSize: MIN_COL_WIDTH, maxSize: MAX_COL_WIDTH },
    onColumnSizingChange: handleColumnSizingChange,
    state: {
      columnFilters,
      pagination,
      columnSizing,
      ...(columnVisibility !== undefined && { columnVisibility }),
    },
    meta: {
      // Pass every caller-supplied field through untouched — the option lists,
      // the steel/piping lookups, areaOptions, and the selection state all live
      // on `meta`. Cells default these locally (`?? []` / `?? {}` / `?.`), so no
      // per-field defaults are needed here: a new `FefTableMeta` field flows
      // through automatically without editing this literal.
      ...meta,
      // The write context the cell editors derive through — see above.
      writeCtx,
      // Option lists pre-mapped once per grid, so a page of dropdown cells
      // doesn't each re-map the source.
      ...mappedMeta,
      updateData: (rowIndex: number, columnId: string, value: string) => {
        debug("updateData", { rowIndex, columnId, value });
        setData((old) =>
          old.map((row, index) =>
            index === rowIndex ? { ...row, [columnId]: value } : row,
          ),
        );
      },
      updateRow: (rowIndex: number, updates: Record<string, string>) => {
        debug("updateRow", { rowIndex, updates });
        setData((old) =>
          old.map((row, index) =>
            index === rowIndex ? { ...row, ...updates } : row,
          ),
        );
      },
      deleteRow:
        meta?.deleteRow ??
        ((rowIndex: number) => {
          setData((old) => old.filter((_, index) => index !== rowIndex));
        }),
    } satisfies TableMeta<RowData>,
  });

  // Resolved against the CURRENT visible columns, so hiding or showing a
  // column ahead of the anchor moves the freeze boundary with it.
  const visibleLeafIds = table.getVisibleLeafColumns().map((c) => c.id);
  const frozenCount = React.useMemo(() => {
    if (!frozenThroughColumnId) return frozenColumnCount;
    const at = visibleLeafIds.indexOf(frozenThroughColumnId);
    return at === -1 ? frozenColumnCount : at + 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frozenThroughColumnId, frozenColumnCount, visibleLeafIds.join(",")]);

  const {
    gridRef,
    rows,
    frozen,
    rangeSel,
    rangeHandlers,
    onGridKeyDown,
    onGridPaste,
    stats,
    fmtStat,
    menu,
    menuCopy,
    menuCut,
    menuPaste,
    menuClear,
    menuInsert,
    menuDeleteRows,
    selectedRowCount,
    find,
    setFind,
    findIndex,
    setFindIndex,
    matches,
    goToMatch,
    doReplaceOne,
    doReplaceAll,
    sortState,
    onColSort,
    onColHeaderClick,
    onSelectAll,
  } = useGridRangeEditing({
    enableRangeEditing: !!enableRangeEditing,
    data,
    setData,
    table,
    meta,
    writeCtx,
    serverPagination,
    setLocalPageIndex,
    frozenColumnCount: frozenCount,
  });

  // Reserve room below the pane for the pager and the selection status line,
  // both of which sit outside it.
  const gridMaxHeight = useViewportFillHeight(gridRef, { reserve: 116 });
  const tooltip = useCellTooltip(cellTooltip !== undefined);

  return (
    <div>
      {find && (
        <GridFindBar
          find={find}
          setFind={setFind}
          findIndex={findIndex}
          setFindIndex={setFindIndex}
          matchCount={matches.length}
          goToMatch={goToMatch}
          doReplaceOne={doReplaceOne}
          doReplaceAll={doReplaceAll}
        />
      )}
      <div
        ref={gridRef}
        // Focusable but not a tab stop, so the header/gutter click and
        // fill-handle handlers can park focus here and keep the range shortcuts
        // (Ctrl+D fill down, Ctrl+C/V, Delete) inside the grid instead of
        // letting the browser take them.
        tabIndex={enableRangeEditing ? -1 : undefined}
        // Capped to the space between here and the bottom of the viewport, so
        // the horizontal scrollbar stays on screen instead of sitting below the
        // last row. The cap is also what gives the `sticky` header row (and the
        // frozen columns' `sticky left`) a container with room to scroll —
        // without it they had nothing to stick to. A sheet shorter than the cap
        // is unaffected: `max-height` only ever clips.
        style={{ maxHeight: gridMaxHeight }}
        className="overflow-auto focus:outline-none"
        onKeyDownCapture={enableRangeEditing ? onGridKeyDown : undefined}
        onPaste={enableRangeEditing ? onGridPaste : undefined}
        {...tooltip.handlers}
      >
        <table className="w-full border-collapse text-sm">
          <GridHeader
            table={table}
            data={data}
            columnGroups={columnGroups}
            frozenCount={frozenCount}
            frozen={frozen}
            onToggleGroup={onToggleGroup}
            enableRangeEditing={enableRangeEditing}
            onSelectAll={onSelectAll}
            onColHeaderClick={onColHeaderClick}
            onColSort={onColSort}
            sortState={sortState}
            resizable={resizable}
            resetColumnWidth={resetColumnWidth}
          />
          <tbody>
            {rows.map((row, i) => {
              const inRange =
                rangeSel != null &&
                row.index >= rangeSel.minRow &&
                row.index <= rangeSel.maxRow;
              return (
                <FefTableRow
                  key={row.id}
                  row={row}
                  rowIndex={i}
                  // `row.index`, not the loop counter: the memo comparator uses
                  // this to decide whether the row's checkbox needs repainting,
                  // and the cell itself reads selection by `row.index`. They
                  // diverge whenever the visible rows aren't the whole sheet —
                  // page 2, or any active filter — and a stale hint means a
                  // click that doesn't visibly tick the box.
                  selected={meta?.selectedRowIndices?.has(row.index) ?? false}
                  metaRev={metaRev}
                  meta={meta}
                  getRowProblems={getRowProblems}
                  selMin={inRange ? rangeSel!.minCol : -1}
                  selMax={inRange ? rangeSel!.maxCol : -1}
                  selBottom={inRange && row.index === rangeSel!.maxRow}
                  rangeHandlers={enableRangeEditing ? rangeHandlers : undefined}
                  frozen={frozen}
                />
              );
            })}
            {minRows !== undefined && (
              <FillerRows table={table} frozen={frozen} minRows={minRows} />
            )}
          </tbody>
        </table>
      </div>
      {/* Outside the scroll pane: the pager used to live inside it, so on a
          wide sheet it slid off to the right along with the columns. */}
      <TablePagination
        table={table}
        totalCount={serverPagination?.totalCount}
      />
      {cellTooltip && (
        <CellTooltip
          hovered={tooltip.hovered}
          table={table}
          rows={data}
          render={cellTooltip}
        />
      )}
      {stats && stats.count > 0 && (
        <SelectionStats stats={stats} fmtStat={fmtStat} />
      )}
      {menu && (
        <GridContextMenu
          menu={menu}
          selectedRowCount={selectedRowCount}
          menuCut={menuCut}
          menuCopy={menuCopy}
          menuPaste={menuPaste}
          menuInsert={menuInsert}
          menuDeleteRows={menuDeleteRows}
          menuClear={menuClear}
        />
      )}
    </div>
  );
}
