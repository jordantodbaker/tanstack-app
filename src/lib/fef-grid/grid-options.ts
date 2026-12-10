/**
 * What a take-off grid derives once from its meta, for every row to share:
 * the dropdown option lists mapped for their controls, the CBS index, the
 * write context edits derive through, and `metaRev`, the token that tells
 * memoized rows their dropdown contents changed.
 */
import React from "react";
import type { VisibilityState } from "@tanstack/react-table";
import type { CbsOption } from "~/lib/types";
import type { FefTableMeta } from "~/lib/fef-table-types";
import { writeCtxFromMeta } from "~/lib/grid-range";

export function useGridOptions(
  meta: FefTableMeta | undefined,
  columnVisibility: VisibilityState | undefined,
) {
  // Identity that flips when any non-row-data input that affects cell
  // rendering changes reference: query-derived meta arrays (e.g. an admin
  // added a Role and `roleOptions` was re-fetched) or `columnVisibility`
  // (the Show/Hide Details toggle adds/removes whole columns). Threading
  // this token through `FefTableRow`'s memo comparator makes every row
  // re-render exactly when the visible cell list or dropdown contents
  // could have changed, without re-rendering on keystrokes. Excludes
  // `selectedRowIndices` on purpose — selection changes already propagate
  // through each row's `selected` prop.
  const metaRev = React.useMemo(
    () => ({}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      meta?.cbsOptions,
      meta?.weldGroupOptions,
      meta?.weldGroupMaterialMap,
      meta?.roleOptions,
      meta?.scheduleOptions,
      meta?.roleRates,
      meta?.crewMixOptions,
      meta?.taskCodeOptions,
      meta?.steelMemberOptions,
      meta?.steelMemberUomLookup,
      meta?.steelMemberTonsLookup,
      meta?.pipingFactorLookup,
      meta?.areaOptions,
      columnVisibility,
    ],
  );

  // Map each dropdown's source options to `{ value, label }` ONCE for the whole
  // grid (memoized on the source array), then share via table meta — so a page
  // of ~25 dropdown cells doesn't each re-map the (large) CBS catalog on mount.
  const roleSelectOptions = React.useMemo(
    () => (meta?.roleOptions ?? []).map((o) => ({ value: o, label: o })),
    [meta?.roleOptions],
  );
  const scheduleSelectOptions = React.useMemo(
    () => (meta?.scheduleOptions ?? []).map((o) => ({ value: o, label: o })),
    [meta?.scheduleOptions],
  );
  const crewMixSelectOptions = React.useMemo(
    () =>
      (meta?.crewMixOptions ?? []).map((o) => ({
        value: String(o.id),
        label: o.name,
      })),
    [meta?.crewMixOptions],
  );
  // Read-path CBS index: the read-only Name/UoM/Sub cells look their option up
  // by the row's code on every render. Build the map once per grid so those are
  // O(1) gets instead of a full-catalog Array.find each (×25 rows on a metaRev
  // flip or page change). The write path already indexes this way.
  const cbsByCode = React.useMemo(() => {
    const map = new Map<string, CbsOption>();
    for (const o of meta?.cbsOptions ?? []) map.set(o.displayCode, o);
    return map;
  }, [meta?.cbsOptions]);
  // SearchableSelect option lists, pre-mapped once per grid (same reasoning as
  // the {value,label} lists above) so each visible search cell doesn't rebuild
  // its list from the source on mount. Per-row tweaks (e.g. surfacing a stored
  // code not in the set) stay in the cells.
  const cbsSearchOptions = React.useMemo(
    () =>
      (meta?.cbsOptions ?? []).map((o) => ({
        value: o.displayCode,
        label: o.displayDescription ?? `${o.displayCode}: ${o.name}`,
        // Resting text is the item name; the code lives in the ID column,
        // frozen alongside Name.
        shortLabel: o.name || o.displayCode,
        searchText: `${o.displayCode} ${o.name}`.toLowerCase(),
      })),
    [meta?.cbsOptions],
  );
  const taskCodeSelectOptions = React.useMemo(
    () =>
      (meta?.taskCodeOptions ?? []).map((opt) => ({
        value: opt.code,
        label: `${opt.taskDefinition} - ${opt.code}`,
        searchText: `${opt.taskDefinition} ${opt.code}`.toLowerCase(),
      })),
    [meta?.taskCodeOptions],
  );
  const weldGroupSelectOptions = React.useMemo(
    () =>
      (meta?.weldGroupOptions ?? []).map((opt) => ({ value: opt, label: opt })),
    [meta?.weldGroupOptions],
  );

  // The lookups a write derives through, shared by the cell editors (via the
  // table meta) and the range operations (via the hook below). One object
  // per set of option lists, so `grid-range`'s index is built once per grid.
  const writeCtx = React.useMemo(
    () => writeCtxFromMeta(meta),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      meta?.roleOptions,
      meta?.scheduleOptions,
      meta?.roleRates,
      meta?.areaOptions,
      meta?.cbsOptions,
      meta?.catalogCbsOptions,
      meta?.rolledUpCbsCodes,
      meta?.crewMixOptions,
      meta?.pipingFactorLookup,
      meta?.weldGroupMaterialMap,
      meta?.steelMemberUomLookup,
    ],
  );

  return {
    metaRev,
    writeCtx,
    /** Spread into the table meta. */
    mappedMeta: {
      roleSelectOptions,
      scheduleSelectOptions,
      crewMixSelectOptions,
      cbsByCode,
      cbsSearchOptions,
      taskCodeSelectOptions,
      weldGroupSelectOptions,
    },
  };
}
