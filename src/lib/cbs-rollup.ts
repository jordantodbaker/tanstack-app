import {
  buildCbsTree,
  cbsWithoutLeafContext,
  flattenCbsTree,
  parseCbsDisplayCode,
  type CbsTreeItem,
  type CbsTreeNode,
} from "./cbs-tree";

/**
 * The estimate summarized along the CBS: every code an estimate version books
 * to, hung in the same color-by-level tree as the other CBS pages, with each
 * row carrying its own figures plus everything beneath it.
 *
 * Pricing follows `accumulateProjectTotals` (the Summary page) so the two
 * pages agree on what a row is worth:
 *
 *   - Take Off and Support Labor rows contribute labor — hours × rate — and
 *     hours.
 *   - Materials rows contribute material — quantity × unit cost.
 *   - Imported Equipment and Subcontract rows price the same way as Materials.
 *   - Quantity is the Take Off quantity. A Materials row prices its quantity
 *     but does not add it, because a material line usually buys what a take-off
 *     line installs and the same LF would otherwise count twice in the parent.
 *
 * Quantities only add up within one unit of measure, so they are carried per
 * UOM and a parent whose children mix units says so instead of summing feet
 * with each.
 *
 * No React, no Prisma — shared by the server read and the page.
 */

/** One row's or one subtree's figures. */
export type CbsAmounts = {
  laborHours: number;
  labor: number;
  material: number;
  equipment: number;
  subcontract: number;
  /** Take Off quantity by unit of measure. "" is a row with no unit set. */
  quantities: Record<string, number>;
  /** Estimate rows counted in. */
  rows: number;
};

/** The FefRow columns this module reads. */
export type CbsEstimateLine = {
  cbsCode: string | null;
  section: string;
  quantity: string;
  laborHours: string;
  laborRate: string;
  materialCost: string;
  unit: string;
};

export function emptyCbsAmounts(): CbsAmounts {
  return {
    laborHours: 0,
    labor: 0,
    material: 0,
    equipment: 0,
    subcontract: 0,
    quantities: {},
    rows: 0,
  };
}

export function cbsAmountsTotal(a: CbsAmounts): number {
  return a.labor + a.material + a.equipment + a.subcontract;
}

function addInto(target: CbsAmounts, add: CbsAmounts, uomFallback = "") {
  target.laborHours += add.laborHours;
  target.labor += add.labor;
  target.material += add.material;
  target.equipment += add.equipment;
  target.subcontract += add.subcontract;
  target.rows += add.rows;
  for (const [uom, q] of Object.entries(add.quantities)) {
    const key = uom || uomFallback;
    target.quantities[key] = (target.quantities[key] ?? 0) + q;
  }
}

const num = (s: string) => {
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : NaN;
};

/** Sections priced quantity × unit cost, and the figure each adds to. */
const UNIT_PRICED: Record<
  string,
  "material" | "equipment" | "subcontract" | undefined
> = {
  MATERIALS: "material",
  EQUIPMENT: "equipment",
  SUBCONTRACT: "subcontract",
};

/** One estimate row's contribution, priced as the Summary prices it. */
function priceLine(r: CbsEstimateLine): CbsAmounts {
  const a = emptyCbsAmounts();
  a.rows = 1;
  const qty = num(r.quantity);
  const hours = num(r.laborHours);
  const rate = num(r.laborRate);
  if (r.section === "TAKE_OFF" || r.section === "SUPPORT_LABOR") {
    if (Number.isFinite(hours) && hours > 0) {
      a.laborHours = hours;
      if (Number.isFinite(rate)) a.labor = hours * rate;
    }
  }
  if (r.section === "TAKE_OFF" && Number.isFinite(qty) && qty > 0) {
    a.quantities[r.unit.trim()] = qty;
  }
  const kind = UNIT_PRICED[r.section];
  if (kind) {
    const cost = num(r.materialCost);
    if (Number.isFinite(qty) && Number.isFinite(cost)) a[kind] = qty * cost;
  }
  return a;
}

