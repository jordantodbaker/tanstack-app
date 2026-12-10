/**
 * Per-area roll-up. `directByDigit` sums direct cost (TAKE_OFF labor +
 * MATERIALS) under each discipline digit-bucket; `indirect` sums SUPPORT_LABOR
 * across all disciplines. Unassigned rows (FefRow.area === "") land under
 * `areaId: ""`.
 */
export type AreaTotals = {
  areaId: string;
  directByDigit: Record<string, number>;
  indirect: number;
};

import { FEF_ROW_STRING_FIELDS, isTakeOffRowInvalid } from "./fef-helpers";

/** One cost kind, bucketed the same three ways as labor and materials. */
export type CostBuckets = {
  byDigit: Record<string, number>;
  byL1: Record<string, number>;
  byL1L2: Record<string, number>;
};

export type ProjectFefRowTotals = {
  laborByDigit: Record<string, number>;
  laborHoursByDigit: Record<string, number>;
  quantityByDigit: Record<string, number>;
  craftSupportLabor: number;
  craftSupportLaborHours: number;
  materialsByDigit: Record<string, number>;
  /**
   * Same four direct-cost metrics as the `*ByDigit` maps, but keyed by the full
   * 3-char L1 (parent CBS) code, e.g. "032". Lets a single digit-bucket (all of
   * digit "0", say) be broken down by its parent CBS items — the Summary page's
   * Engineering & Design section reads `…ByL1["032".."038"]`.
   */
  laborByL1: Record<string, number>;
  laborHoursByL1: Record<string, number>;
  quantityByL1: Record<string, number>;
  materialsByL1: Record<string, number>;
  /**
   * Finer than `…ByL1`: keyed by the de-dashed L1+L2 prefix (5 chars, e.g.
   * "03205" = L1 032 / L2 05). Lets the Summary break an L1 division into its
   * L2 sub-accounts — used by the Administration & Home Office section to split
   * L1 032 (Special Project Costs) into Bonds / Insurance / Taxes / etc.
   */
  laborByL1L2: Record<string, number>;
  laborHoursByL1L2: Record<string, number>;
  quantityByL1L2: Record<string, number>;
  materialsByL1L2: Record<string, number>;
  /**
   * Imported equipment and subcontract costs (the EQUIPMENT / SUBCONTRACT row
   * sections). Optional: snapshots cached before those existed lack it.
   */
  direct?: { equipment: CostBuckets; subcontract: CostBuckets };
  byArea: AreaTotals[];
  /**
   * Count of Take Off rows per discipline that have user-entered data but
   * can't compute a Total Cost (missing or zero labor hours/rate). Keyed by
   * the discipline id (e.g. "civil", "piping"). Disciplines with zero
   * invalid rows are omitted.
   */
  invalidByDiscipline: Record<string, number>;
};

// Discipline ID → first-digit bucket used by Summary/Validation. Keep in sync
// with SUMMARY_DIGIT_TO_DISCIPLINE_ID in src/config/disciplines.ts.
export const DISCIPLINE_TO_DIGIT: Record<string, string> = {
  "project-development": "0",
  administration: "0",
  engineering: "0",
  procurement: "0",
  indirects: "0",
  demolition: "0",
  civil: "1",
  concrete: "2",
  // Grout (29X) shares the leading digit with Concrete; this is only the
  // cbsCode-less fallback — grout rows resolve their digit via their 29X
  // cbsCode, and EVM buckets grout separately by L1 (see L1_TO_DISCIPLINE).
  grout: "2",
  steel: "3",
  buildings: "4",
  equipment: "5",
  piping: "6",
  electric: "7",
  instruments: "8",
  coatings: "9",
  commissioning: "9",
  operations: "9",
  contingency: "9",
};

/** The FEF fields the arithmetic here needs on every row. */
type TotalsNumericField =
  "quantity" | "laborHours" | "laborRate" | "materialCost";

/**
 * A FefRow as this aggregator sees it: the bucketing keys, the numeric fields
 * it sums, and *every* remaining free-text field as optional.
 *
 * The free-text fields are derived from `FEF_ROW_STRING_FIELDS` rather than
 * listed by hand: any one of them being non-empty is what marks a row "the user
 * started this" in the Take Off invalid check, so a field missing from this
 * shape (or from the caller's `select`) silently under-counts invalid rows.
 * That drifted once already — the hand-written list stopped at the fields that
 * existed when it was written.
 */
