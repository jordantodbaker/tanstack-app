/**
 * Importing an estimate exported from HeavyBid: what the spreadsheet's columns
 * mean, and which estimate rows each of its lines becomes.
 *
 * Pure, because it runs twice — in the browser for the preview and on the
 * server for the save — and the two must agree on every dollar.
 *
 * HeavyBid's cost codes are the CBS's own, so a line whose code the CBS does
 * not hold is most likely a heading or a subtotal. Those are left out, and
 * reported with their dollars, rather than imported and counted twice.
 */
import { cbsAncestorCodes, cbsIsActive, parseCbsDisplayCode } from "./cbs-tree";
import { isPlaceableCbsCode } from "./cbs-rollup";
import { rolledUpParentCode } from "./cbs/rollup-plan";
import { disciplineForL1 } from "./cvr-bucket";
import { isSupportL1 } from "~/config/disciplines-data";

// ── Columns ────────────────────────────────────────────────────────────────

export const IMPORT_FIELDS = [
  { key: "ignore", label: "Ignore" },
  { key: "code", label: "Cost code" },
  { key: "description", label: "Description" },
  { key: "quantity", label: "Quantity" },
  { key: "unit", label: "Unit" },
  { key: "hours", label: "Man-hours" },
  { key: "labor", label: "Labor $" },
  { key: "material", label: "Material $" },
  { key: "equipment", label: "Equipment $" },
  { key: "subcontract", label: "Subcontract $" },
  { key: "total", label: "Total $ (to check against)" },
] as const;

export type ImportField = (typeof IMPORT_FIELDS)[number]["key"];

const MONEY_FIELDS = ["labor", "material", "equipment", "subcontract"] as const;

/** Columns that add together when a file splits a cost (labor and burden). */
const ADDITIVE: ReadonlySet<ImportField> = new Set([...MONEY_FIELDS, "hours"]);

export type Grid = readonly (readonly string[])[];

