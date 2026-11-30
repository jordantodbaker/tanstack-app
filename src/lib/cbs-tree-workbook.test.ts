import { describe, expect, it } from "vitest";
import { loadCbsWorkbook } from "../../prisma/cbs-workbook";
import { buildCbsTree, type CbsTreeNode } from "./cbs-tree";

/**
 * The real `prisma/data/CBS.xlsx` through the tree every CBS page and export
 * builds: each child sits one level in from its parent. On 2026-11-30 the tree
 * hung 2,250 codes under a priced line of their own level — 012-35-0500-00-L
 * and four more under 012-35-0000-00-L rather than beside it — because a typed
 * line under its own roll-up still acted as a parent.
 */
describe("CBS.xlsx as a tree", () => {
  it("never nests a code under one at or below its own level", async () => {
    const { items } = await loadCbsWorkbook();
    const tree = buildCbsTree(items.map((r, i) => ({ ...r, id: i + 1 })));
    const wrong: string[] = [];
    let rows = 0;
    const walk = (nodes: CbsTreeNode[], parent: CbsTreeNode | null) => {
      for (const n of nodes) {
        rows++;
        if (parent && n.level <= parent.level) {
          wrong.push(
            `${n.item.displayCode} (L${n.level}) under ${parent.item.displayCode} (L${parent.level})`,
          );
        }
        walk(n.children, n);
      }
    };
    walk(tree, null);
    expect(rows).toBe(items.length);
    expect(wrong.slice(0, 20)).toEqual([]);
  });
});
