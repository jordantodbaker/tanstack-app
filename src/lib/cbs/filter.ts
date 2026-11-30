/**
 * What a CBS tree view can be filtered BY — the cost types, the statuses, the
 * value pickers, and the predicates that answer "does this row qualify?" for
 * one row at a time.
 *
 * The vocabulary, not the filtering: walking a tree with these lives in
 * `prune`. Kept apart because the toolbar buttons, the Excel export and the
 * health checks all need to ask the questions without pruning anything.
 */
import { BACKBONE_TYPE, type CbsTreeItem } from "./types";
import { cbsAncestorCodes, cbsWithoutLeafContext } from "./codes";

/**
 * The cost types a row can carry a companion for.
 *
 * A row counts as one of these two ways: it IS a code of that cost type — its
 * own cost type, which covers both the rows the workbook ships that way and the twins
 * the dictionary generates — or its matching workbook column says YES, meaning
 * a companion of that type exists for it. The badges and the toolbar's filter
 * buttons both ask exactly that question, so they read from this one table
 * rather than repeating the rule once per type.
 *
 * Order is the workbook's own column order, and it is the order the badges and
 * the buttons appear in.
 */
export const CBS_COST_TYPES = [
  {
    key: "labor",
    code: "L",
    flag: "laborCode",
    label: "Labor",
    column: "Labor Code",
  },
  {
    key: "sub",
    code: "S",
    flag: "subReporting",
    label: "Subcontracts",
    column: "Sub Code",
  },
  {
    key: "material",
    code: "M",
    flag: "materialCode",
    label: "Materials",
    column: "Material Code",
  },
  {
    key: "equipment",
    code: "E",
    flag: "equipmentCode",
    label: "Equipment",
    column: "Equipment Code",
  },
  {
    key: "other",
    code: "O",
    flag: "otherCode",
    label: "Other",
    column: "Other Code",
  },
  {
    key: "rental",
    code: "R",
    flag: "rentalCode",
    label: "Rental",
    column: "Rental Code",
  },
] as const satisfies readonly {
  key: string;
  code: string;
  flag: keyof CbsTreeItem;
  label: string;
  column: string;
}[];

export type CbsCostType = (typeof CBS_COST_TYPES)[number];
export type CbsCostTypeKey = CbsCostType["key"];

/**
 * Is `item` a line of this cost type — does its code end in that letter?
 *
 * What every tree's cost-type filter asks. Each tree lists cost LINES, one
 * row per variant, and the flag columns belong to the ACCOUNT rather than the
 * line: reading them would keep an account's "-S" row under a Materials
 * filter, because the account does carry a material code — just not on that
 * line.
 */
export function cbsIsCostType(item: CbsTreeItem, type: CbsCostType): boolean {
  return item.l6 === type.code;
}

/**
 * Does `item` carry this cost type — is it a line of that type, or does its
 * flag column say YES? The export's per-type YES columns, which report what
 * the workbook says the account has, not what the tree is filtered on.
 */
export function cbsHasCostType(item: CbsTreeItem, type: CbsCostType): boolean {
  return cbsIsCostType(item, type) || item[type.flag] === true;
}

/**
 * The Status values the workbook uses, as filter buttons.
 *
 * "Retired" is offered although no row carries it today: Status is free text
 * in the workbook, and `cbsIsActive` already treats any non-blank value that
 * is not "Active" as not active, so the day someone types it the filter works
 * without a code change.
 */
export const CBS_STATUSES = [
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
  { key: "retired", label: "Retired" },
] as const satisfies readonly { key: string; label: string }[];

export type CbsStatusKey = (typeof CBS_STATUSES)[number]["key"];

/**
 * The Row Type choice: every row, only the original rows, or only the
 * cost-type lines generated from them — per the workbook's "Original Row"
 * column (see `cbsIsGenerated`).
 */
export const CBS_ROW_TYPE_FILTERS = [
  { key: "all", label: "All" },
  { key: "original", label: "Original" },
  { key: "generated", label: "Generated" },
] as const satisfies readonly { key: string; label: string }[];

export type CbsRowTypeFilter = (typeof CBS_ROW_TYPE_FILTERS)[number]["key"];

