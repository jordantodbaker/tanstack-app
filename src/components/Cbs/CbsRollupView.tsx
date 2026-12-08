import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { pruneCbsTree, type CbsTreeNode } from "~/lib/cbs-tree";
import {
  buildCbsRollupTree,
  cbsAmountsTotal,
  describeCbsQuantity,
  rollupCbsTree,
  sumCbsAmounts,
  type CbsAmounts,
  type CbsRollup,
  type CbsRollupItem,
} from "~/lib/cbs-rollup";
import { formatNumber } from "~/lib/formatting";
import { cbsRollupQueryOptions, type CbsRollupData } from "~/utils/cbsRollup";
import {
  CbsLevelLegend,
  CbsTreePanel,
  flattenVisibleCbsNodes,
} from "~/components/Cbs/CbsTreePanel";
import { CbsTreeToolbar } from "~/components/Cbs/CbsTreeToolbar";
import { useCbsTreeExpansion } from "~/components/Cbs/useCbsTreeExpansion";
import { useCbsRowFilter } from "~/components/Cbs/useCbsRowFilter";
import { LoadMask } from "~/components/LoadMask";
import { Button } from "~/components/ui/button";

/**
 * CBS Summary — the selected estimate version summarized along the CBS.
 *
 * The same color-by-level tree as the Project Cost Code List, holding only the
 * codes the estimate books to (and the summaries above them). Each row shows
 * its own figures plus everything beneath it, so a division row reads as the
 * division's total and opening it shows where the money sits.
 */

const dollars = (n: number) =>
  n === 0 ? "" : `${n < 0 ? "-" : ""}$${formatNumber(Math.abs(n))}`;
const qty = (n: number) => formatNumber(n, 2);

/** Column widths, shared by the header and every row so they line up. */
const COLS = [
  { key: "qty", label: "Qty", width: "w-24" },
  { key: "uom", label: "UOM", width: "w-16" },
  { key: "hours", label: "Hours", width: "w-20" },
  { key: "labor", label: "Labor $", width: "w-28" },
  { key: "material", label: "Material $", width: "w-28" },
  { key: "total", label: "Total $", width: "w-28" },
] as const;

const cell = (width: string, extra = "") =>
  `${width} shrink-0 px-1 text-right tabular-nums ${extra}`;

function TrailingHeader() {
  return (
    <>
      {COLS.map((c) => (
        <span
          key={c.key}
          className={cell(c.width, c.key === "uom" ? "text-left" : "")}
        >
          {c.label}
        </span>
      ))}
    </>
  );
}

function Figures({ rollup }: { rollup: CbsRollup | undefined }) {
  if (!rollup) return null;
  const { total, own } = rollup;
  const q = describeCbsQuantity(total.quantities, qty);
  // On a parent that is also booked to directly, say how much is its own.
  const ownNote =
    own && total.rows > own.rows
      ? `Booked to this code directly: ${dollars(cbsAmountsTotal(own)) || "$0"}`
      : undefined;
  return (
    <span className="flex items-center text-xs">
      <span className={cell("w-24")} title={q.title}>
        {q.value}
      </span>
      <span
        className={cell("w-16", "truncate text-left font-mono text-[11px] opacity-70")}
        title={q.title}
      >
        {q.uom}
      </span>
      <span className={cell("w-20")}>
        {total.laborHours ? formatNumber(total.laborHours, 1) : ""}
      </span>
      <span className={cell("w-28")}>{dollars(total.labor)}</span>
      <span className={cell("w-28")}>{dollars(total.material)}</span>
      <span className={cell("w-28", "font-semibold")} title={ownNote}>
        {dollars(cbsAmountsTotal(total)) || "$0"}
      </span>
    </span>
  );
}

