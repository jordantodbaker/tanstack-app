/**
 * The take-off grid's sticky header: the grouped banner row, when the sheet
 * has column groups, and the column headers with their sort, select, resize
 * and filter controls.
 */
import { flexRender, type Table } from "@tanstack/react-table";
import type { FefRow } from "~/lib/types";
import type { ColumnGroup } from "~/lib/fef-table-types";
import type { useGridRangeEditing } from "~/lib/use-grid-range-editing";
import { ColumnFilter } from "~/lib/table-controls";

/** Height (px) of the grouped-header banner row; the column-header row sticks
 *  directly below it. */
const BANNER_HEIGHT = 28;

export type BannerSegment = {
  label: string;
  startIndex: number;
  span: number;
  frozen: boolean;
};

/**
 * Grouped-header banner segments, computed from the *visible* leaf columns so
 * hidden columns collapse and empty groups disappear. Consecutive non-frozen
 * columns sharing a group label coalesce into one banner cell; frozen columns
 * stay 1:1 with the leaf header so each keeps its own sticky-left offset.
 * Null when no group has a banner.
 */
export function gridBannerSegments(
  columnGroups: ColumnGroup[] | undefined,
  leafIds: readonly string[],
  frozenCount: number,
): BannerSegment[] | null {
  if (!columnGroups || columnGroups.length === 0) return null;
  const groupOf = new Map<string, string>();
  for (const g of columnGroups) {
    if (g.banner === false) continue; // chip-only groups don't get a band
    for (const id of g.columnIds) groupOf.set(id, g.label);
  }
  if (groupOf.size === 0) return null; // no banner groups → no banner row
  const segs: BannerSegment[] = [];
  for (let i = 0; i < leafIds.length; i++) {
    const label = groupOf.get(leafIds[i]) ?? "";
    const isFrozen = i < frozenCount;
    const last = segs[segs.length - 1];
    if (!isFrozen && last && !last.frozen && last.label === label) {
      last.span += 1;
    } else {
      segs.push({ label, startIndex: i, span: 1, frozen: isFrozen });
    }
  }
  return segs;
}

type RangeEditing = ReturnType<typeof useGridRangeEditing>;