export type ProjectTotalsRow = {
  discipline: string;
  section: string;
  cbsCode: string | null;
} & Record<TotalsNumericField, string> &
  Partial<
    Record<
      Exclude<(typeof FEF_ROW_STRING_FIELDS)[number], TotalsNumericField>,
      string
    >
  >;

export function accumulateProjectTotals(
  rows: ProjectTotalsRow[],
): ProjectFefRowTotals {
  const laborByDigit: Record<string, number> = {};
  const laborHoursByDigit: Record<string, number> = {};
  const quantityByDigit: Record<string, number> = {};
  let craftSupportLabor = 0;
  let craftSupportLaborHours = 0;
  const materialsByDigit: Record<string, number> = {};
  const laborByL1: Record<string, number> = {};
  const laborHoursByL1: Record<string, number> = {};
  const quantityByL1: Record<string, number> = {};
  const materialsByL1: Record<string, number> = {};
  const laborByL1L2: Record<string, number> = {};
  const laborHoursByL1L2: Record<string, number> = {};
  const quantityByL1L2: Record<string, number> = {};
  const materialsByL1L2: Record<string, number> = {};
  const direct = {
    equipment: { byDigit: {}, byL1: {}, byL1L2: {} } as CostBuckets,
    subcontract: { byDigit: {}, byL1: {}, byL1L2: {} } as CostBuckets,
  };
  const invalidByDiscipline: Record<string, number> = {};
  // Area roll-up — mutable Maps during accumulation, serialized to a stable
  // array at the end.
  const areaMap = new Map<
    string,
    { direct: Map<string, number>; indirect: number }
  >();
  const bumpAreaDirect = (areaId: string, digit: string, amount: number) => {
    let bucket = areaMap.get(areaId);
    if (!bucket) {
      bucket = { direct: new Map(), indirect: 0 };
      areaMap.set(areaId, bucket);
    }
    bucket.direct.set(digit, (bucket.direct.get(digit) ?? 0) + amount);
  };
  const bumpAreaIndirect = (areaId: string, amount: number) => {
    let bucket = areaMap.get(areaId);
    if (!bucket) {
      bucket = { direct: new Map(), indirect: 0 };
      areaMap.set(areaId, bucket);
    }
    bucket.indirect += amount;
  };

  for (const r of rows) {
    const qty = parseFloat(r.quantity);
    const hours = parseFloat(r.laborHours);
    const rate = parseFloat(r.laborRate);
    const matCost = parseFloat(r.materialCost);
    const labor =
      Number.isFinite(hours) && Number.isFinite(rate) ? hours * rate : 0;
    // Resolve the discipline-bucket digit. Prefer the CBS code's leading
    // digit; fall back to the row's discipline field. For TAKE_OFF /
    // SUPPORT_LABOR rows `discipline` is a discipline id (e.g. "piping")
    // which we map; for MATERIALS rows it's the L1 code (e.g. "601") whose
    // first character IS the digit.
    const disciplineFallback =
      DISCIPLINE_TO_DIGIT[r.discipline] ||
      (r.discipline && /^\d/.test(r.discipline) ? r.discipline[0] : "");
    const digit = (r.cbsCode && r.cbsCode[0]) || disciplineFallback || "";
    // Parent CBS (L1) bucket: the first 3 chars of the cbsCode, e.g.
    // "022-05-1000-00-L" → "022". MATERIALS rows store the L1 code directly in
    // `discipline`, so fall back to that when it's a 3-digit code.
    const l1 =
      (r.cbsCode && r.cbsCode.length >= 3 ? r.cbsCode.slice(0, 3) : "") ||
      (/^\d{3}/.test(r.discipline) ? r.discipline.slice(0, 3) : "");
    // L1+L2 bucket: the de-dashed 5-char prefix, e.g. "032-05-0000-00-O" →
    // "03205". Used by the Summary to split an L1 division into its L2
    // sub-accounts; requires a cbsCode (no discipline fallback at L2 level).
    const deDashedCode = r.cbsCode ? r.cbsCode.replace(/-/g, "") : "";
    const l1l2 = deDashedCode.length >= 5 ? deDashedCode.slice(0, 5) : "";
    const areaId = r.area ?? "";

    if (r.section === "TAKE_OFF") {
      if (digit && labor > 0) {
        laborByDigit[digit] = (laborByDigit[digit] ?? 0) + labor;
        bumpAreaDirect(areaId, digit, labor);
      }
      if (l1 && labor > 0) {
        laborByL1[l1] = (laborByL1[l1] ?? 0) + labor;
      }
      if (l1l2 && labor > 0) {
        laborByL1L2[l1l2] = (laborByL1L2[l1l2] ?? 0) + labor;
      }
      if (digit && Number.isFinite(hours) && hours > 0) {
        laborHoursByDigit[digit] = (laborHoursByDigit[digit] ?? 0) + hours;
      }
      if (l1 && Number.isFinite(hours) && hours > 0) {
        laborHoursByL1[l1] = (laborHoursByL1[l1] ?? 0) + hours;
      }
      if (l1l2 && Number.isFinite(hours) && hours > 0) {
        laborHoursByL1L2[l1l2] = (laborHoursByL1L2[l1l2] ?? 0) + hours;
      }
      if (digit && Number.isFinite(qty) && qty > 0) {
        quantityByDigit[digit] = (quantityByDigit[digit] ?? 0) + qty;
      }
      if (l1 && Number.isFinite(qty) && qty > 0) {
        quantityByL1[l1] = (quantityByL1[l1] ?? 0) + qty;
      }
      if (l1l2 && Number.isFinite(qty) && qty > 0) {
        quantityByL1L2[l1l2] = (quantityByL1L2[l1l2] ?? 0) + qty;
      }
      // Invalid = the user started the row but the Total Cost isn't computable.
      // Hand the whole row through — the predicate iterates every free-text
      // field, so picking any one (schedule, role, task code, etc.) is
      // enough to count as "started".
      if (
        r.discipline &&
        isTakeOffRowInvalid({ ...r, cbsCode: r.cbsCode ?? "" })
      ) {
        invalidByDiscipline[r.discipline] =
          (invalidByDiscipline[r.discipline] ?? 0) + 1;
      }
    } else if (r.section === "SUPPORT_LABOR") {
      craftSupportLabor += labor;
      if (Number.isFinite(hours) && hours > 0) {
        craftSupportLaborHours += hours;
      }
      if (labor > 0) bumpAreaIndirect(areaId, labor);
    } else if (r.section === "MATERIALS") {
      if (Number.isFinite(qty) && Number.isFinite(matCost) && digit) {
        const matValue = qty * matCost;
        materialsByDigit[digit] = (materialsByDigit[digit] ?? 0) + matValue;
        if (l1) materialsByL1[l1] = (materialsByL1[l1] ?? 0) + matValue;
        if (l1l2) {
          materialsByL1L2[l1l2] = (materialsByL1L2[l1l2] ?? 0) + matValue;
        }
        if (matValue > 0) bumpAreaDirect(areaId, digit, matValue);
      }
    } else if (r.section === "EQUIPMENT" || r.section === "SUBCONTRACT") {
      if (Number.isFinite(qty) && Number.isFinite(matCost) && digit) {
        const cost = qty * matCost;
        const into =
          r.section === "EQUIPMENT" ? direct.equipment : direct.subcontract;
        into.byDigit[digit] = (into.byDigit[digit] ?? 0) + cost;
        if (l1) into.byL1[l1] = (into.byL1[l1] ?? 0) + cost;
        if (l1l2) into.byL1L2[l1l2] = (into.byL1L2[l1l2] ?? 0) + cost;
        if (cost > 0) bumpAreaDirect(areaId, digit, cost);
      }
    }
  }

  const byArea: AreaTotals[] = Array.from(areaMap.entries()).map(
    ([areaId, b]) => ({
      areaId,
      directByDigit: Object.fromEntries(b.direct),
      indirect: b.indirect,
    }),
  );

  return {
    laborByDigit,
    laborHoursByDigit,
    quantityByDigit,
    craftSupportLabor,
    craftSupportLaborHours,
    materialsByDigit,
    laborByL1,
    laborHoursByL1,
    quantityByL1,
    materialsByL1,
    laborByL1L2,
    laborHoursByL1L2,
    quantityByL1L2,
    materialsByL1L2,
    direct,
    byArea,
    invalidByDiscipline,
  };
}