function TotalsBar({
  shown,
  uncoded,
  filtering,
}: {
  shown: CbsAmounts;
  uncoded: CbsAmounts;
  filtering: boolean;
}) {
  // Uncoded rows belong in the estimate's total but can't match a filter.
  const all = filtering ? shown : sumCbsAmounts([shown, uncoded]);
  const pill = "rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700";
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className={`${pill} font-semibold`}>
        {filtering ? "Shown" : "Estimate"} total{" "}
        {dollars(cbsAmountsTotal(all)) || "$0"}
      </span>
      <span className={pill}>Labor {dollars(all.labor) || "$0"}</span>
      <span className={pill}>Material {dollars(all.material) || "$0"}</span>
      <span className={pill}>{formatNumber(all.laborHours, 1)} hours</span>
      <span className={pill}>
        {all.rows.toLocaleString()} estimate row{all.rows === 1 ? "" : "s"}
      </span>
    </div>
  );
}

function RollupBody({ data }: { data: CbsRollupData }) {
  const nodes = React.useMemo(
    () => buildCbsRollupTree(data.items, data.byCode),
    [data.items, data.byCode],
  );
  // Only the rows in the tree feed the filter pickers.
  const treeItems = React.useMemo(() => {
    const out: CbsRollupItem[] = [];
    const walk = (list: CbsTreeNode<CbsRollupItem>[]) => {
      for (const n of list) {
        out.push(n.item);
        walk(n.children);
      }
    };
    walk(nodes);
    return out;
  }, [nodes]);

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
  const shownTotal = React.useMemo(
    () =>
      sumCbsAmounts(
        shownNodes.flatMap((n) => {
          const r = rollup.get(n.pathKey);
          return r ? [r.total] : [];
        }),
      ),
    [shownNodes, rollup],
  );

  const flat = React.useMemo(
    () => flattenVisibleCbsNodes(shownNodes, expanded, forceOpen),
    [shownNodes, expanded, forceOpen],
  );
  const renderTrailing = React.useCallback(
    (node: CbsTreeNode) => <Figures rollup={rollup.get(node.pathKey)} />,
    [rollup],
  );

  return (
    <div className="px-4 pb-4 md:px-5">
      <TotalsBar
        shown={shownTotal}
        uncoded={data.uncoded}
        filtering={filtering}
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
        trailingHeader={<TrailingHeader />}
        emptyMessage={
          filtering
            ? "No estimated codes match this filter."
            : "Nothing in this estimate version is booked to a CBS code yet."
        }
        emptyAction={
          filtering && (
            <Button variant="outline" size="sm" onClick={controls.onClearFilters}>
              Clear filters
            </Button>
          )
        }
      >
        {searchPending && <LoadMask label="Filtering…" size="sm" rounded />}
      </CbsTreePanel>

      {data.uncoded.rows > 0 && (
        <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>
            {data.uncoded.rows.toLocaleString()} estimate row
            {data.uncoded.rows === 1 ? " has" : "s have"} no CBS code
          </strong>{" "}
          — {dollars(cbsAmountsTotal(data.uncoded)) || "$0"} (
          {formatNumber(data.uncoded.laborHours, 1)} hours) that is in the
          estimate total above but in no branch of the tree.
        </p>
      )}
      {data.unplaced.length > 0 && (
        <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <p className="font-semibold">
            {data.unplaced.length} booked code
            {data.unplaced.length === 1 ? " is" : "s are"} not shaped like a
            CBS code, so {data.unplaced.length === 1 ? "it" : "they"} cannot be
            placed in the tree:
          </p>
          <ul className="mt-1 space-y-0.5">
            {data.unplaced.map((code) => {
              const a = data.byCode[code];
              return (
                <li key={code} className="flex gap-3">
                  <code className="font-mono">{code}</code>
                  <span>{dollars(cbsAmountsTotal(a)) || "$0"}</span>
                  <span className="text-sky-700">
                    {a.rows} row{a.rows === 1 ? "" : "s"}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <p className="mt-2 text-[11px] text-slate-400">
        Labor is hours × rate from Take Off and Support Labor; material is
        quantity × unit cost from Materials — the same pricing as the Summary
        page. Quantity is Take Off quantity, and a parent whose children use
        different units shows &ldquo;Mixed&rdquo; (hover for the breakdown).
      </p>
    </div>
  );
}

export function CbsRollupView({ versionId }: { versionId: number }) {
  const query = useQuery(cbsRollupQueryOptions(versionId));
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
  return <RollupBody data={query.data} />;
}
