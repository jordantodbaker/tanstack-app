import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { pruneCbsTree, type CbsTreeNode } from "~/lib/cbs-tree";
import {
  buildCbsCompareTree,
  buildCbsRollupTree,
  cbsAmountsTotal,
  cbsChangeStatus,
  describeCbsQuantity,
  mergeCbsRollupItems,
  pruneUnchangedCbsNodes,
  rollupCbsTree,
  sumCbsAmounts,
  type CbsAmounts,
  type CbsRollup,
  type CbsRollupItem,
} from "~/lib/cbs-rollup";
import { formatNumber } from "~/lib/formatting";
import { useSelectedProject } from "~/lib/selected-project";
import { cbsRollupQueryOptions, type CbsRollupData } from "~/utils/cbsRollup";
import {
  versionsQueryOptions,
  type EstimateVersionOption,
} from "~/utils/versions";
import { versionLabel } from "~/components/VersionSelect";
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
 *
 * With a second version picked to compare against, the tree holds what either
 * version books to and each row adds how its hours and dollars moved, so the
 * page reads as the changelog between two revisions.
 */

const dollars = (n: number) =>
  n === 0 ? "" : `${n < 0 ? "-" : ""}$${formatNumber(Math.abs(n))}`;
const qty = (n: number) => formatNumber(n, 2);
const signed = (n: number, fmt: (n: number) => string) =>
  `${n > 0 ? "+" : n < 0 ? "-" : ""}${fmt(Math.abs(n))}`;
const deltaDollars = (n: number) => signed(n, (a) => `$${formatNumber(a)}`);
const deltaHours = (n: number) => signed(n, (a) => formatNumber(a, 1));
const deltaPct = (now: number, was: number) =>
  was === 0 ? "" : signed(((now - was) / Math.abs(was)) * 100, (a) => `${formatNumber(a, 1)}%`);

/** Below a cent or a hundredth of an hour is rounding, not a move. */
const moved = (n: number) => Math.abs(n) > 0.005;
/** A higher estimate reads as bad news, a lower one as good. */
const deltaTone = (n: number) =>
  !moved(n) ? "text-slate-400" : n > 0 ? "text-red-600" : "text-emerald-700";

type Col = { key: string; label: string; width: string; left?: boolean };

/** Column widths, shared by the header and every row so they line up. */
const COLS: readonly Col[] = [
  { key: "qty", label: "Qty", width: "w-24" },
  { key: "uom", label: "UOM", width: "w-16", left: true },
  { key: "hours", label: "Hours", width: "w-20" },
  { key: "labor", label: "Labor $", width: "w-28" },
  { key: "material", label: "Material $", width: "w-28" },
  { key: "total", label: "Total $", width: "w-28" },
];

const COMPARE_COLS: readonly Col[] = [
  { key: "qty", label: "Qty", width: "w-24" },
  { key: "uom", label: "UOM", width: "w-16", left: true },
  { key: "hours", label: "Hours", width: "w-20" },
  { key: "dhours", label: "Δ Hours", width: "w-20" },
  { key: "total", label: "Total $", width: "w-28" },
  { key: "dtotal", label: "Δ Total $", width: "w-28" },
  { key: "dpct", label: "Δ %", width: "w-20" },
];

const cell = (width: string, extra = "") =>
  `${width} shrink-0 px-1 text-right tabular-nums ${extra}`;

function TrailingHeader({ cols }: { cols: readonly Col[] }) {
  return (
    <>
      {cols.map((c) => (
        <span key={c.key} className={cell(c.width, c.left ? "text-left" : "")}>
          {c.label}
        </span>
      ))}
    </>
  );
}

function QtyCells({ amounts, title }: { amounts: CbsAmounts; title?: string }) {
  const q = describeCbsQuantity(amounts.quantities, qty);
  const t = [q.title, title].filter(Boolean).join("\n\n") || undefined;
  return (
    <>
      <span className={cell("w-24")} title={t}>
        {q.value}
      </span>
      <span
        className={cell("w-16", "truncate text-left font-mono text-[11px] opacity-70")}
        title={t}
      >
        {q.uom}
      </span>
    </>
  );
}

