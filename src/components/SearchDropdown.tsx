import React from "react";
import { editableCellClass } from "~/lib/table-utils";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "~/components/ui/popover";

/**
 * What the single and multi searchable selects have in common: a trigger
 * styled like an editable cell, and a searchable list in a Radix popover.
 *
 * A Radix popover rather than a hand-placed panel, for two places it lives:
 *
 * - A take-off grid cell. A frozen column's cell is sticky with a z-index, so
 *   a panel drawn inside it painted under the rows below, and the grid's
 *   scroller clipped it. The popover renders at the top of the page.
 * - A modal dialog. A panel drawn inside the dialog is clipped by its scroll
 *   box, and one drawn outside it is dead: the dialog turns off pointer
 *   events and pulls focus back from everything outside itself. A Radix
 *   popover is a layer the dialog knows about, so it takes clicks, focus and
 *   the mouse wheel, and its Escape closes the list without closing the
 *   dialog.
 *
 * The popover mounts only while open: a take-off page has a picker in every
 * row, and the closed trigger is a plain button.
 */

/** Rows rendered at once. Matches past this still count; typing narrows. */
export const SEARCH_DROPDOWN_CAP = 100;

export type SearchableSelectOption = {
  value: string;
  /** Shown in the open list, and in the closed control when there is no
   *  `shortLabel`. */
  label: string;
  /** What the CLOSED control shows once this option is chosen. Lets a grid
   *  cell rest on just the item name while the list still offers the fuller
   *  "code: name" — the code already has its own column. Mirrors
   *  `CellSelect`'s option of the same name. */
  shortLabel?: string;
  /** Lowercased text used to match the search query; defaults to `label`. */
  searchText?: string;
};

/**
 * Open state, the search term and the options it leaves, capped. With
 * `onSearchChange` the parent owns search: it hears each term and passes back
 * options already filtered, which are shown as they are.
 */
export function useSearchDropdown(
  options: SearchableSelectOption[],
  onSearchChange?: (query: string) => void,
) {
  const [open, setOpenState] = React.useState(false);
  const [search, setSearch] = React.useState("");

  React.useEffect(() => {
    onSearchChange?.(search);
  }, [search, onSearchChange]);

  // Each opening starts from the whole list.
  const setOpen = React.useCallback((next: boolean) => {
    setOpenState(next);
    if (!next) setSearch("");
  }, []);

  const filtered = React.useMemo(() => {
    if (onSearchChange) return options;
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((opt) =>
      (opt.searchText ?? opt.label.toLowerCase()).includes(q),
    );
  }, [search, options, onSearchChange]);

  const visible =
    filtered.length > SEARCH_DROPDOWN_CAP
      ? filtered.slice(0, SEARCH_DROPDOWN_CAP)
      : filtered;

  return {
    open,
    setOpen,
    search,
    setSearch,
    filtered,
    visible,
    hiddenCount: filtered.length - visible.length,
  };
}

export function SearchDropdown({
  open,
  onOpenChange,
  search,
  onSearch,
  label,
  muted,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearch: (search: string) => void;
  /** What the closed trigger says. */
  label: React.ReactNode;
  /** Gray the trigger text, for a placeholder. */
  muted?: boolean;
  /** The list's `<li>` rows. */
  children: React.ReactNode;
}) {
  const triggerRef = React.useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`${editableCellClass} flex items-center justify-between text-left cursor-pointer`}
      >
        <span className={muted ? "truncate text-slate-400" : "truncate"}>
          {label}
        </span>
        <span className="ml-2 shrink-0 text-slate-400">▾</span>
      </button>
      {open && (
        // Modal, for a dialog's scroll lock: the dialog blocks the mouse wheel
        // on anything outside its own box, and a modal popover takes a lock
        // of its own that lets its list scroll. It also makes the first
        // outside press only close the list, like the grid's other dropdowns.
        <Popover open modal onOpenChange={onOpenChange}>
          {/* The trigger is mounted whenever the popover is. */}
          <PopoverAnchor
            virtualRef={triggerRef as React.RefObject<HTMLButtonElement>}
          />
          <PopoverContent
            align="start"
            sideOffset={4}
            collisionPadding={8}
            // Back to the trigger on close; Radix only knows its own trigger,
            // which this is not, and would otherwise drop focus on the page.
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              triggerRef.current?.focus();
            }}
            // As wide as the cell but wide enough for "code: name", and no
            // taller than the room Radix finds on the side it opens.
            className="flex w-[max(18rem,var(--radix-popover-trigger-width))] max-w-[calc(100vw-1rem)] max-h-[min(20rem,var(--radix-popover-content-available-height))] flex-col overflow-hidden rounded border-slate-300"
          >
            <input
              type="text"
              autoFocus
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder="Search…"
              className="w-full border-b border-slate-200 px-2 py-1.5 text-sm focus:outline-none"
            />
            <ul className="min-h-0 flex-1 overflow-auto py-1">{children}</ul>
          </PopoverContent>
        </Popover>
      )}
    </>
  );
}

/** The list's last rows: "No matches" or the count left out. */
export function SearchDropdownFooter({
  empty,
  loading,
  hiddenCount,
}: {
  empty: boolean;
  loading?: boolean;
  hiddenCount: number;
}) {
  return (
    <>
      {empty && (
        <li className="px-2 py-1 text-sm text-slate-400">
          {loading ? "Searching…" : "No matches"}
        </li>
      )}
      {hiddenCount > 0 && (
        <li className="px-2 py-1 text-xs text-slate-400">
          +{hiddenCount} more — type to narrow…
        </li>
      )}
    </>
  );
}
