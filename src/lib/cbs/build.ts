/**
 * The CBS hierarchy shared by the Setup page (allow-list editor) and the CBS
 * Sample page (color-by-depth viewer). One builder so both pages agree on
 * parent/child expansion.
 *
 * Ancestry comes from the display code `XXX-YY-ZZWW-VV-T`: the group root
 * (`getGroupL1`: 601 → 600, 012 → 010), then the L1 account when it differs
 * from its group, then each further non-"00" segment (YY, ZZ, WW, VV),
 * stopping at the first "00". A row whose immediate ancestor code is absent
 * nests under the nearest ancestor that does exist, so the tree never shows
 * placeholder rows and depth = real nesting depth.
 *
 * Parenting is cost-type aware (T = 0 backbone / S sub / M material / L, E,
 * O, D, …). A priced line whose account has a "0" roll-up row is that row's
 * child and a leaf: 012-35-0000-00-L sits under 012-35-0000-00-0 beside
 * 012-35-0500-00-L, never above it. Any other row parents to the nearest
 * existing ancestor level, taking the code of its OWN cost type there before
 * the "0" backbone, so a typed summary with no roll-up (052-15-0000-00-L)
 * still gathers its own accounts. A child is therefore one level deeper than
 * its parent, which is how the Master CBS Dictionary workbook reads.
 */
import { BACKBONE_TYPE, type CbsTreeItem, type CbsTreeNode } from "./types";
import { costType, lineage, sortCbsItems } from "./codes";
import { cbsSearchHaystack } from "./filter";
import { buildCbsLegacyTree } from "./legacy";

export function buildCbsTree<T extends CbsTreeItem>(
  items: readonly T[],
): CbsTreeNode<T>[] {
  // Legacy phase codes have no `XXX-YY-ZZWW-VV-T` ancestry to read, so they
  // nest by their own rule and follow the CBS proper.
  const legacy = items.filter((i) => i.legacy);
  if (legacy.length > 0) {
    return [
      ...buildCbsTree(items.filter((i) => !i.legacy)),
      ...buildCbsLegacyTree(legacy),
    ];
  }

  type Build = { depth: number; level: number; item: T; children: Build[] };

  const roots: Build[] = [];
  // Every placed node keyed by "lineage|type" so a row can find the nearest
  // existing ancestor of its own cost type, then of the "0" backbone. The
  // first row to claim a key keeps it (sorted order → the backbone-most row).
  const placed = new Map<string, Build>();
  const seenKeys = new Map<string, number>();
  const keys = new Map<Build, string>();

  for (const item of sortCbsItems(items)) {
    const type = costType(item);
    const { key, ancestors, level } = lineage(item);

    let parent: Build | null = null;
    // The "0" cost type IS the account's roll-up code, so an account's priced
    // variants are its children rather than its siblings: 013-00-0000-00-M and
    // -S belong under 013-00-0000-00-0, not beside it. Checked before the
    // ancestor walk, because that walk would otherwise hand them to the
    // account's own parent and leave the three looking like peers.
    //
    // `lineage` keys on the level segments alone, so an account and all its
    // cost types share one key and are told apart by the "|type" suffix.
    const ownRollUp =
      type === BACKBONE_TYPE
        ? null
        : (placed.get(`${key}|${BACKBONE_TYPE}`) ?? null);
    parent = ownRollUp;

    if (!parent) {
      // Nearest level first, so a row never skips a closer summary for a
      // farther one; within a level, its own cost type before the backbone.
      for (const a of ancestors) {
        const hit =
          placed.get(`${a}|${type}`) ?? placed.get(`${a}|${BACKBONE_TYPE}`);
        if (hit) {
          parent = hit;
          break;
        }
      }
    }

    const node: Build = {
      depth: parent ? parent.depth + 1 : 0,
      // Color follows the nesting when a row sits under its own roll-up: the
      // variant reads one level in from the account it prices.
      level: ownRollUp ? ownRollUp.level + 1 : level,
      item,
      children: [],
    };
    if (parent) parent.children.push(node);
    else roots.push(node);
    // A priced line under its own roll-up is a leaf: 012-35-0000-00-L prices
    // "HO Project Controls", and the account's other codes (012-35-0500-00-L,
    // …) are its siblings under 012-35-0000-00-0, not its children. Only a
    // typed line with no roll-up row (052-15-0000-00-L) stands in as a
    // parent. This covers a group root's twins too (Civil Subcontracts beside
    // Civil Shop Materials), whose roll-up is the root.
    const actsAsAncestor = !ownRollUp;
    if (actsAsAncestor && !placed.has(`${key}|${type}`)) {
      placed.set(`${key}|${type}`, node);
    }

    const dupes = seenKeys.get(item.displayCode) ?? 0;
    seenKeys.set(item.displayCode, dupes + 1);
    keys.set(node, dupes ? `${item.displayCode}#${item.id}` : item.displayCode);
  }

  function toOutput(node: Build): CbsTreeNode<T> {
    const children = node.children.map(toOutput);
    const descendantItemIds: number[] = [node.item.id];
    for (const c of children) descendantItemIds.push(...c.descendantItemIds);
    return {
      pathKey: keys.get(node)!,
      depth: node.depth,
      level: node.level,
      item: node.item,
      children,
      descendantItemIds,
      searchHaystack: cbsSearchHaystack(node.item),
    };
  }

  return roots.map(toOutput);
}
