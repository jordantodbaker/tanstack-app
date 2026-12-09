/**
 * Depth-first, parent-before-children listing of a CBS tree — the one walk
 * the expansion helpers, the tree panel and the CBS Summary all need.
 */
import { type CbsTreeItem, type CbsTreeNode } from "./types";

/**
 * Every node in display order. `descend` decides whether a node's children
 * are listed too (default: always), so a caller can stop at collapsed rows
 * or at a level without writing its own recursion.
 */
export function flattenCbsTree<T extends CbsTreeItem>(
  nodes: readonly CbsTreeNode<T>[],
  descend: (node: CbsTreeNode<T>) => boolean = () => true,
): CbsTreeNode<T>[] {
  const out: CbsTreeNode<T>[] = [];
  const walk = (list: readonly CbsTreeNode<T>[]) => {
    for (const n of list) {
      out.push(n);
      if (n.children.length > 0 && descend(n)) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
