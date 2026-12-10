import { describe, expect, it } from "vitest";
import {
  buildCbsTree,
  flattenCbsTree,
  parseCbsDisplayCode,
  type CbsTreeItem,
  type CbsTreeNode,
} from "../cbs-tree";
import {
  applyCbsGrantDelta,
  coveredCbsIds,
  foldedCbsItems,
  planCbsRollUp,
  planCbsToggle,
  planCbsUnroll,
  rolledUpParentCode,
  uncoveredBookedCbsIds,
} from "./rollup-plan";

let id = 1;
const item = (displayCode: string): CbsTreeItem => ({
  id: id++,
  ...parseCbsDisplayCode(displayCode),
  displayCode,
  name: displayCode,
  accountDescription: "",
  uom: "",
});

const div = item("600-00-0000-00-0");
const sys = item("612-00-0000-00-0");
const grp = item("612-55-0000-00-0");
const a = item("612-55-1000-00-L");
const b = item("612-55-2000-00-L");
const other = item("700-00-0000-00-0");
const tree = buildCbsTree([div, sys, grp, a, b, other]);
const node = (it: CbsTreeItem): CbsTreeNode =>
  flattenCbsTree(tree).find((n) => n.item.id === it.id)!;
const ids = (...items: CbsTreeItem[]) => new Set(items.map((i) => i.id));

describe("foldedCbsItems", () => {
  it("maps every code beneath a rolled-up one to it", () => {
    const folded = foldedCbsItems(tree, ids(grp));
    expect([...folded.keys()].sort()).toEqual([a.id, b.id].sort());
    expect(folded.get(a.id)?.item.id).toBe(grp.id);
  });

  it("lets the outermost roll-up hold a nested one", () => {
    const folded = foldedCbsItems(tree, ids(sys, grp));
    expect(folded.get(grp.id)?.item.id).toBe(sys.id);
    expect(folded.get(a.id)?.item.id).toBe(sys.id);
  });

  it("is empty with nothing rolled up", () => {
    expect(foldedCbsItems(tree, new Set()).size).toBe(0);
  });
});

describe("planCbsRollUp", () => {
  it("grants the node and clears the grants and roll-ups beneath it", () => {
    expect(planCbsRollUp(node(sys), ids(a), ids(grp))).toEqual({
      addIds: [sys.id],
      removeIds: [a.id],
      addRollupIds: [sys.id],
      removeRollupIds: [grp.id],
    });
  });

  it("does not re-grant a node already granted", () => {
    expect(planCbsRollUp(node(grp), ids(grp), new Set()).addIds).toEqual([]);
  });
});

describe("planCbsUnroll", () => {
  it("keeps the parent and re-grants only the booked codes beneath it", () => {
    expect(planCbsUnroll(node(grp), ids(grp), ids(b))).toEqual({
      addIds: [b.id],
      removeIds: [],
      addRollupIds: [],
      removeRollupIds: [grp.id],
    });
  });
});

describe("planCbsToggle", () => {
  const plan = (n: CbsTreeNode, granted: Set<number>, rolled: Set<number>) =>
    planCbsToggle(
      n,
      granted,
      rolled,
      coveredCbsIds(granted, foldedCbsItems(tree, rolled)),
    );

  it("ticks an ancestor without granting the folded codes", () => {
    expect(plan(node(div), ids(grp), ids(grp))?.addIds).toEqual([
      div.id,
      sys.id,
    ]);
  });

  it("unticks a rolled-up branch, roll-up and all", () => {
    expect(plan(node(sys), ids(sys, grp), ids(grp))).toEqual({
      addIds: [],
      removeIds: [sys.id, grp.id],
      addRollupIds: [],
      removeRollupIds: [grp.id],
    });
  });

  it("is null when the click changes nothing", () => {
    const empty = buildCbsTree([item("800-00-0000-00-0")])[0];
    expect(
      planCbsToggle(
        { ...empty, descendantItemIds: [] },
        new Set(),
        new Set(),
        new Set(),
      ),
    ).toBeNull();
  });
});

describe("uncoveredBookedCbsIds", () => {
  it("lists booked codes neither granted nor folded", () => {
    const covered = coveredCbsIds(ids(grp), foldedCbsItems(tree, ids(grp)));
    expect(uncoveredBookedCbsIds(tree, ids(a, other), covered)).toEqual([
      other.id,
    ]);
  });
});

describe("applyCbsGrantDelta", () => {
  it("applies both halves without touching the inputs", () => {
    const granted = ids(a);
    const rolled = ids(grp);
    const next = applyCbsGrantDelta(granted, rolled, {
      addIds: [sys.id],
      removeIds: [a.id],
      addRollupIds: [sys.id],
      removeRollupIds: [grp.id],
    });
    expect([...next.granted]).toEqual([sys.id]);
    expect([...next.rolledUp]).toEqual([sys.id]);
    expect([...granted]).toEqual([a.id]);
  });
});

describe("rolledUpParentCode", () => {
  const at = (code: string, ...rolled: string[]) =>
    rolledUpParentCode(code, new Set(rolled));

  it("finds the roll-up above a code, at any level", () => {
    expect(at("650-LB-12ER-ST-L", "650-LB-1200-00-0")).toBe("650-LB-1200-00-0");
    expect(at("650-LB-12ER-ST-L", "600-00-0000-00-0")).toBe("600-00-0000-00-0");
  });

  it("counts an account's own roll-up row as above its priced line", () => {
    expect(at("650-LB-1200-00-L", "650-LB-1200-00-0")).toBe("650-LB-1200-00-0");
    expect(at("620-LB-1200-ST-L", "620-LB-1200-00-0")).toBe("620-LB-1200-00-0");
    expect(at("655-LB-10ER-ST-L", "655-LB-1000-ST-L")).toBe("655-LB-1000-ST-L");
  });

  it("takes the outermost of two", () => {
    expect(
      at("650-LB-12ER-ST-L", "650-LB-0000-00-0", "650-00-0000-00-0"),
    ).toBe("650-00-0000-00-0");
  });

  it("finds nothing for the roll-up itself or another branch", () => {
    expect(at("650-00-0000-00-0", "650-00-0000-00-0")).toBeUndefined();
    expect(at("620-LB-1200-ST-L", "650-00-0000-00-0")).toBeUndefined();
  });
});
