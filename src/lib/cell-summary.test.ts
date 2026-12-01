import { describe, expect, it } from "vitest";
import { makeFefRow } from "./fef-helpers";
import { summarizeCell } from "./cell-summary";
import type { CbsOption } from "./types";

const row = (over: Parameters<typeof makeFefRow>[0]) => makeFefRow(over);

const ROWS = [
  row({
    id: "201-00-0000-00-L",
    role: "Mason",
    schedule: "1x5x8",
    laborHours: "10",
    laborRate: "50",
    quantity: "100",
    unit: "LF",
  }),
  row({
    id: "202-00-0000-00-L",
    role: "Mason",
    schedule: "1x5x8",
    laborHours: "30",
    laborRate: "60",
    quantity: "20",
    unit: "EA",
  }),
  row({
    id: "201-00-0000-00-L",
    role: "Mason",
    schedule: "2x5x10",
    laborHours: "5",
    laborRate: "",
    quantity: "40",
    unit: "LF",
  }),
  row({
    id: "300-00-0000-00-L",
    role: "Ironworker",
    schedule: "1x5x8",
    laborHours: "55",
    laborRate: "80",
    quantity: "7",
    unit: "TN",
    sub: "true",
  }),
  // The trailing blank row the grid keeps for typing: never counted.
  row({ id: "__fe-blank-9" }),
];

describe("summarizeCell", () => {
  it("totals every row sharing the hovered Role, with shares of the table", () => {
    const s = summarizeCell(ROWS, "role", ROWS[0])!;
    expect(s).toMatchObject({
      column: "Role",
      value: "Mason",
      rows: 3,
      totalRows: 4,
      hours: 45,
      totalHours: 100,
      cost: 10 * 50 + 30 * 60,
      totalCost: 10 * 50 + 30 * 60 + 55 * 80,
      items: 2,
    });
  });

  it("averages the rate over rated hours only", () => {
    // 5 unrated hours would otherwise drag the average down.
    const s = summarizeCell(ROWS, "role", ROWS[0])!;
    expect(s.avgRate).toBeCloseTo((10 * 50 + 30 * 60) / 40);
    const unrated = [
      row({ id: "1", role: "Helper", laborHours: "8", laborRate: "" }),
    ];
    expect(summarizeCell(unrated, "role", unrated[0])!.avgRate).toBeNull();
  });

  it("adds quantities only within a unit, largest first", () => {
    expect(summarizeCell(ROWS, "role", ROWS[0])!.quantities).toEqual([
      { unit: "LF", quantity: 140 },
      { unit: "EA", quantity: 20 },
    ]);
  });

  it("groups the ID and Name columns by CBS code, named from the catalog", () => {
    const cbsByCode = new Map<string, CbsOption>([
      [
        "201-00-0000-00-L",
        {
          displayCode: "201-00-0000-00-L",
          name: "Brick Veneer",
          uom: "SF",
          displayDescription: null,
        },
      ],
    ]);
    for (const col of ["id", "name"]) {
      const s = summarizeCell(ROWS, col, ROWS[0], { cbsByCode })!;
      expect(s).toMatchObject({
        column: "CBS item",
        value: "201-00-0000-00-L — Brick Veneer",
        rows: 2,
        hours: 15,
      });
    }
  });

  it("groups Unit by the unit the cell shows: the catalog's, else the row's", () => {
    const cbsByCode = new Map<string, CbsOption>([
      [
        "202-00-0000-00-L",
        {
          displayCode: "202-00-0000-00-L",
          name: "Block",
          uom: "LF",
          displayDescription: null,
        },
      ],
    ]);
    const s = summarizeCell(ROWS, "unit", ROWS[0], { cbsByCode })!;
    expect(s).toMatchObject({ value: "LF", rows: 3 });
  });

  it("splits Sub into subcontracted and self-performed", () => {
    expect(summarizeCell(ROWS, "sub", ROWS[3])).toMatchObject({
      value: "Subcontracted",
      rows: 1,
    });
    expect(summarizeCell(ROWS, "sub", ROWS[0])).toMatchObject({
      value: "Self-performed",
      rows: 3,
    });
  });

  it("has nothing to say about numbers, notes, empty cells or the blank row", () => {
    for (const col of [
      "quantity",
      "laborHours",
      "laborRate",
      "totalCost",
      "notes",
    ]) {
      expect(summarizeCell(ROWS, col, ROWS[0]), col).toBeNull();
    }
    const noRole = [row({ id: "1", role: "", laborHours: "1" })];
    expect(summarizeCell(noRole, "role", noRole[0])).toBeNull();
    expect(summarizeCell(ROWS, "role", ROWS[4])).toBeNull();
  });
});

it("names a CBS item from the row when the grid has no catalog", () => {
  const rows = [
    row({ id: "139-90-0000-00-0", name: "Testing", laborHours: "1" }),
  ];
  expect(summarizeCell(rows, "name", rows[0])!.value).toBe(
    "139-90-0000-00-0 — Testing",
  );
});
