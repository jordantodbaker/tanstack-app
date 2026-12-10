import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { flattenCbsTree, pruneCbsTree, type CbsTreeNode } from "~/lib/cbs-tree";
import {
  buildCbsRollupTree,
  cbsAmountsTotal,
  mergeCbsRollupItems,
  pruneUnchangedCbsNodes,
  rollupCbsTree,
  cbsAmountsOutsideTree,
  sumCbsRoots,
} from "~/lib/cbs-rollup";
import { formatNumber, formatWholeCurrency } from "~/lib/formatting";
import { useSelectedProject } from "~/lib/selected-project";
import { defaultCompareVersion, versionShortLabel } from "~/lib/versions";
import { cbsRollupQueryOptions, type CbsRollupData } from "~/utils/cbsRollup";
import { versionsQueryOptions } from "~/utils/versions";
import {
  CbsLevelLegend,
  CbsTreePanel,
  flattenVisibleCbsNodes,
} from "~/components/Cbs/CbsTreePanel";
import {
  COLS,
  COMPARE_COLS,
  CompareFigures,
  Figures,
  TrailingHeader,
} from "~/components/Cbs/CbsRollupFigures";
import { CbsRollupTotalsBar } from "~/components/Cbs/CbsRollupTotalsBar";
import { CbsTreeToolbar } from "~/components/Cbs/CbsTreeToolbar";
import { useCbsTreeExpansion } from "~/components/Cbs/useCbsTreeExpansion";
import { useCbsRowFilter } from "~/components/Cbs/useCbsRowFilter";
import { LoadMask } from "~/components/LoadMask";
import { VersionPicker } from "~/components/VersionPicker";
import { Button } from "~/components/ui/button";

/**
 * CBS Summary — the selected estimate version summarized along the CBS.
 *
 * The same color-by-level tree as the Project Cost Code List, holding only the
 * codes the estimate books to (and the summaries above them). Each row shows
 * its own figures plus everything beneath it, so a division row reads as the
 * division's total and opening it shows where the money sits.
 *
 * With a second version picked to compare against, the tree holds what either
 * version books to and each row adds how its hours and dollars moved, so the
 * page reads as the changelog between two revisions.
 *
 * The row cells live in `CbsRollupFigures`, the pills above the tree in
 * `CbsRollupTotalsBar`; this file wires the data, filter and tree together.
 */

type Baseline = { data: CbsRollupData; label: string };