/**
 * The value standing for a blank cell in every value picker — about 430 rows
 * have no Cost Classification, the division roots among them.
 */
export const CBS_BLANK_VALUE = "";

/** One picker entry: a value and how many rows carry it. */
export type CbsValueOption = { value: string; count: number };

/**
 * The value pickers: multi-selects over one free-text workbook column each.
 *
 * Every picker is the same machinery — a list of ticked values, a row
 * qualifying on any of them, the blank cell as its own entry, an option list
 * counted from the rows a view lists — so they live in one table and the
 * hook, the toolbar, the prune walk and the export's filter note each loop
 * over it. Adding a picker is adding a row here (plus the wire schema in
 * `cbsExport`, which is written out by hand on purpose).
 *
 * Values are matched exactly against the trimmed cell, not case-folded: the
 * workbook's own spellings are what the picker lists, so "INDIRECT" and
 * "Indirects" stay apart until the workbook reconciles them.
 */
export type CbsValueFilter = {
  /** The field on `CbsRowFilter` holding the picked values. */
  key: CbsValueFilterKey;
  /** "Cost classification" — the picker's caption and accessible name. */
  label: string;
  /** "classifications" — for "All classifications" / "3 classifications". */
  plural: string;
  /** "cost classification" — how the export's filter note names it. */
  note: string;
  /**
   * Where the picker sits in the toolbar: before the cost-type buttons (a
   * filter the others are usually asked within) or after them.
   */
  placement: "before-cost-types" | "after-cost-types";
  /** The cell the picker reads, trimmed; a blank is `CBS_BLANK_VALUE`. */
  valueOf: (item: CbsTreeItem) => string;
  /**
   * Which rows the picker judges and counts. Rows it does not apply to pass
   * regardless — a Labor line beside the Materials lines is not judged on its
   * Material Type. Omitted: every row.
   */
  appliesTo?: (item: CbsTreeItem) => boolean;
  /**
   * A cost type the picker belongs to: it is offered, and in force, only
   * while that cost type is on, so a stale pick cannot hide rows after the
   * type is turned off.
   */
  requiresCostType?: CbsCostTypeKey;
};

export type CbsValueFilterKey =
  "disciplines" | "materialTypes" | "classifications";

const MATERIALS = CBS_COST_TYPES.find((t) => t.key === "material")!;

/** A picker over one cell: trimmed, with blank read as the blank entry. */
const cellOf =
  (read: (item: CbsTreeItem) => string | null | undefined) =>
  (item: CbsTreeItem): string =>
    read(item)?.trim() ?? CBS_BLANK_VALUE;

/** In toolbar order within each placement. */
export const CBS_VALUE_FILTERS: readonly CbsValueFilter[] = [
  {
    key: "disciplines",
    label: "Discipline",
    plural: "disciplines",
    note: "discipline",
    placement: "before-cost-types",
    // The master writes each discipline behind its two-digit code
    // ("60 - Piping"), so the list reads in division order on its own.
    valueOf: cellOf((i) => i.discipline),
  },
  {
    key: "materialTypes",
    label: "Material type",
    plural: "material types",
    note: "material type",
    placement: "after-cost-types",
    valueOf: cellOf((i) => i.materialType),
    appliesTo: (i) => cbsIsCostType(i, MATERIALS),
    requiresCostType: "material",
  },
  {
    key: "classifications",
    label: "Cost classification",
    plural: "classifications",
    note: "cost classification",
    placement: "after-cost-types",
    valueOf: cellOf((i) => i.costClassification),
  },
];

/**
 * What a CBS tree view is currently showing: free text, the cost-type and
 * status toggles, the Row Type choice, and the values picked in each value
 * picker (empty for all; `CBS_BLANK_VALUE` stands for a blank cell). `query`
 * must already be lower-cased and trimmed.
 */
export type CbsRowFilter = {
  query: string;
  /** Whether a row came from the workbook or was generated — see `CBS_ROW_TYPE_FILTERS`. */
  rowType: CbsRowTypeFilter;
} & Record<CbsValueFilterKey, readonly string[]> &
  Record<CbsCostTypeKey, boolean> &
  Record<CbsStatusKey, boolean>;

