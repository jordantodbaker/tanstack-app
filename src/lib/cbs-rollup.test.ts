import { describe, expect, it } from "vitest";
import {
  accumulateCbsAmounts,
  buildCbsRollupTree,
  cbsMoved,
  cbsAmountsOutsideTree,
  sumCbsRoots,
  cbsChangeStatus,
  mergeCbsRollupItems,
  pruneUnchangedCbsNodes,
  cbsAmountsTotal,
  cbsRollupItems,
  describeCbsQuantity,
  rollupCbsTree,
  type CbsEstimateLine,
} from "./cbs-rollup";
import {
  flattenCbsTree,
  parseCbsDisplayCode,
  type CbsTreeItem,
  type CbsTreeNode,
} from "./cbs-tree";

/** Every code in a tree, in display order. */
const codesOf = (nodes: readonly CbsTreeNode[]) =>
  flattenCbsTree(nodes).map((n) => n.item.displayCode);

let id = 1;
const item = (displayCode: string, name: string, uom = ""): CbsTreeItem => ({
  id: id++,
  ...parseCbsDisplayCode(displayCode),
  displayCode,
  name,
  accountDescription: "",
  uom,
});

const line = (
  cbsCode: string,
  over: Partial<CbsEstimateLine> = {},
): CbsEstimateLine => ({
  cbsCode,
  section: "TAKE_OFF",
  quantity: "",
  laborHours: "",
  laborRate: "",
  materialCost: "",
  unit: "",
  ...over,
});

const catalog = [
  item("100-00-0000-00-0", "Civil"),
  item("150-00-0000-00-0", "Earthwork"),
  item("150-05-0000-00-0", "Excavation"),
  item("150-05-1000-00-L", "Mass Excavation", "CY"),
  item("150-05-2000-00-L", "Trench Excavation", "LF"),
  item("141-00-0000-00-M", "Civil Field Materials"),
];

describe("accumulateCbsAmounts", () => {
  it("prices lines as the Summary does", () => {
    const { byCode } = accumulateCbsAmounts([
      line("150-05-1000-00-L", {
        quantity: "100",
        laborHours: "10",
        laborRate: "80",
        unit: "CY",
      }),
      line("141-00-0000-00-M", {
        section: "MATERIALS",
        quantity: "4",
        materialCost: "25",
        unit: "EA",
      }),
      line("012-05-0000-00-L", {
        section: "SUPPORT_LABOR",
        laborHours: "40",
        laborRate: "100",
      }),
    ]);
    expect(byCode["150-05-1000-00-L"]).toMatchObject({
      labor: 800,
      laborHours: 10,
      quantities: { CY: 100 },
      rows: 1,
    });
    // Material dollars, but not material quantity.
    expect(byCode["141-00-0000-00-M"]).toMatchObject({
      material: 100,
      quantities: {},
    });
    expect(byCode["012-05-0000-00-L"].labor).toBe(4000);
  });

  it("skips blank template rows and buckets uncoded ones", () => {
    const { byCode, uncoded } = accumulateCbsAmounts([
      line("150-05-1000-00-L"),
      line("", { laborHours: "2", laborRate: "50" }),
    ]);
    expect(byCode).toEqual({});
    expect(uncoded).toMatchObject({ labor: 100, rows: 1 });
  });
});

describe("rollupCbsTree", () => {
  const { byCode } = accumulateCbsAmounts([
    line("150-05-1000-00-L", {
      quantity: "100",
      laborHours: "10",
      laborRate: "80",
    }),
    line("150-05-2000-00-L", {
      quantity: "50",
      laborHours: "5",
      laborRate: "80",
      unit: "LF",
    }),
    line("150-05-2000-00-L", {
      quantity: "25",
      laborHours: "5",
      laborRate: "80",
      unit: "LF",
    }),
  ]);

  it("totals each row's subtree onto the row", () => {
    const nodes = buildCbsRollupTree(catalog, byCode);
    const rollup = rollupCbsTree(nodes, byCode);
    const civil = rollup.get("100-00-0000-00-0")!;
    expect(cbsAmountsTotal(civil.total)).toBe(1600);
    expect(civil.total.laborHours).toBe(20);
    expect(civil.total.rows).toBe(3);
    expect(civil.own).toBeNull();
    // A row with no unit takes its code's UOM.
    expect(rollup.get("150-05-1000-00-L")!.total.quantities).toEqual({
      CY: 100,
    });
    expect(rollup.get("150-05-2000-00-L")!.total.quantities).toEqual({
      LF: 75,
    });
    expect(civil.total.quantities).toEqual({ CY: 100, LF: 75 });
  });

  it("drops branches the estimate does not book to", () => {
    const codes = codesOf(buildCbsRollupTree(catalog, byCode));
    expect(codes).not.toContain("141-00-0000-00-M");
    expect(codes).toContain("150-05-2000-00-L");
  });
});

describe("cbsRollupItems", () => {
  it("stands in for booked codes the catalog lacks, under their parent", () => {
    const booked = ["150-05-1000-00-L", "150-05-3000-00-L", "not a code"];
    const { items, unplaced } = cbsRollupItems(catalog, booked);
    expect(unplaced).toEqual(["not a code"]);
    const stand = items.find((i) => i.displayCode === "150-05-3000-00-L")!;
    expect(stand.notInCbs).toBe(true);

    const { byCode } = accumulateCbsAmounts([
      line("150-05-3000-00-L", { laborHours: "1", laborRate: "10" }),
    ]);
    const nodes = buildCbsRollupTree(items, byCode);
    const excavation = rollupCbsTree(nodes, byCode).get("150-05-0000-00-0")!;
    expect(excavation.total.labor).toBe(10);
  });
});

