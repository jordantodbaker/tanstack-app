/**
 * Which CBS item a piping row carries, and the row fields that change with it.
 *
 * `piping-derive` says which codes a row could have; this finds the one the
 * project books to, given what it is granted and what it has rolled up. Every
 * write to a piping row comes through here, from `deriveRowPatch`.
 */
import { getGroupL1 } from "./cbs/codes";
import { rolledUpParentCode } from "./cbs/rollup-plan";
import type { WriteCtx } from "./grid-range";
import {
  parsePipingCode,
  PIPING_FAB_L1,
  pipingCodeSize,
  pipingRowCodes,
  pipingSeriesFor,
  type PipingCodeParts,
} from "./piping-derive";
import type { CbsOption, FefRow } from "./types";
import { computeBoreSize } from "./utils";

/** L1s to load for `catalogCbsOptions`: the fabrication codes, and the
 *  division root above them so a roll-up at any level is in the list. */
export const PIPING_CATALOG_L1: string[] = [
  ...new Set([...PIPING_FAB_L1, ...PIPING_FAB_L1.map(getGroupL1)]),
];

type StampCtx = Pick<
  WriteCtx,
  "cbsOptions" | "catalogCbsOptions" | "rolledUpCbsCodes"
>;

type StampIndex = {
  /** Cost code → item the project is granted. */
  granted: Map<string, CbsOption>;
  /** Cost code → any item in the CBS. */
  catalog: Map<string, CbsOption>;
  byDisplayCode: Map<string, CbsOption>;
  rolledUp: ReadonlySet<string>;
};

/** One index per ctx, built on first use: a ctx is never changed in place
 *  (see `WRITE_INDEXES` in `grid-range`). */
const INDEXES = new WeakMap<StampCtx, StampIndex>();

function indexFor(ctx: StampCtx): StampIndex {
  let idx = INDEXES.get(ctx);
  if (!idx) {
    // Last write wins in a Map, and the first option should: hence reversed.
    const granted = [...ctx.cbsOptions].reverse();
    const all = [...granted, ...(ctx.catalogCbsOptions ?? [])].reverse();
    const byCost = (items: CbsOption[]) =>
      new Map(items.flatMap((o) => (o.costCode ? [[o.costCode, o]] : [])));
    idx = {
      granted: byCost(granted),
      catalog: byCost(all),
      byDisplayCode: new Map(all.map((o) => [o.displayCode, o])),
      rolledUp: ctx.rolledUpCbsCodes ?? new Set(),
    };
    INDEXES.set(ctx, idx);
  }
  return idx;
}

/** The item for the first of `codes` the project can book to, then the first
 *  the CBS holds at all. A code beneath a roll-up is booked to the parent. */
function resolveItem(
  codes: string[],
  idx: StampIndex,
): { item: CbsOption; rolledUp: boolean } | undefined {
  for (const c of codes) {
    const granted = idx.granted.get(c);
    const item = granted ?? idx.catalog.get(c);
    const parentCode =
      item && rolledUpParentCode(item.displayCode, idx.rolledUp);
    const parent = parentCode && idx.byDisplayCode.get(parentCode);
    if (parent) return { item: parent, rolledUp: true };
    if (granted) return { item: granted, rolledUp: false };
  }
  for (const c of codes) {
    const item = idx.catalog.get(c);
    if (item) return { item, rolledUp: false };
  }
  return undefined;
}

const workType = (code: PipingCodeParts | undefined) =>
  code?.feCode && (code.feCode === "FB" ? "Fabricate" : "Erect");

/**
 * The CBS item a piping row should carry in `series`, as a patch. `row` is
 * the row as edited — but still holding its old code, which fills in what its
 * other columns leave blank (see `pipingRowCodes`).
 *
 * A code the project is granted or has rolled up wins, at any rung; failing
 * that, any code the CBS holds, which Setup then flags as booked but not
 * granted. Only a row whose own columns name a code no-one holds is cleared:
 * keeping the item would contradict the inputs beside it. One worked out from
 * the old code alone is left as it was.
 */
