import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  buildSampleWorkbook,
  readWorkbookSheets,
} from "./estimate-import.server";

it("reads the sample workbook back as written", async () => {
  const bytes = await buildSampleWorkbook([
    ["Title"],
    [],
    ["Code", "Qty"],
    ["A", 12.5],
  ]);
  const [sheet] = await readWorkbookSheets(bytes);
  expect(sheet.grid).toEqual([
    ["Title", ""],
    ["", ""],
    ["Code", "Qty"],
    ["A", "12.5"],
  ]);
});

describe("readWorkbookSheets", () => {
  it("reads each cell as text, formulas by result, merges once", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Est");
    ws.getCell("A1").value = "Title";
    ws.mergeCells("A1:C1");
    ws.addRow(["150-05-1000-00-L", 12.5, { formula: "B2*2", result: 25 }]);
    wb.addWorksheet("Empty");
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    expect(await readWorkbookSheets(bytes)).toEqual([
      {
        name: "Est",
        grid: [
          ["Title", "", ""],
          ["150-05-1000-00-L", "12.5", "25"],
        ],
      },
    ]);
  });
});
