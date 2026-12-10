import { describe, expect, it } from "vitest";
import { SAMPLE_CODES, buildSampleGrid } from "./sample-estimate";
import {
  findHeaderRow,
  guessFields,
  importCodeKey,
  planImport,
  readImportLines,
} from "./estimate-import";

const items = SAMPLE_CODES.map((displayCode, id) => ({
  id,
  displayCode,
  costCode: importCodeKey(displayCode),
  name: displayCode,
  uom: "EA",
  status: "Active",
}));

function importGrid(list: typeof items) {
  const grid = buildSampleGrid(list).map((r) => r.map(String));
  const header = findHeaderRow(grid);
  return planImport(
    readImportLines(grid, header, guessFields(grid[header])),
    list,
  );
}

describe("the sample estimate", () => {
  it("imports as downloaded, matching its own total", () => {
    const plan = importGrid(items);
    expect(plan.items).toHaveLength(SAMPLE_CODES.length);
    expect(plan.fileTotal).toBe(plan.totals.cost);
    expect(plan.totals).toEqual({
      hours: 2448,
      labor: 181440,
      material: 376200,
      equipment: 62600,
      subcontract: 30400,
      cost: 650640,
    });
    expect(plan.parentCodes).toEqual([]);
  });

  it("leaves out only its grand total", () => {
    const { skipped } = importGrid(items);
    expect(skipped.map((s) => [s.reason, s.amount])).toEqual([
      ["no-code", 650640],
    ]);
  });

  it("drops a line whose code the CBS no longer offers", () => {
    const plan = importGrid(items.slice(1));
    expect(plan.items).toHaveLength(items.length - 1);
    expect(plan.fileTotal).toBe(plan.totals.cost);
  });
});
