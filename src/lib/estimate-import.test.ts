import { describe, expect, it } from "vitest";
import {
  findHeaderRow,
  guessFields,
  importCodeKey,
  importGrantIds,
  parseAmount,
  parseCsvGrid,
  planImport,
  readImportLines,
  type ImportCatalogItem,
  type ImportLine,
} from "./estimate-import";
import { accumulateCbsAmounts, cbsAmountsTotal } from "./cbs-rollup";
import { accumulateProjectTotals } from "./project-totals";
import { bacByBucket } from "./bac-buckets";

let id = 1;
const item = (displayCode: string, status = "Active"): ImportCatalogItem => ({
  id: id++,
  displayCode,
  costCode: importCodeKey(displayCode),
  name: `Name ${displayCode}`,
  uom: "EA",
  status,
});
const parent = item("150-05-0000-00-0");
const dig = item("150-05-1000-00-L");
const pipe = item("601-10-0000-00-M");
const old = item("150-05-9000-00-L", "Inactive");
const staff = item("142-05-0000-00-L");
const CATALOG = [parent, dig, pipe, old, staff];

const line = (over: Partial<ImportLine>): ImportLine => ({
  row: 2,
  code: dig.displayCode,
  description: "",
  unit: "CY",
  quantity: 0,
  hours: 0,
  labor: 0,
  material: 0,
  equipment: 0,
  subcontract: 0,
  total: null,
  ...over,
});

describe("reading a file", () => {
  it("guesses HeavyBid-style headings", () => {
    expect(
      guessFields([
        "Biditem",
        "Cost Code",
        "Description",
        "Quantity",
        "U/M",
        "Man Hours",
        "Labor",
        "Burden",
        "Perm Material",
        "Equipment",
        "Subcontract",
        "Unit Cost",
        "Total Cost",
        "Subtotal",
      ]),
    ).toEqual([
      "ignore",
      "code",
      "description",
      "quantity",
      "unit",
      "hours",
      "labor",
      "labor",
      "material",
      "equipment",
      "subcontract",
      "ignore",
      "total",
      "ignore",
    ]);
  });

  it("finds the headings below a title block", () => {
    const grid = [["Acme Total"], [""], ["Code", "Description", "Labor"]];
    expect(findHeaderRow(grid)).toBe(2);
  });

  it("reads amounts as spreadsheets write them", () => {
    expect(parseAmount("$1,234.50")).toBe(1234.5);
    expect(parseAmount("(40)")).toBe(-40);
    expect(parseAmount("40-")).toBe(-40);
    expect(parseAmount("n/a")).toBe(0);
    expect(parseAmount("")).toBe(0);
  });

  it("adds columns mapped to the same cost, and drops lines with no figures", () => {
    const lines = readImportLines(
      [
        ["Code", "Labor", "Burden"],
        ["EARTHWORK", "", ""],
        ["A", "100", "25"],
      ],
      0,
      ["code", "labor", "labor"],
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({ row: 3, code: "A", labor: 125 });
  });

  it("parses quoted CSV cells", () => {
    expect(parseCsvGrid('﻿a,"b, ""c""\nd"\r\n1,2')).toEqual([
      ["a", 'b, "c"\nd'],
      ["1", "2"],
    ]);
  });
});

describe("planImport", () => {
  const full = line({
    quantity: 3,
    hours: 7,
    labor: 500,
    material: 100,
    equipment: 200,
    subcontract: 301,
  });

  it("splits a line into a row per kind of cost", () => {
    const plan = planImport([full], CATALOG);
    expect(plan.rows.map((r) => [r.section, r.discipline])).toEqual([
      ["TAKE_OFF", "civil"],
      ["MATERIALS", "150"],
      ["EQUIPMENT", "civil"],
      ["SUBCONTRACT", "civil"],
    ]);
  });

  it("gives every total the same dollars it previewed", () => {
    const plan = planImport([full, line({ subcontract: -50 })], CATALOG);
    const { byCode, uncoded } = accumulateCbsAmounts(plan.rows);
    expect(uncoded.rows).toBe(0);
    const a = byCode[dig.displayCode];
    expect(a.labor).toBeCloseTo(500, 6);
    expect(a.material).toBeCloseTo(100, 6);
    expect(a.equipment).toBeCloseTo(200, 6);
    expect(a.subcontract).toBeCloseTo(251, 6);
    expect(a.quantities).toEqual({ CY: 3 });
    expect(cbsAmountsTotal(a)).toBeCloseTo(plan.totals.cost, 6);

    const totals = accumulateProjectTotals(plan.rows);
    expect(totals.direct?.equipment.byL1["150"]).toBeCloseTo(200, 6);
    expect(totals.direct?.subcontract.byDigit["1"]).toBeCloseTo(251, 6);
    expect(bacByBucket(totals, (l1) => l1)["150"]).toBeCloseTo(
      plan.totals.cost,
      6,
    );
  });

  it("matches codes with or without dashes, in any case", () => {
    const plan = planImport(
      [line({ code: "150051000 00l", hours: 1 })],
      CATALOG,
    );
    expect(plan.rows[0].cbsCode).toBe(dig.displayCode);
  });

  it("numbers rows within each sheet, as the unique key needs", () => {
    const plan = planImport([full, full], CATALOG);
    const keys = plan.rows.map(
      (r) => `${r.discipline}|${r.section}|${r.position}`,
    );
    expect(new Set(keys).size).toBe(plan.rows.length);
  });

  it("sends field staff to the Support Labor sheet", () => {
    const plan = planImport(
      [line({ code: staff.displayCode, hours: 5, labor: 50 })],
      CATALOG,
    );
    expect(plan.rows[0].section).toBe("SUPPORT_LABOR");
  });

  it("leaves out lines it can't place, and says how much they hold", () => {
    const plan = planImport(
      [
        line({ code: "", material: 900 }),
        line({ code: "TOTAL", equipment: 80 }),
        line({ labor: 70, subcontract: 5 }),
      ],
      CATALOG,
    );
    expect(plan.skipped.map((s) => [s.reason, s.amount])).toEqual([
      ["no-code", 900],
      ["unknown-code", 80],
      ["labor-without-hours", 70],
    ]);
    expect(plan.totals.cost).toBe(5);
  });

  it("totals the file's own column over the imported lines only", () => {
    const plan = planImport(
      [
        line({ material: 10, total: 12 }),
        line({ code: "", material: 10, total: 999 }),
      ],
      CATALOG,
    );
    expect(plan.fileTotal).toBe(12);
  });

  it("flags a parent booked alongside its children, and retired codes", () => {
    const plan = planImport(
      [
        line({ code: parent.displayCode, material: 10 }),
        line({ material: 10 }),
        line({ code: old.displayCode, material: 10 }),
      ],
      CATALOG,
    );
    expect(plan.parentCodes).toEqual([parent.displayCode]);
    expect(plan.retiredCodes).toEqual([old.displayCode]);
  });
});

describe("importGrantIds", () => {
  it("grants active codes", () => {
    expect(importGrantIds([dig, old], new Set())).toEqual([dig.id]);
  });
  it("leaves codes beneath a roll-up to it", () => {
    expect(importGrantIds([dig, pipe], new Set([parent.displayCode]))).toEqual([
      pipe.id,
    ]);
  });
});