function Figures({ rollup }: { rollup: CbsRollup | undefined }) {
  if (!rollup) return null;
  const { total, own } = rollup;
  // On a parent that is also booked to directly, say how much is its own.
  const ownNote =
    own && total.rows > own.rows
      ? `Booked to this code directly: ${dollars(cbsAmountsTotal(own)) || "$0"}`
      : undefined;
  return (
    <span className="flex items-center text-xs">
      <QtyCells amounts={total} />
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

function CompareFigures({
  now,
  was,
  baseLabel,
}: {
  now: CbsRollup | undefined;
  was: CbsRollup | undefined;
  baseLabel: string;
}) {
  const cur = now?.total;
  const base = was?.total;
  const status = cbsChangeStatus(cur, base);
  const nowTotal = cur ? cbsAmountsTotal(cur) : 0;
  const wasTotal = base ? cbsAmountsTotal(base) : 0;
  const dHours = (cur?.laborHours ?? 0) - (base?.laborHours ?? 0);
  const dTotal = nowTotal - wasTotal;
  const wasQty = base ? describeCbsQuantity(base.quantities, qty) : null;
  const qtyTitle =
    wasQty?.value && status !== "added"
      ? `${baseLabel}: ${wasQty.value} ${wasQty.uom}`
      : undefined;
  const totalTitle = `${baseLabel}: ${dollars(wasTotal) || "$0"}`;

  return (
    <span className="flex items-center text-xs">
      {cur && status !== "removed" ? (
        <QtyCells amounts={cur} title={qtyTitle} />
      ) : (
        <>
          <span className={cell("w-24")} />
          <span className={cell("w-16")} />
        </>
      )}
      <span className={cell("w-20")}>
        {cur?.laborHours ? formatNumber(cur.laborHours, 1) : ""}
      </span>
      <span className={cell("w-20", deltaTone(dHours))}>
        {moved(dHours) ? deltaHours(dHours) : ""}
      </span>
      <span
        className={cell(
          "w-28",
          status === "removed" ? "text-slate-400 line-through" : "font-semibold",
        )}
        title={totalTitle}
      >
        {status === "removed"
          ? dollars(wasTotal) || "$0"
          : dollars(nowTotal) || "$0"}
      </span>
      <span className={cell("w-28", deltaTone(dTotal))} title={totalTitle}>
        {moved(dTotal) ? deltaDollars(dTotal) : ""}
      </span>
      <span className={cell("w-20")}>
        {status === "added" ? (
          <ChangeBadge tone="sky">New</ChangeBadge>
        ) : status === "removed" ? (
          <ChangeBadge tone="slate">Removed</ChangeBadge>
        ) : (
          <span className={deltaTone(dTotal)}>
            {moved(dTotal) ? deltaPct(nowTotal, wasTotal) : ""}
          </span>
        )}
      </span>
    </span>
  );
}

function ChangeBadge({
  tone,
  children,
}: {
  tone: "sky" | "slate";
  children: React.ReactNode;
}) {
  const c =
    tone === "sky"
      ? "border-sky-200 bg-sky-50 text-sky-700"
      : "border-slate-200 bg-slate-50 text-slate-500";
  return (
    <span className={`rounded border px-1 py-px text-[10px] font-medium ${c}`}>
      {children}
    </span>
  );
}

function TotalsBar({
  shown,
  extra,
  filtering,
  baseline,
}: {
  shown: CbsAmounts;
  /** In the estimate total but in no branch: uncoded and unplaceable rows. */
  extra: CbsAmounts;
  filtering: boolean;
  baseline: { shown: CbsAmounts; extra: CbsAmounts; label: string } | null;
}) {
  // Rows outside the tree belong in the estimate's total but can't match a
  // filter.
  const all = filtering ? shown : sumCbsAmounts([shown, extra]);
  const was = baseline
    ? filtering
      ? baseline.shown
      : sumCbsAmounts([baseline.shown, baseline.extra])
    : null;
  const pill = "rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700";
  const nowTotal = cbsAmountsTotal(all);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className={`${pill} font-semibold`}>
        {filtering ? "Shown" : "Estimate"} total {dollars(nowTotal) || "$0"}
      </span>
      {was && baseline && (
        <CompareTotalPill
          now={nowTotal}
          was={cbsAmountsTotal(was)}
          dHours={all.laborHours - was.laborHours}
          label={baseline.label}
        />
      )}
      <span className={pill}>Labor {dollars(all.labor) || "$0"}</span>
      <span className={pill}>Material {dollars(all.material) || "$0"}</span>
      <span className={pill}>{formatNumber(all.laborHours, 1)} hours</span>
      <span className={pill}>
        {all.rows.toLocaleString()} estimate row{all.rows === 1 ? "" : "s"}
      </span>
    </div>
  );
}

function CompareTotalPill({
  now,
  was,
  dHours,
  label,
}: {
  now: number;
  was: number;
  dHours: number;
  label: string;
}) {
  const d = now - was;
  const tone = !moved(d)
    ? "bg-slate-100 text-slate-700"
    : d > 0
      ? "bg-red-50 text-red-700"
      : "bg-emerald-50 text-emerald-800";
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${tone}`}
      title={`${label}: ${dollars(was) || "$0"}`}
    >
      {moved(d) ? (
        <>
          {deltaDollars(d)}
          {was !== 0 && ` (${deltaPct(now, was)})`}
          {moved(dHours) && `, ${deltaHours(dHours)} h`} vs {label}
        </>
      ) : (
        <>No change vs {label}</>
      )}
    </span>
  );
}

/** Figures for rows the tree cannot hold: no code, or a code it can't place. */
function outsideTree(data: CbsRollupData): CbsAmounts {
  return sumCbsAmounts([
    data.uncoded,
    ...data.unplaced.map((c) => data.byCode[c]).filter(Boolean),
  ]);
}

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

  const allNodes = React.useMemo(() => {
    if (!baseData) return buildCbsRollupTree(data.items, data.byCode);
    return buildCbsCompareTree(
      mergeCbsRollupItems(data.items, baseData.items),
      data.byCode,
      baseData.byCode,
    );
  }, [data, baseData]);
  const nodes = React.useMemo(
    () =>
      baseData && changedOnly
        ? pruneUnchangedCbsNodes(allNodes, data.byCode, baseData.byCode)
        : allNodes,
    [allNodes, baseData, changedOnly, data.byCode],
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
  const baseRollup = React.useMemo(
    () => (baseData ? rollupCbsTree(shownNodes, baseData.byCode) : null),
    [shownNodes, baseData],
  );
  const sumRoots = React.useCallback(
    (r: Map<string, CbsRollup>) =>
      sumCbsAmounts(
        shownNodes.flatMap((n) => {
          const x = r.get(n.pathKey);
          return x ? [x.total] : [];
        }),
      ),
    [shownNodes],
  );
  const shownTotal = React.useMemo(() => sumRoots(rollup), [sumRoots, rollup]);
  const baseShownTotal = React.useMemo(
    () => (baseRollup ? sumRoots(baseRollup) : null),
    [sumRoots, baseRollup],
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
      <TotalsBar
        shown={shownTotal}
        extra={outsideTree(data)}
        filtering={partial}
        baseline={
          baseData && baseShownTotal
            ? {
                shown: baseShownTotal,
                extra: outsideTree(baseData),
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
        trailingHeader={<TrailingHeader cols={baseData ? COMPARE_COLS : COLS} />}
        emptyMessage={
          filtering
            ? "No estimated codes match this filter."
            : changedOnly
              ? `Nothing moved between ${baseLabel} and this version.`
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
            placed in the tree (in the estimate total, not in any branch):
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
        {baseData &&
          " Δ columns are this version less the one compared to; red is an increase, green a decrease. Hover a total for the earlier figure."}
      </p>
    </div>
  );
}

/**
 * The version to compare against by default: the one this version was copied
 * from, else the one numbered just before it. None for a first version.
 */
export function defaultCompareVersion(
  versions: readonly EstimateVersionOption[],
  versionId: number,
): number | null {
  const self = versions.find((v) => v.id === versionId);
  if (!self) return null;
  if (
    self.parentVersionId !== null &&
    versions.some((v) => v.id === self.parentVersionId)
  ) {
    return self.parentVersionId;
  }
  const earlier = versions
    .filter((v) => v.versionNumber < self.versionNumber)
    .sort((a, b) => b.versionNumber - a.versionNumber);
  return earlier[0]?.id ?? null;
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

  const compareControl =
    others.length === 0 ? null : (
      <label className="flex items-center gap-2 text-xs text-slate-600">
        Compare to
        <select
          aria-label="Compare to estimate version"
          value={compareId ?? ""}
          onChange={(e) =>
            setChoice(e.target.value ? Number(e.target.value) : "none")
          }
          className="h-8 rounded-md border border-input bg-white px-2 text-sm"
        >
          <option value="">No comparison</option>
          {others.map((v) => (
            <option key={v.id} value={v.id}>
              {versionLabel(v)}
            </option>
          ))}
        </select>
        {compareId !== null && baseQuery.isPending && (
          <Loader2 size={14} className="animate-spin text-slate-400" />
        )}
        {compareId !== null && baseQuery.isError && (
          <span className="text-red-600">Failed to load that version.</span>
        )}
      </label>
    );

  const baseline =
    compareId !== null && baseQuery.data && compareVersion
      ? { data: baseQuery.data, label: `v${compareVersion.versionNumber}` }
      : null;

  return (
    <RollupBody
      data={query.data}
      baseline={baseline}
      compareControl={compareControl}
    />
  );
}
