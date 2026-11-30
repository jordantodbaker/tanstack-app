/**
 * Drag-to-resize column widths for the take-off grids, remembered per sheet
 * in localStorage.
 */
import React from "react";

/** Resize bounds, in px. */
export const MIN_COL_WIDTH = 60;
export const MAX_COL_WIDTH = 800;

const WIDTH_STORAGE_PREFIX = "fef-col-widths:";

/** Saved column widths for a sheet, or {} when there are none / storage is
 *  unavailable (SSR, privacy mode). Never throws — a bad blob just means
 *  default widths. Values are re-clamped on read so a stored width can't
 *  outlive a change to the bounds. */
function readStoredWidths(key: string | undefined): Record<string, number> {
  if (!key || typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(WIDTH_STORAGE_PREFIX + key);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "number" && Number.isFinite(v)) {
        out[k] = Math.min(MAX_COL_WIDTH, Math.max(MIN_COL_WIDTH, v));
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeStoredWidths(
  key: string | undefined,
  widths: Record<string, number>,
): void {
  if (!key || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      WIDTH_STORAGE_PREFIX + key,
      JSON.stringify(widths),
    );
  } catch {
    // Storage full or blocked — the widths just won't survive a reload.
  }
}

/** The width-persistence internals, exposed for tests. Not part of the
 *  component API — the grid reads and writes these itself. */
export const __columnWidthStorage = {
  read: readStoredWidths,
  write: writeStoredWidths,
  MIN: MIN_COL_WIDTH,
  MAX: MAX_COL_WIDTH,
  PREFIX: WIDTH_STORAGE_PREFIX,
};

/**
 * Column-width state for one sheet, persisted to localStorage under
 * `columnWidthKey`. Seeded from storage in the lazy initializer so the first
 * paint is already at the user's widths (hydrating in an effect would re-layout
 * a frame in). Returns the sizing map, the TanStack `onColumnSizingChange`
 * handler (writes through to storage), a per-column reset back to the column-def
 * size, and whether resizing is enabled at all (off when no key is given).
 */
export function useColumnWidths(columnWidthKey: string | undefined) {
  const [columnSizing, setColumnSizing] = React.useState<
    Record<string, number>
  >(() => readStoredWidths(columnWidthKey));
  const resizable = columnWidthKey !== undefined;
  const handleColumnSizingChange = React.useCallback(
    (updater: React.SetStateAction<Record<string, number>>) => {
      setColumnSizing((prev) => {
        const next = typeof updater === "function" ? updater(prev) : updater;
        writeStoredWidths(columnWidthKey, next);
        return next;
      });
    },
    [columnWidthKey],
  );
  /** Drop a column's stored width so it falls back to its column-def size. */
  const resetColumnWidth = React.useCallback(
    (columnId: string) => {
      handleColumnSizingChange((prev) => {
        if (!(columnId in prev)) return prev;
        const next = { ...prev };
        delete next[columnId];
        return next;
      });
    },
    [handleColumnSizingChange],
  );
  return {
    columnSizing,
    handleColumnSizingChange,
    resetColumnWidth,
    resizable,
  };
}
