import type { FefRow } from "./types";
import type { FefTableMeta } from "./fef-table-types";
import { crewMixAverageRate } from "./crew-mix-rate";
import { computeLaborHours } from "./fef-derive";
import { isTakeOffRowInvalid } from "./fef-helpers";
import { deriveLaborHours, laborFactorFor } from "./piping-derive";

/**
 * Why a Take Off row is red, in words the estimator can act on.
 *
 * `isTakeOffRowInvalid` stays the one rule for WHETHER a row is in error; this
 * only explains it, so the tint, the error count and the explanation cannot
 * disagree. That rule needs two numbers, labor hours and a labor rate, and
 * neither is typed in: each is worked out from other columns. So the useful
 * answer is which of those columns is missing or doesn't match anything.
 */
export type RowProblem = {
  message: string;
  /** Columns to fix, for the grid to outline. Any may be hidden. */
  columns: string[];
};

/** The lookups the explanation reads; every grid's meta already has them. */
export type ProblemLookups = Pick<
  FefTableMeta,
  "pipingFactorLookup" | "roleRates" | "crewMixOptions" | "steelMemberOptions"
>;

/** How many of a task code's sizes to list before giving up. */
const MAX_SIZES = 12;

const isPositive = (v: string) => parseFloat(v) > 0;

/** ["a", "b", "c"] → "a, b and c" */
function listed(items: string[]): string {
  return items.length < 2
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function missing(
  row: FefRow,
  wanted: [keyof FefRow & string, string][],
): { columns: string[]; labels: string[] } {
  const blank = wanted.filter(([column]) => row[column] === "");
  return {
    columns: blank.map(([column]) => column),
    labels: blank.map(([, label]) => label),
  };
}

/** Every input is fine, yet the stored hours aren't: either they round away,
 *  or they were never worked out (an import, say). */
function unexplainedHours(computed: string, column: string): RowProblem {
  return isPositive(computed)
    ? {
        message: `No labor hours. Re-enter the ${column === "shapeCount" ? "# of shapes" : "quantity"} to calculate them.`,
        columns: [column],
      }
    : {
        message:
          "No labor hours: the quantity is so small that they round to 0.0.",
        columns: [column],
      };
}

function badQuantity(row: FefRow): RowProblem | undefined {
  if (isPositive(row.quantity)) return undefined;
  return {
    message:
      row.quantity === ""
        ? "No labor hours: enter a quantity."
        : "No labor hours: the quantity must be a number above zero.",
    columns: ["quantity"],
  };
}

function pipingHours(
  row: FefRow,
  lookup: NonNullable<ProblemLookups["pipingFactorLookup"]>,
): RowProblem {
  const blank = missing(row, [
    ["taskCode", "task code"],
    ["size", "size"],
    ["quantity", "quantity"],
  ]);
  if (blank.columns.length > 0) {
    return {
      message: `No labor hours: the row needs a ${listed(blank.labels)}.`,
      columns: blank.columns,
    };
  }
  const task = lookup.get(row.taskCode);
  if (!task) {
    return {
      message: `No labor hours: task code ${row.taskCode} isn't in the labor factor table.`,
      columns: ["taskCode"],
    };
  }
  const factor = laborFactorFor(row, lookup);
  if (factor === undefined) {
    const sizes = [...task.values.keys()].sort((a, b) => a - b);
    const hint =
      sizes.length > MAX_SIZES
        ? ` It has sizes from ${sizes[0]} to ${sizes[sizes.length - 1]}.`
        : sizes.length > 0
          ? ` It has ${sizes.join(", ")}.`
          : "";
    return {
      message: `No labor hours: task code ${row.taskCode} has no factor for size ${row.size}.${hint}`,
      columns: ["size"],
    };
  }
  if (factor <= 0) {
    return {
      message: `No labor hours: the factor for task code ${row.taskCode} at size ${row.size} is ${factor}.`,
      columns: ["taskCode", "size"],
    };
  }
  return (
    badQuantity(row) ??
    unexplainedHours(deriveLaborHours(row, lookup), "quantity")
  );
}

function hoursProblem(row: FefRow, lookups: ProblemLookups): RowProblem {
  if (lookups.pipingFactorLookup) {
    // Not loaded yet: say nothing about codes we can't look up.
    if (lookups.pipingFactorLookup.size === 0) {
      return { message: "No labor hours.", columns: [] };
    }
    return pipingHours(row, lookups.pipingFactorLookup);
  }
  const computed = computeLaborHours(row.quantity, row.laborFactor);
  if (lookups.steelMemberOptions) {
    // Quantity is read-only on steel: # of shapes × L.
    if (isPositive(row.quantity)) {
      return unexplainedHours(computed, "shapeCount");
    }
    const bad = (
      [
        ["shapeCount", "# of shapes"],
        ["length", "length (L)"],
      ] as const
    ).filter(([column]) => !isPositive(row[column]));
    return {
      message: `No labor hours: enter the ${listed(bad.map(([, label]) => label)) || "# of shapes again"}.`,
      columns: bad.length > 0 ? bad.map(([column]) => column) : ["shapeCount"],
    };
  }
  const quantity = badQuantity(row);
  if (quantity) return quantity;
  if (row.laborFactor !== "" && !isPositive(row.laborFactor)) {
    return {
      message: `No labor hours: the labor factor is "${row.laborFactor}".`,
      columns: ["laborFactor"],
    };
  }
  return unexplainedHours(computed, "quantity");
}

function rateProblem(row: FefRow, lookups: ProblemLookups): RowProblem {
  const rates = lookups.roleRates ?? [];
  if (row.crewMixId !== "") {
    const mix = lookups.crewMixOptions?.find(
      (m) => String(m.id) === row.crewMixId,
    );
    if (!mix) {
      return {
        message: "No labor rate: the row's crew mix no longer exists.",
        columns: ["crewMixId"],
      };
    }
    return {
      message:
        crewMixAverageRate(mix.members, mix.schedule, rates) > 0
          ? `No labor rate. Pick crew mix ${mix.name} again to fill it in.`
          : `No labor rate: none of the roles in crew mix ${mix.name} has a rate.`,
      columns: ["crewMixId"],
    };
  }
  if (row.role === "" && row.schedule === "") {
    return {
      message: "No labor rate: pick a role and schedule, or a crew mix.",
      columns: ["role", "schedule", "crewMixId"],
    };
  }
  const blank = missing(row, [
    ["role", "role"],
    ["schedule", "schedule"],
  ]);
  if (blank.columns.length > 0) {
    return {
      message: `No labor rate: pick a ${listed(blank.labels)}.`,
      columns: blank.columns,
    };
  }
  const known = rates.some(
    (r) => r.roleName === row.role && r.schedule === row.schedule,
  );
  return {
    message: known
      ? `No labor rate. Pick the role again to fill it in.`
      : `No labor rate: ${row.role} has no rate on schedule ${row.schedule}.`,
    columns: known ? ["role"] : ["role", "schedule"],
  };
}

const NONE: RowProblem[] = [];

/** What's wrong with a Take Off row; empty when nothing is. */
export function takeOffRowProblems(
  row: FefRow,
  lookups: ProblemLookups = {},
): RowProblem[] {
  if (!isTakeOffRowInvalid(row)) return NONE;
  const problems: RowProblem[] = [];
  if (!isPositive(row.laborHours)) problems.push(hoursProblem(row, lookups));
  if (isNaN(parseFloat(row.laborRate))) {
    problems.push(rateProblem(row, lookups));
  }
  return problems;
}