export function GridHeader({
  table,
  data,
  columnGroups,
  frozenCount,
  frozen,
  onToggleGroup,
  enableRangeEditing,
  onSelectAll,
  onColHeaderClick,
  onColSort,
  sortState,
  resizable,
  resetColumnWidth,
}: {
  table: Table<FefRow>;
  /** The whole sheet, for the column filters' value lists. */
  data: FefRow[];
  columnGroups?: ColumnGroup[];
  frozenCount: number;
  frozen: RangeEditing["frozen"];
  onToggleGroup?: (label: string) => void;
  enableRangeEditing?: boolean;
  onSelectAll: RangeEditing["onSelectAll"];
  onColHeaderClick: RangeEditing["onColHeaderClick"];
  onColSort: RangeEditing["onColSort"];
  sortState: RangeEditing["sortState"];
  resizable: boolean;
  resetColumnWidth: (columnId: string) => void;
}) {
  const bannerSegments = gridBannerSegments(
    columnGroups,
    table.getVisibleLeafColumns().map((c) => c.id),
    frozenCount,
  );
  const headerTop = bannerSegments ? BANNER_HEIGHT : 0;
  return (
    <thead>
      {bannerSegments && (
        <tr className="bg-gray-200">
          <th
            style={{
              width: 44,
              minWidth: 44,
              height: BANNER_HEIGHT,
              top: 0,
            }}
            className="sticky left-0 z-30 bg-gray-200 border border-gray-300"
          />
          {bannerSegments.map((seg) => {
            const fz = seg.frozen ? (frozen?.[seg.startIndex] ?? null) : null;
            const clickable = !!seg.label && !!onToggleGroup;
            return (
              <th
                key={seg.startIndex}
                colSpan={seg.span}
                onClick={clickable ? () => onToggleGroup(seg.label) : undefined}
                title={clickable ? `Collapse ${seg.label}` : undefined}
                style={
                  fz
                    ? {
                        position: "sticky",
                        top: 0,
                        left: fz.left,
                        width: fz.width,
                        minWidth: fz.width,
                        height: BANNER_HEIGHT,
                        zIndex: 30,
                      }
                    : { top: 0, height: BANNER_HEIGHT }
                }
                className={`sticky z-20 bg-gray-200 border border-gray-300 px-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-600${
                  clickable ? " cursor-pointer hover:bg-gray-300" : ""
                }`}
              >
                {seg.label}
                {clickable && <span className="ml-1 text-slate-400">▾</span>}
              </th>
            );
          })}
        </tr>
      )}
      {table.getHeaderGroups().map((headerGroup) => (
        <tr key={headerGroup.id} className="bg-gray-100">
          <th
            onClick={enableRangeEditing ? onSelectAll : undefined}
            title={enableRangeEditing ? "Select all" : undefined}
            style={{ width: 44, minWidth: 44, top: headerTop }}
            className={`sticky left-0 z-30 select-none bg-gray-100 border border-gray-300 px-1 align-bottom${
              enableRangeEditing ? " cursor-pointer" : ""
            }`}
          />
          {headerGroup.headers.map((header, colIndex) => {
            const fz = frozen?.[colIndex] ?? null;
            return (
              <th
                key={header.id}
                style={
                  fz
                    ? {
                        position: "sticky",
                        top: headerTop,
                        left: fz.left,
                        width: fz.width,
                        minWidth: fz.width,
                        zIndex: 30,
                      }
                    : {
                        top: headerTop,
                        minWidth: header.column.getSize(),
                        // A resizable column also pins `width`. `minWidth`
                        // alone only ever grows a column: with the table at
                        // w-full the browser hands out slack space, so
                        // dragging an edge left would change the number and
                        // nothing on screen.
                        ...(resizable && {
                          width: header.column.getSize(),
                        }),
                      }
                }
                className="sticky z-20 bg-gray-100 border border-gray-300 px-2 py-2 text-left font-semibold align-bottom"
              >
                {resizable && header.column.getCanResize() && (
                  <div
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={`Resize ${header.column.id}`}
                    title="Drag to resize · double-click to reset"
                    onMouseDown={header.getResizeHandler()}
                    onTouchStart={header.getResizeHandler()}
                    onDoubleClick={() => resetColumnWidth(header.column.id)}
                    // Keep the drag off the header's own click handlers —
                    // the column-select span sits right beside it.
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      transform: header.column.getIsResizing()
                        ? `translateX(${
                            table.getState().columnSizingInfo.deltaOffset ?? 0
                          }px)`
                        : undefined,
                    }}
                    className={`absolute right-0 top-0 z-40 h-full w-1.5 cursor-col-resize touch-none select-none ${
                      header.column.getIsResizing()
                        ? "bg-blue-500"
                        : "hover:bg-blue-400/60"
                    }`}
                  />
                )}
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-1 leading-tight">
                    <span
                      className={
                        enableRangeEditing
                          ? "cursor-pointer hover:text-blue-700"
                          : undefined
                      }
                      onClick={
                        enableRangeEditing
                          ? () => onColHeaderClick(colIndex)
                          : undefined
                      }
                      title={enableRangeEditing ? "Select column" : undefined}
                    >
                      {flexRender(
                        header.column.columnDef.header,
                        header.getContext(),
                      )}
                    </span>
                    {header.column.id !== "__select" &&
                      header.column.id !== "delete" && (
                        <button
                          type="button"
                          onClick={() => onColSort(header.column.id)}
                          title="Sort by this column"
                          aria-label="Sort by this column"
                          // A 24px hit area around the glyph; the negative
                          // margins keep the header row the height it was.
                          className="ml-auto -my-1 -mr-1 inline-flex size-6 shrink-0 items-center justify-center rounded text-xs text-gray-400 hover:bg-slate-100 hover:text-blue-700"
                        >
                          {sortState?.colId === header.column.id
                            ? sortState.dir === "asc"
                              ? "▲"
                              : "▼"
                            : "⇅"}
                        </button>
                      )}
                  </div>
                  <ColumnFilter column={header.column} data={data} />
                </div>
              </th>
            );
          })}
        </tr>
      ))}
    </thead>
  );
}
