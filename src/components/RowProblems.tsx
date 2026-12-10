import type { CellTooltipRenderer } from "~/lib/fef-grid/cell-tooltip";
import { takeOffRowProblems } from "~/lib/take-off-problems";

/** The Take Off's hover tooltip: what is wrong with a red row, and nothing at
 *  all on the others. */
export const takeOffRowTooltip: CellTooltipRenderer = ({ row, meta }) => {
  const problems = takeOffRowProblems(row, meta);
  if (problems.length === 0) return null;
  return (
    <div className="space-y-1">
      <div className="font-semibold text-red-700">
        Total Cost can&apos;t be calculated
      </div>
      <ul className="list-disc space-y-0.5 pl-4">
        {problems.map((p) => (
          <li key={p.message}>{p.message}</li>
        ))}
      </ul>
    </div>
  );
};
