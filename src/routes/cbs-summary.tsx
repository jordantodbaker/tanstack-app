import { createFileRoute } from "@tanstack/react-router";
import { useSelectedVersion } from "~/lib/selected-version";
import { CbsRollupView } from "~/components/Cbs/CbsRollupView";

/**
 * CBS Summary — the selected estimate version's quantities, hours and dollars
 * rolled up the CBS tree. Version-scoped like the Summary page beside it, so
 * the header's version picker drives it.
 */
export const Route = createFileRoute("/cbs-summary")({
  component: CbsSummaryPage,
});

function CbsSummaryPage() {
  const { versionId } = useSelectedVersion();

  return (
    <div className="mx-auto max-w-[96rem] px-4 py-6 md:px-8">
      <header className="mb-4">
        <h1 className="text-2xl font-bold text-slate-800">CBS Summary</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-500">
          This estimate version summarized along the cost breakdown structure.
          Each row totals its own line items and everything beneath it, so a
          division reads as the division&rsquo;s total and opening it shows
          where the hours and dollars sit. Only codes the estimate books to are
          listed, with the summaries above them.
        </p>
      </header>

      {versionId === null ? (
        <p className="text-sm text-slate-500">
          Choose a project and estimate version to see its CBS summary.
        </p>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white pt-4 shadow-sm">
          <CbsRollupView key={versionId} versionId={versionId} />
        </div>
      )}
    </div>
  );
}