/** Whether a row holds anything worth summarizing — blank template rows don't. */
function hasFigures(a: CbsAmounts): boolean {
  return (
    a.laborHours !== 0 ||
    a.labor !== 0 ||
    a.material !== 0 ||
    a.equipment !== 0 ||
    a.subcontract !== 0 ||
    Object.keys(a.quantities).length > 0
  );
}

/**
 * Sums an estimate version's rows by CBS code. Rows with no code go to
 * `uncoded` so the page's grand total still matches the Summary. Rows with
 * nothing priced and no quantity are skipped: every sheet carries blank
 * template rows, and counting them would make "rows" meaningless.
 */
export function accumulateCbsAmounts(lines: readonly CbsEstimateLine[]): {
  byCode: Record<string, CbsAmounts>;
  uncoded: CbsAmounts;
} {
  const byCode: Record<string, CbsAmounts> = {};
  const uncoded = emptyCbsAmounts();
  for (const line of lines) {
    const priced = priceLine(line);
    if (!hasFigures(priced)) continue;
    const code = (line.cbsCode ?? "").trim();
    if (!code) {
      addInto(uncoded, priced);
      continue;
    }
    addInto((byCode[code] ??= emptyCbsAmounts()), priced);
  }
  return { byCode, uncoded };
}

/** `XXX-YY-ZZWW-VV-T` — the shape the tree can place by its segments. */
const DISPLAY_CODE =
  /^[0-9A-Z]{3}-[0-9A-Z]{2}-[0-9A-Z]{4}-[0-9A-Z]{2}-[0-9A-Z]$/;

export function isPlaceableCbsCode(code: string): boolean {
  return DISPLAY_CODE.test(code);
}

/** A tree row on this page: a catalog row, or a booked code the catalog lacks. */
export type CbsRollupItem = CbsTreeItem & {
  /** Booked to by the estimate but not a CBS dictionary row. */
  notInCbs?: boolean;
};

/**
 * The rows to build the tree from: the catalog rows the estimate books to and
 * their ancestors (`catalog`), plus a stand-in for each booked code the
 * catalog does not hold, so its dollars still land under the right parent.
 * The tree places a stand-in by its segments like any other row.
 *
 * A booked code that is not even shaped like a display code cannot be placed,
 * and is returned in `unplaced` for the page to list on its own.
 */
export function cbsRollupItems(
  catalog: readonly CbsTreeItem[],
  bookedCodes: readonly string[],
): { items: CbsRollupItem[]; unplaced: string[] } {
  const have = new Set(catalog.map((c) => c.displayCode));
  const booked = new Set(bookedCodes);
  // An ancestor pulled in only for shape: a typed summary whose "-0" roll-up
  // is also here would sit as an empty leaf beside it. Same rule as the
  // Project Cost Code List; the flag is dropped again afterwards.
  const kept = cbsWithoutLeafContext(
    catalog.map((c) => ({ ...c, context: !booked.has(c.displayCode) })),
  ).map(({ context: _context, ...rest }) => rest as CbsRollupItem);

  const unplaced: string[] = [];
  let nextId = -1;
  for (const code of bookedCodes) {
    if (have.has(code)) continue;
    if (!isPlaceableCbsCode(code)) {
      unplaced.push(code);
      continue;
    }
    kept.push({
      id: nextId--,
      ...parseCbsDisplayCode(code),
      displayCode: code,
      name: "Not in the CBS dictionary",
      accountDescription: "",
      uom: "",
      notInCbs: true,
    });
  }
  return { items: kept, unplaced: unplaced.sort() };
}

/** A tree node's own figures and its subtree's. */
export type CbsRollup = {
  /** Booked to this code directly; null when nothing is. */
  own: CbsAmounts | null;
  /** This code and everything beneath it. */
  total: CbsAmounts;
};

/**
 * Rolls `byCode` up a built tree, keyed by `pathKey`. Walks whatever tree it
 * is given — pass the filtered tree and a parent totals only what is shown.
 *
 * A row booked with no unit of measure takes its code's UOM, so a take-off
 * line that never had a unit typed still sums with its siblings.
 */