/**
 * A toolbar's filters as it holds them, before `useCbsRowFilter` folds them
 * into a `CbsRowFilter`: the search box as typed, each picker's ticks, the
 * cost-type and status toggles, the Row Type choice. What a full-screen tab
 * is opened with, so it starts where the page left off.
 */
export type CbsRowFilterState = {
  query: string;
  rowType: CbsRowTypeFilter;
  values: Record<CbsValueFilterKey, string[]>;
  costTypes: Record<CbsCostTypeKey, boolean>;
  statuses: Record<CbsStatusKey, boolean>;
};

/** An all-off cost-type selection — the state both tree views start in. */
export function cbsNoCostTypes(): Record<CbsCostTypeKey, boolean> {
  return Object.fromEntries(
    CBS_COST_TYPES.map((t) => [t.key, false]),
  ) as Record<CbsCostTypeKey, boolean>;
}

/** An all-off status selection. */
export function cbsNoStatuses(): Record<CbsStatusKey, boolean> {
  return Object.fromEntries(CBS_STATUSES.map((s) => [s.key, false])) as Record<
    CbsStatusKey,
    boolean
  >;
}

/** Nothing picked in any value picker. */
export function cbsNoValues(): Record<CbsValueFilterKey, string[]> {
  const none = {} as Record<CbsValueFilterKey, string[]>;
  for (const v of CBS_VALUE_FILTERS) none[v.key] = [];
  return none;
}

export const CBS_FILTER_NONE: CbsRowFilter = {
  query: "",
  rowType: "all",
  ...cbsNoValues(),
  ...cbsNoCostTypes(),
  ...cbsNoStatuses(),
};

/**
 * Is this the account's backbone row — the one whose cost type is "0"?
 *
 * Every costed variant of an account (its L / S / M / E / O row) hangs off this
 * one, and the backbone carries the flag columns that say which variants
 * exist. A view that lists accounts rather than individual cost lines shows
 * only these, and lets the badges stand in for the rest.
 */
export function cbsIsBackbone(item: CbsTreeItem): boolean {
  return item.l6 === BACKBONE_TYPE;
}

/**
 * The same question asked of a bare display code, for callers holding wire
 * rows — those travel without the level segments (see `withCbsLevels`).
 */
export function cbsIsBackboneCode(displayCode: string): boolean {
  return displayCode.endsWith(`-${BACKBONE_TYPE}`);
}

/**
 * Whether a row is live enough to show on the Code Book and the Project Cost
 * Code List. The CBS Dictionary ignores this and lists everything.
 *
 * The workbook's Status column holds "Active", "Inactive" or nothing at all.
 * A BLANK counts as active: the 23 Inactive rows are all "(Reserved)"
 * placeholders somebody deliberately parked, while the ~190 blanks are
 * ordinary accounts whose cell was never filled in — including section
 * summaries, so hiding them would take their children's parents with them.
 * Anything else non-blank is treated as not active, so a status added to the
 * workbook later ("Retired", say) hides itself without needing code.
 */
export function cbsIsActive(status: string | null | undefined): boolean {
  const value = status?.trim();
  return !value || value.toLowerCase() === "active";
}

/**
 * The active rows of a catalog, plus any inactive ancestor an active row
 * needs to hang from, flagged `context: true` — the cut the Cost Accounts
 * view makes.
 *
 * Dropping the inactive rows alone is not enough. The 2026-11-12 master
 * parks the whole 040 Procurement division as Inactive except its 044-50
 * Heavy Haul & Lift block, so with 040 and 044 gone that block had nothing
 * above it and surfaced at the top of the tree at its own (L2) level, beside
 * the division roots. The same thing `projectCostCodeRows` guards against for
 * a project's grants: the parent comes back muted, uncounted and unselectable
 * — structure, not a code — and the children nest where their code says.
 *
 * Order is preserved: the catalog is read sorted, and `buildCbsTree` sorts
 * again regardless.
 */
export function cbsActiveRows<
  T extends Pick<CbsTreeItem, "displayCode" | "status">,