/** What a column heading most likely is. First match wins, so order matters. */
function guessField(header: string): ImportField {
  const h = header
    .toLowerCase()
    .replace(/[._\s]+/g, " ")
    .trim();
  if (h === "") return "ignore";
  if (/^(u ?\/ ?m|uom|units?|unit of measure|units of measure)$/.test(h)) {
    return "unit";
  }
  // Unit prices and production rates look like the totals they sit beside.
  if (/\/|\brates?\b|\bper\b|%|\bunit (cost|price)\b/.test(h)) return "ignore";
  if (/^sub ?-?total/.test(h)) return "total";
  if (/^((cost|cbs|activity|account|phase) ?)?(code|no|number|#)$/.test(h)) {
    return "code";
  }
  if (h === "cbs" || h === "activity") return "code";
  if (/desc|^name$/.test(h)) return "description";
  if (/\b(qty|quantity)\b/.test(h)) return "quantity";
  if (/hours|\bhrs?\b|^mhs?$/.test(h)) {
    return /equip/.test(h) ? "ignore" : "hours";
  }
  if (/\bsub/.test(h)) return "subcontract";
  if (/equip|\beq\b/.test(h)) return "equipment";
  if (/mat'?l|\bmat|\bmaterial/.test(h)) return "material";
  if (/labor|burden/.test(h)) return "labor";
  if (/\btotal\b/.test(h)) return "total";
  return "ignore";
}

/** The fields of one heading row; a field that can't add up is taken once. */
export function guessFields(headers: readonly string[]): ImportField[] {
  const taken = new Set<ImportField>();
  return headers.map((h) => {
    const f = guessField(h);
    if (f === "ignore" || ADDITIVE.has(f)) return f;
    if (taken.has(f)) return "ignore";
    taken.add(f);
    return f;
  });
}

/** How far down to look for the headings, past a report's title block. */
const HEADER_SEARCH_ROWS = 30;

/** Index of the row that reads most like column headings; 0 if none does. */
export function findHeaderRow(grid: Grid): number {
  let best = 0;
  let bestScore = 0;
  grid.slice(0, HEADER_SEARCH_ROWS).forEach((row, i) => {
    const found = new Set(guessFields(row));
    found.delete("ignore");
    const score = found.size + (found.has("code") ? 2 : 0);
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  });
  return best;
}

// ── Lines ──────────────────────────────────────────────────────────────────

export type ImportLine = {
  /** 1-based row in the file, for messages. */
  row: number;
  code: string;
  description: string;
  unit: string;
  quantity: number;
  hours: number;
  labor: number;
  material: number;
  equipment: number;
  subcontract: number;
  /** The file's own total, when a column was mapped to it. */
  total: number | null;
};

/** "$1,234.50" → 1234.5, "(40)" → -40, blank or text → 0. */
export function parseAmount(raw: string): number {
  const s = raw.trim();
  const negative = /^\(.*\)$/.test(s) || /-$/.test(s);
  const t = s.replace(/[$,\s()]/g, "").replace(/-$/, "");
  if (t === "" || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return 0;
  const n = Number(t);
  return negative ? -Math.abs(n) : n;
}

export const lineCost = (l: ImportLine) =>
  l.labor + l.material + l.equipment + l.subcontract;

/** The lines under the headings that hold a figure. */
export function readImportLines(
  grid: Grid,
  headerRow: number,
  fields: readonly ImportField[],
): ImportLine[] {
  const lines: ImportLine[] = [];
  for (let i = headerRow + 1; i < grid.length; i++) {
    const line: ImportLine = {
      row: i + 1,
      code: "",
      description: "",
      unit: "",
      quantity: 0,
      hours: 0,
      labor: 0,
      material: 0,
      equipment: 0,
      subcontract: 0,
      total: null,
    };
    fields.forEach((f, c) => {
      const raw = (grid[i][c] ?? "").trim();
      if (f === "ignore") return;
      if (f === "code" || f === "description" || f === "unit") line[f] = raw;
      else if (f === "total") line.total = (line.total ?? 0) + parseAmount(raw);
      else line[f] += parseAmount(raw);
    });
    const figures = [...MONEY_FIELDS.map((f) => line[f]), line.hours];
    const quantityOnCode = line.code !== "" && line.quantity !== 0;
    if (figures.some((n) => n !== 0) || quantityOnCode) lines.push(line);
  }
  return lines;
}

// ── Plan ───────────────────────────────────────────────────────────────────

/** A code as the catalog's `costCode` spells it: no dashes, upper case. */
export const importCodeKey = (code: string) =>
  code.replace(/[-\s]/g, "").toUpperCase();

export type ImportCatalogItem = {
  id: number;
  costCode: string;
  displayCode: string;
  name: string;
  uom: string;
  status: string | null;
};

export type ImportSection =
  "TAKE_OFF" | "SUPPORT_LABOR" | "MATERIALS" | "EQUIPMENT" | "SUBCONTRACT";

/** One estimate row to write — the FefRow columns an import fills. */
export type ImportRow = {
  discipline: string;
  section: ImportSection;
  position: number;
  cbsCode: string;
  name: string;
  description: string;
  unit: string;
  quantity: string;
  laborHours: string;
  laborFactor: string;
  laborRate: string;
  materialCost: string;
};

export type SkippedLine = {
  line: ImportLine;
  reason: "no-code" | "unknown-code" | "labor-without-hours";
  /** Dollars and hours left out; a line can be skipped in part. */
  amount: number;
  hours: number;
};

export type ImportTotals = {
  hours: number;
  labor: number;
  material: number;
  equipment: number;
  subcontract: number;
  cost: number;
};

export type ImportPlan = {
  rows: ImportRow[];
  /** Catalog items the rows book to. */
  items: ImportCatalogItem[];
  skipped: SkippedLine[];
  totals: ImportTotals;
  /** The file's own total over the imported lines; null with no such column. */
  fileTotal: number | null;
  /** Codes booked to whose own children are booked to as well. */
  parentCodes: string[];
  /** Codes the CBS has retired: imported, but not grantable. */
  retiredCodes: string[];
};

const str = (n: number) => (n === 0 ? "" : String(n));

export function planImport(
  lines: readonly ImportLine[],
  catalog: readonly ImportCatalogItem[],
): ImportPlan {
  const byKey = new Map(catalog.map((c) => [c.costCode.toUpperCase(), c]));
  const rows: ImportRow[] = [];
  const skipped: SkippedLine[] = [];
  const items = new Map<string, ImportCatalogItem>();
  const positions = new Map<string, number>();
  const totals: ImportTotals = {
    hours: 0,
    labor: 0,
    material: 0,
    equipment: 0,
    subcontract: 0,
    cost: 0,
  };
  let fileTotal: number | null = null;

  for (const line of lines) {
    const item = byKey.get(importCodeKey(line.code));
    if (!item) {
      skipped.push({
        line,
        reason: line.code === "" ? "no-code" : "unknown-code",
        amount: lineCost(line),
        hours: line.hours,
      });
      continue;
    }
    items.set(item.displayCode, item);
    if (line.total !== null) fileTotal = (fileTotal ?? 0) + line.total;

    const l1 = parseCbsDisplayCode(item.displayCode).l1;
    const add = (
      section: ImportSection,
      over: Partial<ImportRow>,
      // A Materials sheet is keyed by L1, the others by discipline.
      discipline = section === "MATERIALS" ? l1 : disciplineForL1(l1) || l1,
    ) => {
      const key = `${discipline}|${section}`;
      const position = positions.get(key) ?? 0;
      positions.set(key, position + 1);
      rows.push({
        discipline,
        section,
        position,
        cbsCode: item.displayCode,
        name: item.name,
        description: line.description,
        unit: line.unit || item.uom,
        quantity: "",
        laborHours: "",
        laborFactor: "",
        laborRate: "",
        materialCost: "",
        ...over,
      });
    };

    // The estimate prices labor as hours × rate, so dollars with no hours
    // behind them have nowhere to go.
    const hours = line.hours > 0 ? line.hours : 0;
    const labor = hours > 0 ? line.labor : 0;
    if (line.labor !== 0 && hours === 0) {
      skipped.push({
        line,
        reason: "labor-without-hours",
        amount: line.labor,
        hours: line.hours,
      });
    }
    const otherCost = line.material + line.equipment + line.subcontract;
    if (hours > 0 || (line.quantity !== 0 && otherCost === 0)) {
      add(isSupportL1(l1) ? "SUPPORT_LABOR" : "TAKE_OFF", {
        quantity: str(line.quantity),
        laborHours: str(hours),
        // So editing the quantity later rescales the hours.
        laborFactor:
          hours > 0 && line.quantity > 0 ? str(hours / line.quantity) : "",
        laborRate: labor !== 0 ? str(labor / hours) : "",
      });
      totals.hours += hours;
      totals.labor += labor;
    }
    for (const [field, section] of [
      ["material", "MATERIALS"],
      ["equipment", "EQUIPMENT"],
      ["subcontract", "SUBCONTRACT"],
    ] as const) {
      const cost = line[field];
      if (cost === 0) continue;
      const quantity = line.quantity > 0 ? line.quantity : 1;
      add(section, {
        quantity: str(quantity),
        unit: line.quantity > 0 ? line.unit || item.uom : "LS",
        materialCost: str(cost / quantity),
      });
      totals[field] += cost;
    }
  }
  totals.cost =
    totals.labor + totals.material + totals.equipment + totals.subcontract;

  const parents = new Set<string>();
  for (const code of items.keys()) {
    if (!isPlaceableCbsCode(code)) continue;
    for (const a of cbsAncestorCodes(code)) if (items.has(a)) parents.add(a);
  }

  return {
    rows,
    items: [...items.values()],
    skipped,
    totals,
    fileTotal,
    parentCodes: [...parents].sort(),
    retiredCodes: [...items.values()]
      .filter((i) => !cbsIsActive(i.status))
      .map((i) => i.displayCode)
      .sort(),
  };
}

/**
 * The items an import should grant: active, and not beneath a code the
 * project rolls up — the roll-up already covers those.
 */
export function importGrantIds(
  items: readonly ImportCatalogItem[],
  rolledUpCodes: ReadonlySet<string>,
): number[] {
  return items
    .filter(
      (i) =>
        cbsIsActive(i.status) &&
        !(
          isPlaceableCbsCode(i.displayCode) &&
          rolledUpParentCode(i.displayCode, rolledUpCodes) !== undefined
        ),
    )
    .map((i) => i.id);
}

// ── Files ──────────────────────────────────────────────────────────────────

/** A CSV as rows of cells; quoted cells may hold commas and line breaks. */
export function parseCsvGrid(text: string): string[][] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  const endRow = () => {
    row.push(cell);
    out.push(row);
    row = [];
    cell = "";
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length > 0) endRow();
  return out;
}
