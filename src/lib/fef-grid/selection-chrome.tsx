/**
 * What the take-off grid shows about a range selection outside the cells: the
 * Excel-style status line (Sum, Average, Count) under the pager, and the
 * right-click menu.
 */
import type { useGridRangeEditing } from "~/lib/use-grid-range-editing";

type RangeEditing = ReturnType<typeof useGridRangeEditing>;

export function SelectionStats({
  stats,
  fmtStat,
}: {
  stats: NonNullable<RangeEditing["stats"]>;
  fmtStat: RangeEditing["fmtStat"];
}) {
  return (
    <div className="mt-1 flex flex-wrap justify-end gap-4 px-2 text-xs text-slate-600">
      {stats.numericCount > 0 && (
        <>
          <span>
            Sum:{" "}
            <span className="font-semibold text-slate-800">
              {fmtStat(stats.sum)}
            </span>
          </span>
          <span>
            Average:{" "}
            <span className="font-semibold text-slate-800">
              {fmtStat(stats.average)}
            </span>
          </span>
        </>
      )}
      <span>
        Count:{" "}
        <span className="font-semibold text-slate-800">{stats.count}</span>
      </span>
    </div>
  );
}

export function GridContextMenu({
  menu,
  selectedRowCount,
  menuCut,
  menuCopy,
  menuPaste,
  menuInsert,
  menuDeleteRows,
  menuClear,
}: {
  menu: NonNullable<RangeEditing["menu"]>;
  selectedRowCount: number;
} & Pick<
  RangeEditing,
  | "menuCut"
  | "menuCopy"
  | "menuPaste"
  | "menuInsert"
  | "menuDeleteRows"
  | "menuClear"
>) {
  return (
    <div
      style={{ top: menu.y, left: menu.x }}
      onMouseDown={(e) => e.stopPropagation()}
      className="fixed z-50 min-w-40 rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg"
    >
      {(
        [
          ["Cut", menuCut],
          ["Copy", menuCopy],
          ["Paste", menuPaste],
          ["divider", null],
          [
            `Insert ${selectedRowCount} row${selectedRowCount === 1 ? "" : "s"} above`,
            () => menuInsert("above"),
          ],
          [
            `Insert ${selectedRowCount} row${selectedRowCount === 1 ? "" : "s"} below`,
            () => menuInsert("below"),
          ],
          [
            `Delete ${selectedRowCount} row${selectedRowCount === 1 ? "" : "s"}`,
            menuDeleteRows,
          ],
          ["divider", null],
          ["Clear contents", menuClear],
        ] as [string, (() => void) | null][]
      ).map(([label, action], i) =>
        action === null ? (
          <div key={`d${i}`} className="my-1 border-t border-slate-100" />
        ) : (
          <button
            key={label}
            type="button"
            onClick={action}
            className="block w-full px-3 py-1 text-left text-slate-700 hover:bg-slate-100"
          >
            {label}
          </button>
        ),
      )}
    </div>
  );
}