>(items: readonly T[]): (T & { context?: boolean })[] {
  const active = items.filter((r) => cbsIsActive(r.status));
  if (active.length === items.length) return active;

  const have = new Set(active.map((r) => r.displayCode));
  const wanted = new Set<string>();
  for (const r of active) {
    for (const code of cbsAncestorCodes(r.displayCode)) {
      if (!have.has(code)) wanted.add(code);
    }
  }
  if (wanted.size === 0) return active;

  const out: (T & { context?: boolean })[] = [...active];
  for (const r of items) {
    if (!have.has(r.displayCode) && wanted.has(r.displayCode)) {
      out.push({ ...r, context: true });
    }
  }
  return cbsWithoutLeafContext(out);
}

/**
 * Does this row carry the status that button stands for?
 *
 * "Active" also takes a blank cell, for the same reason `cbsIsActive` does —
 * roughly 190 live accounts have no Status, section summaries among them.
 */
export function cbsHasStatus(item: CbsTreeItem, key: CbsStatusKey): boolean {
  if (key === "active") return cbsIsActive(item.status);
  return (item.status ?? "").trim().toLowerCase() === key;
}

/** Whether any cost-type button is pressed, text search aside. */
export function cbsHasCostTypeFilter(filter: CbsRowFilter): boolean {
  return CBS_COST_TYPES.some((t) => filter[t.key]);
}

/** Whether any status button is pressed. */
export function cbsHasStatusFilter(filter: CbsRowFilter): boolean {
  return CBS_STATUSES.some((s) => filter[s.key]);
}

/**
 * Whether this picker narrows anything: something is picked, and the cost
 * type it belongs to (if any) is on.
 */
export function cbsValueFilterInForce(
  filter: CbsRowFilter,
  picker: CbsValueFilter,
): boolean {
  if (filter[picker.key].length === 0) return false;
  return !picker.requiresCostType || filter[picker.requiresCostType];
}

/** Whether any value picker narrows anything. */
export function cbsHasValueFilter(filter: CbsRowFilter): boolean {
  return CBS_VALUE_FILTERS.some((v) => cbsValueFilterInForce(filter, v));
}

/**
 * Does this row pass the picker? Rows the picker does not apply to pass, so
 * pressing Labor beside Materials keeps every Labor line whatever Material
 * Types are ticked.
 */
export function cbsMatchesValueFilter(
  item: CbsTreeItem,
  filter: CbsRowFilter,
  picker: CbsValueFilter,
): boolean {
  if (!cbsValueFilterInForce(filter, picker)) return true;
  if (picker.appliesTo && !picker.appliesTo(item)) return true;
  return filter[picker.key].includes(picker.valueOf(item));
}

/**
 * The text a search matches against, lower-cased. The code appears twice:
 * once as written and once with the dashes stripped, because cost codes
 * travel without them (the workbook's Cost Code column, exports, anything
 * pasted out of Excel) and "60420" should find 604-20-0000-00-0. UOM is in so
 * "tn" finds the tonnage codes.
 */
