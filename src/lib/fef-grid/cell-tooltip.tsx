/**
 * A hover tooltip for grid cells, one per grid rather than one per cell: the
 * scroll pane listens for the pointer, and after a short pause asks the
 * grid's `cellTooltip` what to say about the cell under it.
 *
 * One listener and one floating element, so a page of hundreds of cells costs
 * nothing until someone rests on one. Drawn at page level (portalled to
 * <body>) for the reason the dropdowns are: a frozen cell is a stacking
 * context, and anything drawn inside one paints under the rows below.
 */
import React from "react";
import { createPortal } from "react-dom";
import type { Table, TableMeta, RowData } from "@tanstack/react-table";
import type { FefRow } from "~/lib/types";

/** What the grid asks; return null for no tooltip on this cell. */
export type CellTooltipRenderer = (args: {
  row: FefRow;
  columnId: string;
  /** Every row in the table, all pages, for "everything like this". */
  rows: readonly FefRow[];
  meta: TableMeta<RowData> | undefined;
}) => React.ReactNode;

/** How long the pointer rests on a cell before the tooltip shows. */
const DELAY_MS = 450;
const GAP = 6;
const MARGIN = 8;

type Hovered = { row: number; col: number; rect: DOMRect };

export function useCellTooltip(enabled: boolean) {
  const [hovered, setHovered] = React.useState<Hovered | null>(null);
  const timer = React.useRef<number | undefined>(undefined);
  const current = React.useRef<string | null>(null);

  const clear = React.useCallback(() => {
    window.clearTimeout(timer.current);
    current.current = null;
    setHovered(null);
  }, []);

  const onMouseOver = React.useCallback(
    (e: React.MouseEvent) => {
      const td = (e.target as Element).closest<HTMLElement>(
        "td[data-row][data-col]",
      );
      if (!td) return clear();
      const key = `${td.dataset.row}:${td.dataset.col}`;
      if (key === current.current) return;
      window.clearTimeout(timer.current);
      current.current = key;
      setHovered(null);
      timer.current = window.setTimeout(() => {
        setHovered({
          row: Number(td.dataset.row),
          col: Number(td.dataset.col),
          rect: td.getBoundingClientRect(),
        });
      }, DELAY_MS);
    },
    [clear],
  );

  // Out of the way the moment the user does anything else: the cell may have
  // moved, or they are editing, selecting or reading past it.
  React.useEffect(() => {
    if (!hovered) return;
    const off = () => clear();
    window.addEventListener("scroll", off, true);
    window.addEventListener("keydown", off);
    window.addEventListener("mousedown", off);
    return () => {
      window.removeEventListener("scroll", off, true);
      window.removeEventListener("keydown", off);
      window.removeEventListener("mousedown", off);
    };
  }, [hovered, clear]);

  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  return {
    hovered,
    handlers: enabled ? { onMouseOver, onMouseLeave: clear } : {},
  };
}

/**
 * The tooltip for the hovered cell, if the renderer has something to say.
 * Placed below the cell, or above it near the bottom of the window.
 */
export function CellTooltip({
  hovered,
  table,
  rows,
  render,
}: {
  hovered: Hovered | null;
  table: Table<FefRow>;
  rows: readonly FefRow[];
  render: CellTooltipRenderer;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = React.useState<{
    top: number;
    left: number;
  } | null>(null);

  const content = React.useMemo(() => {
    if (!hovered) return null;
    const column = table.getVisibleLeafColumns()[hovered.col];
    const row = rows[hovered.row];
    if (!column || !row) return null;
    return render({ row, columnId: column.id, rows, meta: table.options.meta });
  }, [hovered, table, rows, render]);

  React.useLayoutEffect(() => {
    if (!hovered || !content || !ref.current) return setPlaced(null);
    const { rect } = hovered;
    const box = ref.current.getBoundingClientRect();
    const below = rect.bottom + GAP + box.height <= window.innerHeight - MARGIN;
    setPlaced({
      top: below
        ? rect.bottom + GAP
        : Math.max(MARGIN, rect.top - GAP - box.height),
      left: Math.max(
        MARGIN,
        Math.min(rect.left, window.innerWidth - box.width - MARGIN),
      ),
    });
  }, [hovered, content]);

  if (!hovered || !content) return null;
  return createPortal(
    <div
      ref={ref}
      role="tooltip"
      style={{
        top: placed?.top ?? -9999,
        left: placed?.left ?? -9999,
        visibility: placed ? "visible" : "hidden",
      }}
      className="pointer-events-none fixed z-50 max-w-sm rounded-md border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 shadow-lg"
    >
      {content}
    </div>,
    document.body,
  );
}
