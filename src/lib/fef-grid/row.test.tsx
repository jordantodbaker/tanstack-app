// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { makeFefRow } from "~/lib/fef-helpers";
import { takeOffRowProblems } from "~/lib/take-off-problems";
import type { FefRow } from "~/lib/types";
import { FefTableRow } from "./row";

afterEach(cleanup);

const COLUMNS = ["quantity", "role"].map((id) => ({
  id,
  accessorKey: id,
  cell: () => id,
}));

function Sheet({ data }: { data: FefRow[] }) {
  const table = useReactTable({
    data,
    columns: COLUMNS,
    getCoreRowModel: getCoreRowModel(),
  });
  return (
    <table>
      <tbody>
        {table.getRowModel().rows.map((row, i) => (
          <FefTableRow
            key={row.id}
            row={row}
            rowIndex={i}
            selected={false}
            metaRev={table}
            getRowProblems={takeOffRowProblems}
            selMin={-1}
            selMax={-1}
            selBottom={false}
          />
        ))}
      </tbody>
    </table>
  );
}

const cell = (text: string) => screen.getByText(text).closest("td")!;

describe("FefTableRow problems", () => {
  it("outlines only the cells to fix and explains them in the gutter", () => {
    render(
      <Sheet data={[makeFefRow({ role: "Welder", laborRate: "90" })]} />,
    );
    expect(cell("quantity").className).toContain("outline-red-500");
    expect(cell("role").className).not.toContain("outline-red-500");
    expect(cell("1").title).toBe("No labor hours: enter a quantity.");
  });

  it("leaves a good row alone", () => {
    render(
      <Sheet data={[makeFefRow({ laborHours: "4", laborRate: "90" })]} />,
    );
    expect(cell("quantity").className).not.toContain("outline-red-500");
    expect(cell("1").title).toBe("");
  });
});