function RollupBody({
  data,
  baseline,
  compareControl,
}: {
  data: CbsRollupData;
  baseline: Baseline | null;
  compareControl: React.ReactNode;
}) {
  const [changedOnly, setChangedOnly] = React.useState(false);
  const baseData = baseline?.data ?? null;

  const allNodes = React.useMemo(
    () =>
      baseData
        ? buildCbsRollupTree(
            mergeCbsRollupItems(data.items, baseData.items),
            data.byCode,
            baseData.byCode,
          )
        : buildCbsRollupTree(data.items, data.byCode),
    [data, baseData],
  );
  const nodes = React.useMemo(
    () =>
      baseData && changedOnly
        ? pruneUnchangedCbsNodes(allNodes, data.byCode, baseData.byCode)
        : allNodes,
    [allNodes, baseData, changedOnly, data.byCode],
  );

  // Only the rows in the tree feed the filter pickers.
  const treeItems = React.useMemo(
    () => flattenCbsTree(nodes).map((n) => n.item),
    [nodes],
  );

  const { filter, filtering, searchPending, controls } = useCbsRowFilter({
    items: treeItems,
    deferQuery: true,
  });
  const { nodes: visibleNodes, matches } = React.useMemo(
    () => pruneCbsTree(nodes, filter),
    [filter, nodes],
  );
  const {
    expanded,
    forceOpen,
    shownNodes,
    toggle,
    expandAll,
    collapseAll,
    expandToLevel,
    levelShown,
  } = useCbsTreeExpansion(nodes, { nodes: visibleNodes, filtering, filter });

  // Totals follow what is shown: under a cost-type filter a division reads
  // as that cost type's total, not the division's.
  const rollup = React.useMemo(
    () => rollupCbsTree(shownNodes, data.byCode),
    [shownNodes, data.byCode],
  );
  const baseRollup = React.useMemo(
    () => (baseData ? rollupCbsTree(shownNodes, baseData.byCode) : null),
    [shownNodes, baseData],
  );
  const shownTotal = React.useMemo(
    () => sumCbsRoots(shownNodes, rollup),
    [shownNodes, rollup],
  );
  const baseShownTotal = React.useMemo(
    () => (baseRollup ? sumCbsRoots(shownNodes, baseRollup) : null),
    [shownNodes, baseRollup],
  );
  // Rows no branch holds (no code, or one the tree can't place), against the
  // whole tree rather than what a filter leaves.
  const outside = React.useMemo(
    () => cbsAmountsOutsideTree(allNodes, data.byCode, data.uncoded),
    [allNodes, data],
  );
  const baseOutside = React.useMemo(
    () =>
      baseData
        ? cbsAmountsOutsideTree(allNodes, baseData.byCode, baseData.uncoded)
        : null,
    [allNodes, baseData],
  );
  // "Changed only" hides what didn't move, so the tree's total is only the
  // changed part; the estimate total would then mislead.
  const partial = filtering || changedOnly;

  const flat = React.useMemo(
    () => flattenVisibleCbsNodes(shownNodes, expanded, forceOpen),
    [shownNodes, expanded, forceOpen],
  );
  const baseLabel = baseline?.label ?? "";
  const renderTrailing = React.useCallback(
    (node: CbsTreeNode) =>
      baseRollup ? (
        <CompareFigures
          now={rollup.get(node.pathKey)}
          was={baseRollup.get(node.pathKey)}
          baseLabel={baseLabel}
        />
      ) : (
        <Figures rollup={rollup.get(node.pathKey)} />
      ),
    [rollup, baseRollup, baseLabel],
  );

  return (
    <div className="px-4 pb-4 md:px-5">
      <div className="mb-3 flex flex-wrap items-center gap-3">
        {compareControl}
        {baseData && (
          <label className="flex items-center gap-1.5 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={changedOnly}
              onChange={(e) => setChangedOnly(e.target.checked)}
            />
            Changed only
          </label>
        )}
      </div>
      <CbsRollupTotalsBar
        shown={shownTotal}
        extra={outside}
        partial={partial}
        baseline={
          baseShownTotal && baseOutside
            ? {
                shown: baseShownTotal,
                extra: baseOutside,
                label: baseLabel,
              }
            : null
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="text-xs text-slate-500">
          Level colors (click to expand to a level):
        </span>
        <CbsLevelLegend
          onExpandToLevel={expandToLevel}
          levelShown={levelShown}
        />
      </div>
      <CbsTreeToolbar
        {...controls}
        onExpandAll={expandAll}
        onCollapseAll={collapseAll}
      >
        {filtering && (
          <span className="text-xs text-slate-500">
            {matches.toLocaleString()} match{matches === 1 ? "" : "es"}
          </span>
        )}
      </CbsTreeToolbar>

      <CbsTreePanel
        flat={flat}
        expanded={expanded}
        forceOpen={forceOpen}
        onToggle={toggle}
        renderTrailing={renderTrailing}
        trailingHeader={
          <TrailingHeader cols={baseData ? COMPARE_COLS : COLS} />
        }
        emptyMessage={
          filtering
            ? "No estimated codes match this filter."
            : changedOnly
              ? `Nothing moved between ${baseLabel} and this version.`
              : "Nothing in this estimate version is booked to a CBS code yet."
        }
        emptyAction={
          filtering && (
            <Button
              variant="outline"
              size="sm"
              onClick={controls.onClearFilters}
            >
              Clear filters
            </Button>
          )
        }
      >
        {searchPending && <LoadMask label="Filtering…" size="sm" rounded />}
      </CbsTreePanel>

      <OutsideTreeNotes data={data} />
      <p className="mt-2 text-[11px] text-slate-400">
        Labor is hours × rate from Take Off and Support Labor; material is
        quantity × unit cost from Materials — the same pricing as the Summary
        page. Equipment and subcontract costs come from an imported estimate.
        Quantity is Take Off quantity, and a parent whose children use
        different units shows &ldquo;Mixed&rdquo; (hover for the breakdown).
        {baseData &&
          " Δ columns are this version less the one compared to; red is an increase, green a decrease. Hover a total for the earlier figure."}
      </p>
    </div>
  );
}

/** What is in the estimate total but in no branch of the tree, and why. */
function OutsideTreeNotes({ data }: { data: CbsRollupData }) {
  return (
    <>
      {data.uncoded.rows > 0 && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>
            {data.uncoded.rows.toLocaleString()} estimate row
            {data.uncoded.rows === 1 ? " has" : "s have"} no CBS code
          </strong>{" "}
          — {formatWholeCurrency(cbsAmountsTotal(data.uncoded))} (
          {formatNumber(data.uncoded.laborHours, 1)} hours) that is in the
          estimate total above but in no branch of the tree.
        </p>
      )}
      {data.unplaced.length > 0 && (
        <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <p className="font-semibold">
            {data.unplaced.length} booked code
            {data.unplaced.length === 1 ? " is" : "s are"} not shaped like a CBS
            code, so {data.unplaced.length === 1 ? "it" : "they"} cannot be
            placed in the tree (in the estimate total, not in any branch):
          </p>
          <ul className="mt-1 space-y-0.5">
            {data.unplaced.map((code) => {
              const a = data.byCode[code];
              return (
                <li key={code} className="flex gap-3">
                  <code className="font-mono">{code}</code>
                  <span>{formatWholeCurrency(cbsAmountsTotal(a))}</span>
                  <span className="text-sky-700">
                    {a.rows} row{a.rows === 1 ? "" : "s"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

export function CbsRollupView({ versionId }: { versionId: number }) {
  const { projectId } = useSelectedProject();
  const { data: versions = [] } = useQuery(versionsQueryOptions(projectId));
  // "auto" follows the default until the user picks; the page is keyed on the
  // version, so a new version starts over at its own default.
  const [choice, setChoice] = React.useState<number | "none" | "auto">("auto");
  const compareId =
    choice === "auto"
      ? defaultCompareVersion(versions, versionId)
      : choice === "none"
        ? null
        : choice;

  const query = useQuery(cbsRollupQueryOptions(versionId));
  const baseQuery = useQuery(cbsRollupQueryOptions(compareId));
  const others = versions.filter((v) => v.id !== versionId);
  const compareVersion = versions.find((v) => v.id === compareId) ?? null;

  if (query.isPending) {
    return (
      <div className="flex items-center gap-2 px-4 py-10 text-sm text-slate-500">
        <Loader2 size={16} className="animate-spin" /> Loading the estimate…
      </div>
    );
  }
  if (query.isError) {
    return (
      <p className="px-4 py-10 text-sm text-red-600">
        Failed to load the CBS summary for this estimate version.
      </p>
    );
  }

  const baseline =
    compareId !== null && baseQuery.data && compareVersion
      ? { data: baseQuery.data, label: versionShortLabel(compareVersion) }
      : null;

  return (
    <RollupBody
      data={query.data}
      baseline={baseline}
      compareControl={
        others.length > 0 && (
          <VersionPicker
            label="Compare to"
            noneLabel="No comparison"
            versions={others}
            value={compareId}
            onChange={(id) => setChoice(id ?? "none")}
            loading={compareId !== null && baseQuery.isPending}
            failed={compareId !== null && baseQuery.isError}
          />
        )
      }
    />
  );
}
