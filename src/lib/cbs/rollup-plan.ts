/**
 * Rolled-up codes for the Setup page — a project tracking a branch at its
 * parent rather than at each code beneath it.
 *
 * A rolled-up node is granted and its descendants are not: the project's code
 * list then holds the parent alone, which carries its children's figures. The
 * descendants are "folded" into it. Estimate rows booked to a folded code stay
 * as they are (grants only limit what the pickers offer), and still total
 * into the parent.
 *
 * Every edit is planned here as one `CbsGrantDelta` that the server applies in
 * a single write, so the two lists can't disagree after a failed save.
 */
import { flattenCbsTree } from "./flatten";
import { cbsAncestorCodes, parseCbsDisplayCode } from "./codes";
import { getNodeSelectionState } from "./selection";
import { BACKBONE_TYPE, LEVEL_DEFAULT, type CbsTreeNode } from "./types";

export type CbsGrantDelta = {
  addIds: number[];
  removeIds: number[];
  addRollupIds: number[];
  removeRollupIds: number[];
};

const descendantsOf = (node: CbsTreeNode) => node.descendantItemIds.slice(1);

/**
 * Item id of every folded code → the rolled-up node holding it. A rolled-up
 * node inside another one's branch is itself folded (rolling up the outer one
 * clears it, so this only arises from data written some other way).
 */
export function foldedCbsItems(
  nodes: readonly CbsTreeNode[],
  rolledUpIds: ReadonlySet<number>,
): Map<number, CbsTreeNode> {
  const folded = new Map<number, CbsTreeNode>();
  if (rolledUpIds.size === 0) return folded;
  for (const n of flattenCbsTree(nodes, (n) => !rolledUpIds.has(n.item.id))) {
    if (!rolledUpIds.has(n.item.id)) continue;
    for (const id of descendantsOf(n)) folded.set(id, n);
  }
  return folded;
}

/**
 * The rolled-up code holding `displayCode`, if any: what a project that has
 * rolled it up books to instead. The outermost one when they nest, matching
 * `foldedCbsItems`, for callers with a code and no tree.
 */
export function rolledUpParentCode(
  displayCode: string,
  rolledUpCodes: ReadonlySet<string>,
): string | undefined {
  if (rolledUpCodes.size === 0) return undefined;
  // `cbsAncestorCodes` starts a level up, but the tree also hangs a priced
  // line under its own account's roll-up row: 650-LB-1200-00-L is a child of
  // 650-LB-1200-00-0. So is 620-LB-1200-ST-L, a code's levels ending at its
  // first "00".
  const { l1, l2, l3, l4, l5, l6 } = parseCbsDisplayCode(displayCode);
  const segs = [l2, l3, l4, l5];
  const end = segs.indexOf(LEVEL_DEFAULT);
  const [a, b, c, d] = segs.map((s, i) =>
    end >= 0 && i > end ? LEVEL_DEFAULT : s,
  );
  const above = [
    `${l1}-${a}-${b}${c}-${d}-${BACKBONE_TYPE}`,
    // The unsized alloys keep the schedule on the parent: 655-LB-10ER-ST-L
    // is under 655-LB-1000-ST-L.
    `${l1}-${l2}-${l3}${LEVEL_DEFAULT}-${l5}-${l6}`,
    ...cbsAncestorCodes(displayCode),
  ].filter((code) => code !== displayCode && rolledUpCodes.has(code));
  return above[above.length - 1];
}

/** Granted ids plus the folded ones, which their rolled-up parent covers. */
export function coveredCbsIds(
  grantedIds: ReadonlySet<number>,
  folded: ReadonlyMap<number, CbsTreeNode>,
): Set<number> {
  const covered = new Set(grantedIds);
  for (const id of folded.keys()) covered.add(id);
  return covered;
}

/**
 * Roll `node` up: grant it, and take its descendants off both lists. A
 * descendant that was itself rolled up is absorbed into this one.
 */
export function planCbsRollUp(
  node: CbsTreeNode,
  grantedIds: ReadonlySet<number>,
  rolledUpIds: ReadonlySet<number>,
): CbsGrantDelta {
  const below = descendantsOf(node);
  return {
    addIds: grantedIds.has(node.item.id) ? [] : [node.item.id],
    removeIds: below.filter((id) => grantedIds.has(id)),
    addRollupIds: [node.item.id],
    removeRollupIds: below.filter((id) => rolledUpIds.has(id)),
  };
}

/**
 * Undo a roll-up. The parent stays granted, and descendants the estimate
 * books to are granted again so the rows on them stay pickable; the rest are
 * left for the admin to tick.
 */
export function planCbsUnroll(
  node: CbsTreeNode,
  grantedIds: ReadonlySet<number>,
  bookedIds: ReadonlySet<number>,
): CbsGrantDelta {
  return {
    addIds: descendantsOf(node).filter(
      (id) => bookedIds.has(id) && !grantedIds.has(id),
    ),
    removeIds: [],
    addRollupIds: [],
    removeRollupIds: [node.item.id],
  };
}

/**
 * A grant checkbox click. Read against the covered set, so a rolled-up
 * node reads as ticked and ticking an ancestor never grants a folded code.
 * Unticking takes any roll-up in the branch with it: a roll-up on a code the
 * project can't use means nothing. Null when the click changes nothing.
 */
export function planCbsToggle(
  node: CbsTreeNode,
  grantedIds: ReadonlySet<number>,
  rolledUpIds: ReadonlySet<number>,
  coveredIds: Set<number>,
): CbsGrantDelta | null {
  const ids = node.descendantItemIds;
  const uncheck = getNodeSelectionState(node, coveredIds) === "checked";
  const delta: CbsGrantDelta = uncheck
    ? {
        addIds: [],
        removeIds: ids.filter((id) => grantedIds.has(id)),
        addRollupIds: [],
        removeRollupIds: ids.filter((id) => rolledUpIds.has(id)),
      }
    : {
        addIds: ids.filter((id) => !coveredIds.has(id)),
        removeIds: [],
        addRollupIds: [],
        removeRollupIds: [],
      };
  return isEmptyCbsGrantDelta(delta) ? null : delta;
}

/** Ids the estimate books to that the project neither grants nor folds. */
export function uncoveredBookedCbsIds(
  nodes: readonly CbsTreeNode[],
  bookedIds: ReadonlySet<number>,
  coveredIds: ReadonlySet<number>,
): number[] {
  const out: number[] = [];
  for (const n of flattenCbsTree(nodes)) {
    if (bookedIds.has(n.item.id) && !coveredIds.has(n.item.id)) {
      out.push(n.item.id);
    }
  }
  return out;
}

export function isEmptyCbsGrantDelta(d: CbsGrantDelta): boolean {
  return (
    d.addIds.length === 0 &&
    d.removeIds.length === 0 &&
    d.addRollupIds.length === 0 &&
    d.removeRollupIds.length === 0
  );
}

/** `delta` applied to the two id sets, for the optimistic update. */
export function applyCbsGrantDelta(
  grantedIds: ReadonlySet<number>,
  rolledUpIds: ReadonlySet<number>,
  delta: CbsGrantDelta,
): { granted: Set<number>; rolledUp: Set<number> } {
  const granted = new Set(grantedIds);
  const rolledUp = new Set(rolledUpIds);
  for (const id of delta.addIds) granted.add(id);
  for (const id of delta.removeIds) granted.delete(id);
  for (const id of delta.addRollupIds) rolledUp.add(id);
  for (const id of delta.removeRollupIds) rolledUp.delete(id);
  return { granted, rolledUp };
}
