import { describe, expect, it } from "vitest";
import {
  accumulateCbsAmounts,
  buildCbsRollupTree,
  cbsAmountsTotal,
  cbsRollupItems,
  describeCbsQuantity,
  rollupCbsTree,
  type CbsEstimateLine,
} from "./cbs-rollup";
import { parseCbsDisplayCode, type CbsTreeItem } from "./cbs-tree";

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
    line("150-05-1000-00-L", { quantity: "100", laborHours: "10", laborRate: "80" }),
    line("150-05-2000-00-L", { quantity: "50", laborHours: "5", laborRate: "80", unit: "LF" }),
    line("150-05-2000-00-L", { quantity: "25", laborHours: "5", laborRate: "80", unit: "LF" }),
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
    expect(rollup.get("150-05-1000-00-L")!.total.quantities).toEqual({ CY: 100 });
    expect(rollup.get("150-05-2000-00-L")!.total.quantities).toEqual({ LF: 75 });
    expect(civil.total.quantities).toEqual({ CY: 100, LF: 75 });
  });

  it("drops branches the estimate does not book to", () => {
    const nodes = buildCbsRollupTree(catalog, byCode);
    const codes: string[] = [];
    const walk = (list: typeof nodes) =>
      list.forEach((n) => {
        codes.push(n.item.displayCode);
        walk(n.children);
      });
    walk(nodes);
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
    expect(describeCbsQuantity({ LF: 3 }, f)).toEqual({ value: "3", uom: "LF" });
    const mixed = describeCbsQuantity({ LF: 3, CY: 2 }, f);
    expect(mixed.value).toBe("Mixed");
    expect(mixed.title).toBe("2 CY\n3 LF");
  });
});
