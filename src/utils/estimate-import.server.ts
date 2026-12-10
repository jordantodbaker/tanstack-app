import ExcelJS from "exceljs";

/** SERVER-ONLY (exceljs is ~1 MB): an uploaded workbook as plain cell text. */

export type ImportSheet = { name: string; grid: string[][] };

/** A report has tens of columns; this stops stray formatting far to the right. */
const MAX_COLUMNS = 100;

/** The downloadable sample, as an .xlsx. */
export async function buildSampleWorkbook(
  grid: readonly (readonly (string | number)[])[],
): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Estimate");
  for (const cells of grid) ws.addRow([...cells]);
  ws.getRow(1).font = { bold: true };
  // The headings are the first row as wide as the table.
  const width = Math.max(...grid.map((r) => r.length));
  const headerRow = grid.findIndex((r) => r.length === width) + 1;
  ws.getRow(headerRow).font = { bold: true };
  ws.getRow(grid.length).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: headerRow }];
  for (let c = 1; c <= width; c++) {
    const col = ws.getColumn(c);
    col.width = c === 3 ? 30 : c === 2 ? 20 : 13;
    if (c >= 4) col.numFmt = "#,##0.##";
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    if ("richText" in value) return value.richText.map((r) => r.text).join("");
    if ("result" in value) return cellText(value.result as ExcelJS.CellValue);
    if ("text" in value) return cellText(value.text as ExcelJS.CellValue);
    return ""; // an error value, or a formula never calculated
  }
  return String(value);
}

export async function readWorkbookSheets(
  bytes: Uint8Array,
): Promise<ImportSheet[]> {
  const wb = new ExcelJS.Workbook();
  // exceljs's types name an older Buffer than Node's.
  await wb.xlsx.load(Buffer.from(bytes) as unknown as ExcelJS.Buffer);
  return wb.worksheets
    .map((ws) => {
      const grid: string[][] = [];
      const width = Math.min(ws.columnCount, MAX_COLUMNS);
      for (let r = 1; r <= ws.rowCount; r++) {
        const row = ws.getRow(r);
        const cells: string[] = [];
        for (let c = 1; c <= width; c++) {
          const cell = row.getCell(c);
          // A merged heading's text repeats in every cell it spans.
          const covered = cell.isMerged && cell.master.address !== cell.address;
          cells.push(covered ? "" : cellText(cell.value).trim());
        }
        grid.push(cells);
      }
      return { name: ws.name, grid };
    })
    .filter((s) => s.grid.some((r) => r.some((c) => c !== "")));
}