export function cbsSearchHaystack(item: CbsTreeItem): string {
  // Cached on the row object: the tree build computes this once per node,
  // and the pickers' faceted counts then asked for it again for every one of
  // the ~11k catalog rows on every filter change — a regex, a join and a
  // lowercase each. Rows come from the query cache and are never mutated,
  // so the text cannot go stale, and a WeakMap lets it die with the row.
  let haystack = HAYSTACKS.get(item);
  if (haystack === undefined) {
    haystack = [
      item.displayCode,
      item.displayCode.replace(/-/g, ""),
      item.name,
      item.accountDescription,
      item.uom,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    HAYSTACKS.set(item, haystack);
  }
  return haystack;
}
const HAYSTACKS = new WeakMap<CbsTreeItem, string>();

/**
 * A filter, prepared for judging rows: everything derived from it ONCE rather
 * than per row. The catalog views hold ~14,000 rows and re-filter on every
 * keystroke, so a per-row `CBS_COST_TYPES.filter(...)` or
 * `array.includes(...)` is the difference between instant and noticeable.
 *
 * The text, the type toggles and the status toggles each narrow the others:
 * "pumps" with Subcontracts and Inactive on means retired subcontract rows
 * mentioning pumps. Within a group the toggles widen each other, since asking
 * for two is asking for either.
 */
export type CbsCriteria = {
  /** The query, pre-split. */
  tokens: string[];
  /** The cost types pressed; empty means any. */
  types: readonly CbsCostType[];
  /** The statuses pressed; empty means any. */
  statuses: readonly CbsStatusKey[];
  rowType: CbsRowTypeFilter;
  /** The value pickers in force, each with its ticked values as a Set. */
  pickers: readonly { picker: CbsValueFilter; values: ReadonlySet<string> }[];
};

export function cbsCriteriaFor(filter: CbsRowFilter): CbsCriteria {
  return {
    tokens: cbsQueryTokens(filter.query),
    types: CBS_COST_TYPES.filter((t) => filter[t.key]),
    statuses: CBS_STATUSES.filter((s) => filter[s.key]).map((s) => s.key),
    rowType: filter.rowType,
    pickers: CBS_VALUE_FILTERS.filter((p) =>
      cbsValueFilterInForce(filter, p),
    ).map((picker) => ({ picker, values: new Set(filter[picker.key]) })),
  };
}

/** Does this row pass every criterion? `haystack` is `cbsSearchHaystack(item)`. */
export function cbsItemMatches(
  item: CbsTreeItem,
  haystack: string,
  { tokens, types, statuses, rowType, pickers }: CbsCriteria,
): boolean {
  if (tokens.some((t) => !haystack.includes(t))) return false;
  if (types.length > 0 && !types.some((t) => cbsIsCostType(item, t))) {
    return false;
  }
  if (statuses.length > 0 && !statuses.some((s) => cbsHasStatus(item, s))) {
    return false;
  }
  if (!cbsMatchesRowType(item, rowType)) return false;
  for (const { picker, values } of pickers) {
    // Rows a picker does not apply to pass — a Labor line beside the
    // Materials lines is not judged on its Material Type.
    if (picker.appliesTo && !picker.appliesTo(item)) continue;
    if (!values.has(picker.valueOf(item))) return false;
  }
  return true;
}

/**
 * Every picker's option list for one view, from the rows it lists —
 * alphabetical (numeric-aware, so "10 - Civil" precedes "60 - Piping"), with
 * the blank entry last — so a picker never offers a value that could only
 * filter to nothing. Context rows are skipped, as they are in the row counts.
 *
 * With `filter`, the counts are faceted: each picker counts only the rows
 * every OTHER filter leaves, so a count reads as "ticking this shows N rows".
 * The picker's own ticks are left out so its list stays steady while picking
 * from it, and a value with no rows left still appears, at 0, so a tick can
 * always be undone. One pass over the rows for all the pickers.
 */
export function cbsValueFilterOptions(
  items: Iterable<CbsTreeItem>,
  filter?: CbsRowFilter,
): Record<CbsValueFilterKey, CbsValueOption[]> {
  type Tally = Map<string, number>;
  const counts = new Map<CbsValueFilterKey, Tally>(
    CBS_VALUE_FILTERS.map((v) => [v.key, new Map()]),
  );
  const facets = filter
    ? CBS_VALUE_FILTERS.map((p) => cbsCriteriaFor({ ...filter, [p.key]: [] }))
    : null;
  for (const item of items) {
    if (item.context) continue;
    const haystack = facets ? cbsSearchHaystack(item) : "";
    CBS_VALUE_FILTERS.forEach((picker, i) => {
      if (picker.appliesTo && !picker.appliesTo(item)) return;
      const tally = counts.get(picker.key)!;
      const value = picker.valueOf(item);
      const hit = !facets || cbsItemMatches(item, haystack, facets[i]);
      tally.set(value, (tally.get(value) ?? 0) + (hit ? 1 : 0));
    });
  }
  const text = (a: string, b: string) =>
    a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  const sorted = (tally: Tally): CbsValueOption[] =>
    [...tally]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) =>
        a.value === CBS_BLANK_VALUE
          ? 1
          : b.value === CBS_BLANK_VALUE
            ? -1
            : text(a.value, b.value),
      );
  return Object.fromEntries(
    [...counts].map(([key, tally]) => [key, sorted(tally)]),
  ) as Record<CbsValueFilterKey, CbsValueOption[]>;
}

