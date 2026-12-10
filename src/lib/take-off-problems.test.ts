import { describe, expect, it } from "vitest";
import { makeFefRow } from "./fef-helpers";
import { takeOffRowProblems, type ProblemLookups } from "./take-off-problems";

const PIPING: ProblemLookups = {
  pipingFactorLookup: new Map([
    ["WLD", { unit: "EA", values: new Map([[4, 0.5], [6, 0.75], [8, 0]]) }],
  ]),
  roleRates: [{ roleName: "Welder", schedule: "ST", rate: 90 }],
  crewMixOptions: [
    { id: 7, name: "Crew A", schedule: "OT", members: [{ roleName: "Welder", count: 1 }] },
  ],
};
const GENERIC: ProblemLookups = { roleRates: PIPING.roleRates };
const STEEL: ProblemLookups = { ...GENERIC, steelMemberOptions: [] };
const rated = { role: "Welder", schedule: "ST", laborRate: "90" };
const only = (
  partial: Parameters<typeof makeFefRow>[0],
  lookups: ProblemLookups,
) => {
  const found = takeOffRowProblems(makeFefRow(partial), lookups);
  expect(found).toHaveLength(1);
  return found[0];
};

describe("takeOffRowProblems", () => {
  it("finds nothing on a blank row or a priced one", () => {
    expect(takeOffRowProblems(makeFefRow(), PIPING)).toEqual([]);
    expect(
      takeOffRowProblems(makeFefRow({ ...rated, laborHours: "5" }), PIPING),
    ).toEqual([]);
  });

  it("reports hours and rate separately", () => {
    expect(
      takeOffRowProblems(makeFefRow({ description: "x" }), GENERIC).map(
        (p) => p.columns,
      ),
    ).toEqual([["quantity"], ["role", "schedule", "crewMixId"]]);
  });

  it("names the piping inputs that are blank", () => {
    const p = only({ ...rated, quantity: "3" }, PIPING);
    expect(p.columns).toEqual(["taskCode", "size"]);
    expect(p.message).toContain("task code and size");
  });

  it("names a task code the factor table doesn't have", () => {
    const p = only({ ...rated, taskCode: "NOPE", size: "4", quantity: "1" }, PIPING);
    expect(p.columns).toEqual(["taskCode"]);
    expect(p.message).toContain("NOPE");
  });

  it("names a size with no factor, and the sizes that have one", () => {
    const p = only({ ...rated, taskCode: "WLD", size: "12", quantity: "1" }, PIPING);
    expect(p.columns).toEqual(["size"]);
    expect(p.message).toContain("size 12. It has 4, 6, 8.");
  });

  it("names a zero factor, a bad quantity and hours that round away", () => {
    const at = (size: string, quantity: string) =>
      only({ ...rated, taskCode: "WLD", size, quantity }, PIPING).message;
    expect(at("8", "1")).toContain("is 0");
    expect(at("4", "0")).toContain("above zero");
    expect(at("4", "abc")).toContain("above zero");
    expect(at("4", "0.01")).toContain("round to 0.0");
    expect(at("4", "10")).toContain("Re-enter the quantity");
  });

  it("says nothing specific before the factor table loads", () => {
    const p = only({ ...rated, taskCode: "WLD", size: "4", quantity: "1" }, {
      pipingFactorLookup: new Map(),
    });
    expect(p).toEqual({ message: "No labor hours.", columns: [] });
  });

  it("points steel at the shapes and length behind its quantity", () => {
    expect(only({ ...rated, shapeCount: "2" }, STEEL).columns).toEqual(["length"]);
    expect(only({ ...rated, quantity: "40" }, STEEL).columns).toEqual(["shapeCount"]);
  });

  it("explains a missing rate", () => {
    const at = (p: Parameters<typeof makeFefRow>[0]) =>
      only({ laborHours: "5", ...p }, PIPING);
    expect(at({ role: "Welder" }).columns).toEqual(["schedule"]);
    expect(at({ role: "Welder", schedule: "OT" }).message).toContain(
      "Welder has no rate on schedule OT",
    );
    expect(at({ role: "Welder", schedule: "ST" }).message).toContain("again");
    expect(at({ crewMixId: "7" }).message).toContain("Crew A has a rate");
    expect(at({ crewMixId: "9" }).message).toContain("no longer exists");
  });
});
