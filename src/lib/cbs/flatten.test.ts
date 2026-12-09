import { describe, expect, it } from "vitest";
import {
  buildCbsTree,
  parseCbsDisplayCode,
  type CbsTreeItem,
} from "../cbs-tree";
import { flattenCbsTree } from "./flatten";

let id = 1;
const item = (displayCode: string): CbsTreeItem => ({
  id: id++,
  ...parseCbsDisplayCode(displayCode),
  displayCode,
  name: displayCode,
  accountDescription: "",
  uom: "",
});

const nodes = buildCbsTree([
  item("100-00-0000-00-0"),
  item("150-00-0000-00-0"),
  item("150-05-0000-00-0"),
  item("150-05-1000-00-L"),
  item("200-00-0000-00-0"),
]);

describe("flattenCbsTree", () => {
  it("lists parents before children, in display order", () => {
    expect(flattenCbsTree(nodes).map((n) => n.item.displayCode)).toEqual([
      "100-00-0000-00-0",
      "150-00-0000-00-0",
      "150-05-0000-00-0",
      "150-05-1000-00-L",
      "200-00-0000-00-0",
    ]);
  });
  it("lists a node but not its children when told not to descend", () => {
    const shallow = flattenCbsTree(
      nodes,
      (n) => n.item.displayCode !== "150-00-0000-00-0",
    );
    expect(shallow.map((n) => n.item.displayCode)).toEqual([
      "100-00-0000-00-0",
      "150-00-0000-00-0",
      "200-00-0000-00-0",
    ]);
  });
});