/**
 * Was this row generated rather than original? The workbook says so in its
 * "Original Row" column (`isOriginal`). A row imported before that column
 * existed is read by its cost type: the expanded sheet generates every typed
 * line from an account's "-0" row, so only the backbone is original.
 */
export function cbsIsGenerated(item: CbsTreeItem): boolean {
  if (item.isOriginal != null) return !item.isOriginal;
  return !cbsIsBackbone(item);
}

/** Does this row pass the Row Type choice? */
export function cbsMatchesRowType(
  item: CbsTreeItem,
  rowType: CbsRowTypeFilter,
): boolean {
  if (rowType === "all") return true;
  return rowType === "generated" ? cbsIsGenerated(item) : !cbsIsGenerated(item);
}

/** Whether the Row Type choice narrows anything. */
export function cbsHasRowTypeFilter(filter: CbsRowFilter): boolean {
  return filter.rowType !== "all";
}

/** Is this filter showing everything (so callers can skip the walk)? */
export function cbsFilterIsEmpty(filter: CbsRowFilter): boolean {
  return (
    !filter.query &&
    !cbsHasCostTypeFilter(filter) &&
    !cbsHasStatusFilter(filter) &&
    !cbsHasRowTypeFilter(filter) &&
    !cbsHasValueFilter(filter)
  );
}

/** "A", "A or B", "A, B or C" — a blank cell reads as "none". */
function orList(values: readonly string[]): string {
  const named = values.map((v) => (v === CBS_BLANK_VALUE ? "none" : v));
  return named.length === 1
    ? named[0]
    : `${named.slice(0, -1).join(", ")} or ${named.at(-1)}`;
}

/**
 * The filters in force, as one clause: 'matching “pipe”, labor or materials
 * codes, status active, cost classification INDIRECT'. "" when nothing is
 * filtered. Shown in the toolbar while filtering, and on the Excel export's
 * subtitle (see `describeCbsFilter`), so the two always agree.
 */
export function cbsFilterSummary(filter: CbsRowFilter): string {
  if (cbsFilterIsEmpty(filter)) return "";
  const parts: string[] = [];
  if (filter.query) parts.push(`matching “${filter.query}”`);
  const on = CBS_COST_TYPES.filter((t) => filter[t.key]).map((t) =>
    t.label.toLowerCase(),
  );
  if (on.length === 1) parts.push(`${on[0]} codes`);
  else if (on.length > 1) {
    parts.push(`${on.slice(0, -1).join(", ")} or ${on.at(-1)} codes`);
  }
  // The pickers that belong to a cost type read best right after the types.
  const owned = (byType: boolean) =>
    CBS_VALUE_FILTERS.filter(
      (v) =>
        !!v.requiresCostType === byType && cbsValueFilterInForce(filter, v),
    ).map((v) => `${v.note} ${orList(filter[v.key])}`);
  parts.push(...owned(true));
  if (filter.rowType !== "all") parts.push(`${filter.rowType} rows only`);
  const status = CBS_STATUSES.filter((s) => filter[s.key]).map((s) =>
    s.label.toLowerCase(),
  );
  if (status.length === 1) parts.push(`status ${status[0]}`);
  else if (status.length > 1) {
    parts.push(`status ${status.slice(0, -1).join(", ")} or ${status.at(-1)}`);
  }
  parts.push(...owned(false));
  return parts.join(", ");
}

/** The summary as the Excel export prints it; "" when nothing is filtered. */
export function describeCbsFilter(filter: CbsRowFilter): string {
  const summary = cbsFilterSummary(filter);
  return summary ? `Filtered: ${summary}` : "";
}

/**
 * Splits a query into the terms every row must carry.
 *
 * Whitespace-separated and order-free, so "rental pipe" finds "Pipe Shop
 * Third Party Rental" — one substring over the whole haystack would not, and
 * nobody types an account's words in the order the workbook has them.
 *
 * Computed once per filter rather than per row: at ~12,000 rows a split per
 * row per keystroke is the difference between instant and noticeable.
 */
export function cbsQueryTokens(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}