export function pipingCbsPatch(
  row: FefRow,
  series: string,
  ctx: StampCtx,
  /** False when the edit itself cleared Fabricate/Erect. */
  feFromCode = true,
): Partial<FefRow> {
  const parsed = parsePipingCode(row.id);
  const code = parsed && !feFromCode ? { ...parsed, feCode: undefined } : parsed;
  const codes = pipingRowCodes(row, series, code);
  if (codes.length === 0) return {};
  const found = resolveItem(codes, indexFor(ctx));
  if (!found) {
    return row.weldGroupDescription && row.boreSize
      ? { id: "", name: "", unit: "" }
      : {};
  }

  const { item } = found;
  const patch: Partial<FefRow> = {
    id: item.displayCode,
    name: item.name,
    unit: item.uom,
  };
  // An imported row's description is often just the old item's name; a
  // description anyone wrote is left alone.
  if (row.description !== "" && row.description === row.name) {
    patch.description = item.name;
  }
  if (found.rolledUp) {
    // The parent's code doesn't say what the detailed one did. Keep it in the
    // row's own columns, or a later Shop/Field change has nothing to go on.
    if (row.metallurgyCode === "") patch.metallurgyCode = series;
    if (code) {
      if (row.boreSize === "") patch.boreSize = code.bore;
      const size = pipingCodeSize(code);
      if (row.size === "" && computeBoreSize(size) === code.bore) {
        patch.size = size;
      }
      const work = workType(code);
      if (row.fabricateErect === "" && work) patch.fabricateErect = work;
    }
  }
  return patch;
}

/** The fabrication series a row is in: its metallurgy code, else its code's. */
export const pipingSeriesOf = (row: FefRow) =>
  row.metallurgyCode || parsePipingCode(row.id)?.l1 || "";

/** Metallurgy code for a (weld group, shop/field) pair — "" when either half
 *  is missing or the classification isn't in the material map. */
function metallurgyFor(
  weldGroupDescription: string,
  shopField: string,
  ctx: WriteCtx,
): string {
  const entry = weldGroupDescription
    ? ctx.weldGroupMaterialMap?.[weldGroupDescription]
    : undefined;
  if (!entry || !shopField) return "";
  return shopField === "Shop" ? entry.shopCode : entry.installCode;
}

/** The patch for setting Shop / Field. */
export function shopFieldPatch(
  value: string,
  row: FefRow,
  ctx: WriteCtx,
): Partial<FefRow> {
  const code = parsePipingCode(row.id);
  const metallurgyCode =
    metallurgyFor(row.weldGroupDescription, value, ctx) ||
    // No weld group to look up: the same material's series on the side
    // picked, read off the row's own code. A rolled-up parent's code has no
    // parts, but still names its L1.
    pipingSeriesFor(
      code?.l1 ?? (row.metallurgyCode || row.id.slice(0, 3)),
      value,
    );
  const patch: Partial<FefRow> = { shopField: value, metallurgyCode };
  if (!metallurgyCode) return patch;
  // Shop codes don't say Fabricate or Erect. Note what the field code said,
  // so switching back finds it again.
  const work = workType(code);
  if (work && row.fabricateErect === "") patch.fabricateErect = work;
  return {
    ...patch,
    ...pipingCbsPatch({ ...row, ...patch }, metallurgyCode, ctx),
  };
}

/**
 * The patch for setting Fabricate / Erect, which selects between the catalog's
 * -FB-/-ER- variants. Clearing it drops the row back to the rollup.
 */
export function fabricateErectPatch(
  value: string,
  row: FefRow,
  ctx: WriteCtx,
): Partial<FefRow> {
  return {
    fabricateErect: value,
    ...pipingCbsPatch(
      { ...row, fabricateErect: value },
      pipingSeriesOf(row),
      ctx,
      value !== "",
    ),
  };
}

/** The patch for setting the Weld Group. */
export function weldGroupPatch(
  value: string,
  row: FefRow,
  ctx: WriteCtx,
): Partial<FefRow> {
  const metallurgyCode = metallurgyFor(value, row.shopField, ctx);
  return {
    weldGroupDescription: value,
    metallurgyCode,
    ...pipingCbsPatch({ ...row, metallurgyCode }, metallurgyCode, ctx),
  };
}