export function rollupCbsTree<T extends CbsTreeItem>(
  nodes: readonly CbsTreeNode<T>[],
  byCode: Readonly<Record<string, CbsAmounts>>,
): Map<string, CbsRollup> {
  const out = new Map<string, CbsRollup>();
  const walk = (node: CbsTreeNode<T>): CbsAmounts => {
    const total = emptyCbsAmounts();
    // A code the catalog carries twice gets a "#id" path key on the second
    // copy; the figures belong to the first only, or they would count twice.
    // A parent kept only because its children match a filter is not itself
    // shown as a match, so its own bookings stay out of the filtered total.
    const own =
      node.pathKey === node.item.displayCode && !node.unmatched
        ? (byCode[node.item.displayCode] ?? null)
        : null;
    if (own) addInto(total, own, node.item.uom);
    for (const child of node.children) addInto(total, walk(child));
    out.set(node.pathKey, { own, total });
    return total;
  };
  for (const n of nodes) walk(n);
  return out;
}

/** Keeps the nodes `keep` accepts, and only what is under a kept node. */
function pruneCbsNodes<T extends CbsTreeItem>(
  nodes: readonly CbsTreeNode<T>[],
  keep: (n: CbsTreeNode<T>) => boolean,
): CbsTreeNode<T>[] {
  const out: CbsTreeNode<T>[] = [];
  for (const n of nodes) {
    if (!keep(n)) continue;
    const children = pruneCbsNodes(n.children, keep);
    // Reuse the node only if no child changed: a grandchild pruned deeper
    // down leaves the count alone but still replaces the child.
    const same =
      children.length === n.children.length &&
      children.every((c, i) => c === n.children[i]);
    out.push(same ? n : { ...n, children });
  }
  return out;
}

/**
 * The tree, with every branch none of the given versions books to removed.
 * One version for the plain summary; the current and the compared-to version
 * for a comparison, so a code only one of them books to still shows.
 */
export function buildCbsRollupTree(
  items: readonly CbsRollupItem[],
  ...versions: readonly Readonly<Record<string, CbsAmounts>>[]
): CbsTreeNode<CbsRollupItem>[] {
  const nodes = buildCbsTree(items);
  const rollups = versions.map((byCode) => rollupCbsTree(nodes, byCode));
  return pruneCbsNodes(nodes, (n) =>
    rollups.some((r) => (r.get(n.pathKey)?.total.rows ?? 0) > 0),
  );
}

/** Sums a list of subtrees — the grand total over the roots shown. */
export function sumCbsAmounts(list: readonly CbsAmounts[]): CbsAmounts {
  const total = emptyCbsAmounts();
  for (const a of list) addInto(total, a);
  return total;
}

/** What a tree shows in all: its roots' subtree totals, summed. */
export function sumCbsRoots<T extends CbsTreeItem>(
  roots: readonly CbsTreeNode<T>[],
  rollup: ReadonlyMap<string, CbsRollup>,
): CbsAmounts {
  return sumCbsAmounts(
    roots.flatMap((n) => {
      const r = rollup.get(n.pathKey);
      return r ? [r.total] : [];
    }),
  );
}

/**
 * What an estimate books outside a tree: rows with no code, plus every code
 * the tree does not hold — one it cannot place, or, on a tree of active codes,
 * a retired one. Pass the whole tree, not a filtered one: this is what is
 * missing from the tree, not what a filter hides.
 */
export function cbsAmountsOutsideTree<T extends CbsTreeItem>(
  nodes: readonly CbsTreeNode<T>[],
  byCode: Readonly<Record<string, CbsAmounts>>,
  uncoded: CbsAmounts,
): CbsAmounts {
  const inTree = new Set(flattenCbsTree(nodes).map((n) => n.item.displayCode));
  return sumCbsAmounts([
    uncoded,
    ...Object.entries(byCode)
      .filter(([code]) => !inTree.has(code))
      .map(([, a]) => a),
  ]);
}

/**
 * How a quantity column reads: one figure with its unit when the subtree uses
 * one unit, otherwise "Mixed" with the per-unit breakdown for a tooltip.
 */
