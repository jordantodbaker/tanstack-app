/**
 * Which nodes to open — the path keys behind "expand all" and the color
 * legend's L0…L5 buttons.
 */
import { flattenCbsTree } from "./flatten";
import { type CbsTreeNode } from "./types";

/**
 * Path keys to open so the tree shows down to `level` and no further — what
 * the color legend's L0…L5 buttons set. Keyed on the CODE level (the legend's
 * own color key), not tree depth, so "L2" means the blue rows whatever depth
 * they landed at. Level 0 opens nothing, which is "collapse all".
 */
export function collectKeysToLevel(
  nodes: CbsTreeNode[],
  level: number,
): string[] {
  // A node at or past the target stays shut, and nothing under it can be
  // visible, so there is no reason to walk into it.
  return flattenCbsTree(nodes, (n) => n.level < level)
    .filter((n) => n.children.length > 0 && n.level < level)
    .map((n) => n.pathKey);
}

/** Path keys of every node that has children — for "Expand all". */
export function collectExpandableKeys(nodes: CbsTreeNode[]): string[] {
  return flattenCbsTree(nodes)
    .filter((n) => n.children.length > 0)
    .map((n) => n.pathKey);
}