describe("describeCbsQuantity", () => {
  const f = (n: number) => String(n);
  it("shows one unit plainly and mixed units as Mixed", () => {
    expect(describeCbsQuantity({}, f)).toEqual({ value: "", uom: "" });
    expect(describeCbsQuantity({ LF: 3 }, f)).toEqual({
      value: "3",
      uom: "LF",
    });
    const mixed = describeCbsQuantity({ LF: 3, CY: 2 }, f);
    expect(mixed.value).toBe("Mixed");
    expect(mixed.title).toBe("2 CY\n3 LF");
  });
});

describe("comparing versions", () => {
  const base = accumulateCbsAmounts([
    line("150-05-1000-00-L", {
      quantity: "100",
      laborHours: "10",
      laborRate: "80",
    }),
    line("150-05-2000-00-L", {
      quantity: "50",
      laborHours: "5",
      laborRate: "80",
    }),
  ]).byCode;
  const cur = accumulateCbsAmounts([
    line("150-05-1000-00-L", {
      quantity: "100",
      laborHours: "10",
      laborRate: "80",
    }),
    line("141-00-0000-00-M", {
      section: "MATERIALS",
      quantity: "2",
      materialCost: "10",
    }),
  ]).byCode;

  it("keeps branches booked in either version", () => {
    const codes = codesOf(buildCbsRollupTree(catalog, cur, base));
    expect(codes).toContain("150-05-2000-00-L"); // removed
    expect(codes).toContain("141-00-0000-00-M"); // added
  });

  it("names how a row moved", () => {
    const nodes = buildCbsRollupTree(catalog, cur, base);
    const now = rollupCbsTree(nodes, cur);
    const was = rollupCbsTree(nodes, base);
    const status = (code: string) =>
      cbsChangeStatus(now.get(code)?.total, was.get(code)?.total);
    expect(status("150-05-1000-00-L")).toBe("same");
    expect(status("150-05-2000-00-L")).toBe("removed");
    expect(status("141-00-0000-00-M")).toBe("added");
    expect(status("100-00-0000-00-0")).toBe("changed");
  });

  it("prunes to what moved, by each code's own bookings", () => {
    const nodes = buildCbsRollupTree(catalog, cur, base);
    const codes = codesOf(pruneUnchangedCbsNodes(nodes, cur, base));
    expect(codes).not.toContain("150-05-1000-00-L");
    expect(codes).toContain("150-05-2000-00-L");
    expect(codes).toContain("100-00-0000-00-0");
  });

  it("finds offsetting moves a subtree total hides", () => {
    const a = accumulateCbsAmounts([
      line("150-05-1000-00-L", { laborHours: "10", laborRate: "80" }),
      line("150-05-2000-00-L", { laborHours: "5", laborRate: "80" }),
    ]).byCode;
    const b = accumulateCbsAmounts([
      line("150-05-1000-00-L", { laborHours: "5", laborRate: "80" }),
      line("150-05-2000-00-L", { laborHours: "10", laborRate: "80" }),
    ]).byCode;
    const nodes = buildCbsRollupTree(catalog, a, b);
    expect(codesOf(pruneUnchangedCbsNodes(nodes, a, b))).toContain(
      "150-05-2000-00-L",
    );
  });

  it("merges two versions' rows once per code, renumbering stand-ins", () => {
    const x = cbsRollupItems(catalog, ["150-05-3000-00-L"]).items;
    const y = cbsRollupItems(catalog, [
      "150-05-4000-00-L",
      "150-05-3000-00-L",
    ]).items;
    const merged = mergeCbsRollupItems(x, y);
    const codes = merged.map((i) => i.displayCode);
    expect(new Set(codes).size).toBe(codes.length);
    const ids = merged.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("pruning deep branches", () => {
  it("drops an empty grandchild even when its parent stays", () => {
    // Civil → Earthwork → Excavation → {Mass (booked), Trench (empty)}
    const { byCode } = accumulateCbsAmounts([
      line("150-05-1000-00-L", { laborHours: "1", laborRate: "10" }),
    ]);
    const codes = codesOf(buildCbsRollupTree(catalog, byCode));
    expect(codes).toContain("150-05-1000-00-L");
    expect(codes).not.toContain("150-05-2000-00-L");
  });
});

describe("cbsMoved", () => {
  it("treats sub-cent differences as rounding", () => {
    expect(cbsMoved(0.004)).toBe(false);
    expect(cbsMoved(-0.004)).toBe(false);
    expect(cbsMoved(0.01)).toBe(true);
    expect(cbsMoved(-12)).toBe(true);
  });
});

describe("totals over a tree", () => {
  const { byCode, uncoded } = accumulateCbsAmounts([
    line("150-05-1000-00-L", { laborHours: "10", laborRate: "80" }),
    line("150-05-9000-00-L", { laborHours: "1", laborRate: "50" }), // not in the catalog
    line("", { laborHours: "2", laborRate: "25" }),
  ]);
  const nodes = buildCbsRollupTree(catalog, byCode);

  it("sums the roots shown", () => {
    const total = sumCbsRoots(nodes, rollupCbsTree(nodes, byCode));
    expect(total.labor).toBe(800);
  });

  it("counts uncoded rows and codes the tree lacks as outside it", () => {
    const outside = cbsAmountsOutsideTree(nodes, byCode, uncoded);
    expect(outside.labor).toBe(50 + 50);
    expect(outside.rows).toBe(2);
  });
});