export function describeCbsQuantity(
  quantities: Readonly<Record<string, number>>,
  format: (n: number) => string,
): { value: string; uom: string; title?: string } {
  const entries = Object.entries(quantities).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  if (entries.length === 0) return { value: "", uom: "" };
  if (entries.length === 1) {
    const [uom, q] = entries[0];
    return { value: format(q), uom };
  }
  return {
    value: "Mixed",
    uom: `${entries.length} UOM`,
    title: entries
      .map(([uom, q]) => `${format(q)} ${uom || "(no unit)"}`)
      .join("\n"),
  };
}

/* ------------------------------------------------------------------------ */
/* Comparing two estimate versions                                          */
/* ------------------------------------------------------------------------ */

/**
 * The rows for a tree that shows two versions at once: every row either
 * version needs, once per code. Catalog rows are shared, so only stand-ins can
 * collide; they are renumbered so the tree's ids stay unique.
 */
export function mergeCbsRollupItems(
  ...lists: readonly (readonly CbsRollupItem[])[]
): CbsRollupItem[] {
  const seen = new Set<string>();
  const out: CbsRollupItem[] = [];
  let nextId = -1;
  for (const list of lists) {
    for (const item of list) {
      if (seen.has(item.displayCode)) continue;
      seen.add(item.displayCode);
      out.push(item.notInCbs ? { ...item, id: nextId-- } : item);
    }
  }
  return out;
}

/**
 * Whether a difference is a real move. Under half a cent, or half a hundredth
 * of an hour or unit, is rounding — the page shows no change for it either.
 */
export function cbsMoved(delta: number): boolean {
  return Math.abs(delta) > 0.005;
}
const differs = (a: number, b: number) => cbsMoved(a - b);

/** Whether two sets of figures differ in hours, dollars or any quantity. */
export function cbsAmountsDiffer(
  a: CbsAmounts | null | undefined,
  b: CbsAmounts | null | undefined,
): boolean {
  const x = a ?? emptyCbsAmounts();
  const y = b ?? emptyCbsAmounts();
  if (
    differs(x.laborHours, y.laborHours) ||
    differs(x.labor, y.labor) ||
    differs(x.material, y.material) ||
    differs(x.equipment, y.equipment) ||
    differs(x.subcontract, y.subcontract)
  ) {
    return true;
  }
  const uoms = new Set([
    ...Object.keys(x.quantities),
    ...Object.keys(y.quantities),
  ]);
  for (const u of uoms) {
    if (differs(x.quantities[u] ?? 0, y.quantities[u] ?? 0)) return true;
  }
  return false;
}

export type CbsChangeStatus = "added" | "removed" | "changed" | "same";

/** How a row's subtree moved between the baseline and the current version. */
export function cbsChangeStatus(
  current: CbsAmounts | null | undefined,
  baseline: CbsAmounts | null | undefined,
): CbsChangeStatus {
  const now = current?.rows ?? 0;
  const was = baseline?.rows ?? 0;
  if (now > 0 && was === 0) return "added";
  if (now === 0 && was > 0) return "removed";
  return cbsAmountsDiffer(current, baseline) ? "changed" : "same";
}

/**
 * Keeps only the branches where something moved. Judged on each code's own
 * bookings rather than subtree totals, so a division whose children shifted
 * by equal and opposite amounts still opens onto the shift.
 */
export function pruneUnchangedCbsNodes<T extends CbsTreeItem>(
  nodes: readonly CbsTreeNode<T>[],
  current: Readonly<Record<string, CbsAmounts>>,
  baseline: Readonly<Record<string, CbsAmounts>>,
): CbsTreeNode<T>[] {
  const changed = new Map<string, boolean>();
  const walk = (n: CbsTreeNode<T>): boolean => {
    // Same rule as the rollup: a duplicate path key carries no figures.
    const code = n.item.displayCode;
    let any =
      n.pathKey === code && cbsAmountsDiffer(current[code], baseline[code]);
    for (const c of n.children) any = walk(c) || any;
    changed.set(n.pathKey, any);
    return any;
  };
  for (const n of nodes) walk(n);
  return pruneCbsNodes(nodes, (n) => changed.get(n.pathKey) ?? false);
}
