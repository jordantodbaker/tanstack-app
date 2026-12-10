import { createFileRoute, redirect } from "@tanstack/react-router";
import { qk } from "~/lib/query-keys";
import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, FoldVertical, Settings } from "lucide-react";
import { LoadMask } from "~/components/LoadMask";
import {
  allowedFefCbsItemIdsQueryOptions,
  rolledUpCbsItemIdsQueryOptions,
  updateAllowedFefCbsItems,
} from "~/utils/setup";
import { cbsCatalogQueryOptions, type CbsTreeRow } from "~/utils/cbs";
import { currentUserQueryOptions, hasAtLeastRole } from "~/utils/users";
import {
  applyCbsGrantDelta,
  buildCbsTree,
  cbsIsActive,
  computeCbsSelectionCounts,
  coveredCbsIds,
  filterCbsTree,
  flattenCbsTree,
  foldedCbsItems,
  planCbsRollUp,
  planCbsToggle,
  planCbsUnroll,
  selectionStateFromCounts,
  uncoveredBookedCbsIds,
  type CbsGrantDelta,
  type CbsTreeNode,
} from "~/lib/cbs-tree";
import {
  CbsLevelLegend,
  CbsTreePanel,
  flattenVisibleCbsNodes,
} from "~/components/Cbs/CbsTreePanel";
import { CbsDetailPanel } from "~/components/Cbs/CbsDetailPanel";
import { CbsTreeToolbar } from "~/components/Cbs/CbsTreeToolbar";
import { useCbsTreeExpansion } from "~/components/Cbs/useCbsTreeExpansion";
import { useCbsRowFilter } from "~/components/Cbs/useCbsRowFilter";
import { Checkbox } from "~/components/ui/checkbox";
import { Button } from "~/components/ui/button";
import { ProjectSelect } from "~/components/ProjectSelect";
import { useSelectedProject } from "~/lib/selected-project";
import { useSelectedVersion } from "~/lib/selected-version";
import { logger } from "~/lib/logger";
import {
  cbsAmountsOutsideTree,
  cbsAmountsTotal,
  rollupCbsTree,
  sumCbsRoots,
} from "~/lib/cbs-rollup";
import { formatNumber, formatWholeCurrency } from "~/lib/formatting";
import { versionShortLabel } from "~/lib/versions";
import { cbsRollupQueryOptions } from "~/utils/cbsRollup";
import { versionsQueryOptions } from "~/utils/versions";
import {
  COLS,
  CatalogUomCells,
  Figures,
  TrailingHeader,
} from "~/components/Cbs/CbsRollupFigures";
import { CbsRollupTotalsBar } from "~/components/Cbs/CbsRollupTotalsBar";
import { VersionPicker } from "~/components/VersionPicker";
import { ImportEstimateDialog } from "~/components/ImportEstimateDialog";
import type { ImportResult } from "~/utils/estimateImport";

export const Route = createFileRoute("/setup")({
  // Setup configures project-level allow-lists — admin-only. Non-admins are
  // redirected away rather than seeing a forbidden error.
  beforeLoad: async ({ context }) => {
    const user = await context.queryClient.ensureQueryData(
      currentUserQueryOptions(),
    );
    if (!user || !hasAtLeastRole(user.role, "ADMINISTRATOR")) {
      throw redirect({ to: "/changelog" });
    }
  },
  // No loader for the catalog: it would put ~5 MB of rows in the HTML of a
  // direct load, and fetch them again on every first hover of the nav link.
  component: SetupPage,
});

const NO_ROWS: CbsTreeRow[] = [];

/**
 * The shared Checkbox's invisible click area reaches 12px out to each side,
 * which here would lie over the chevron and the roll-up button and take their
 * clicks. A larger box with a 4px reach stays clear of both.
 */
const CHECKBOX_CLASS =
  "size-5 border-current/50 bg-white/80 after:-inset-x-1 after:-inset-y-1";

function SetupPage() {
  const catalogQuery = useQuery(cbsCatalogQueryOptions());
  const catalog = catalogQuery.data ?? NO_ROWS;
  const { projectId } = useSelectedProject();
  const { setVersionId } = useSelectedVersion();
  // An import grants codes on the server; a fresh editor picks them up.
  const [imported, setImported] = React.useState<{
    count: number;
    projectId: number | null;
    result: ImportResult | null;
  }>({ count: 0, projectId: null, result: null });
  // Setup decides which codes a project may estimate against, so a retired
  // account must not be grantable in the first place. Filtered here rather
  // than in the query because the same catalog feeds the CBS Dictionary, which
  // deliberately lists everything.
  //
  // Safe against losing an existing grant: the editor sends a delta built from
  // the ids in the tree (`descendantItemIds`), so a row that is not rendered
  // is never added and never removed.
  const items = React.useMemo(
    () => catalog.filter((row) => cbsIsActive(row.status)),
    [catalog],
  );
  const tree = React.useMemo(() => buildCbsTree(items), [items]);

  return (
    <main className="p-4 max-w-[100rem]">
      <h1 className="text-2xl font-bold mb-4 flex items-center gap-2">
        <Settings className="size-7" />
        Setup
      </h1>

      <div className="mb-4 flex items-center gap-2">
        <label htmlFor="setup-project" className="text-sm font-medium">
          Project:
        </label>
        <ProjectSelect id="setup-project" />
        {projectId !== null && (
          <ImportEstimateDialog
            key={projectId}
            projectId={projectId}
            onImported={(result) => {
              setVersionId(result.versionId);
              setImported((i) => ({ count: i.count + 1, projectId, result }));
            }}
          />
        )}
      </div>

      {imported.result && imported.projectId === projectId && (
        <p
          role="status"
          className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900"
        >
          Imported {imported.result.rowCount.toLocaleString()} rows as v
          {imported.result.versionNumber} and granted{" "}
          {imported.result.grantedCount.toLocaleString()} new code
          {imported.result.grantedCount === 1 ? "" : "s"}.
        </p>
      )}

      {projectId === null ? (
        <p className="text-sm text-slate-500">
          Choose a project to configure which CBS items are allowed in the Field
          Estimate Form.
        </p>
      ) : (
        <CbsTreeEditorLoader
          key={`${projectId}:${imported.count}`}
          projectId={projectId}
          tree={tree}
          items={items}
          catalogPending={catalogQuery.isPending}
          catalogError={catalogQuery.isError}
        />
      )}
    </main>
  );
}

function CbsTreeEditorLoader({
  projectId,
  tree,
  items,
  catalogPending,
  catalogError,
}: {
  projectId: number;
  tree: CbsTreeNode[];
  catalogPending: boolean;
  catalogError: boolean;
  /** The rows `tree` was built from — what the filter pickers offer values from. */
  items: CbsTreeRow[];
}) {
  const allowedQuery = useQuery(allowedFefCbsItemIdsQueryOptions(projectId));
  const rolledUpQuery = useQuery(rolledUpCbsItemIdsQueryOptions(projectId));
  if (catalogError || allowedQuery.isError || rolledUpQuery.isError) {
    return (
      <div className="text-sm text-red-600">
        Failed to load {catalogError ? "the CBS" : "allowed items"}.
      </div>
    );
  }
  // All at once, so none waits on another.
  if (catalogPending || allowedQuery.isPending || rolledUpQuery.isPending) {
    return (
      <div className="relative min-h-64">
        <LoadMask label="Loading the CBS…" />
      </div>
    );
  }
  return (
    <CbsTreeEditor
      projectId={projectId}
      tree={tree}
      items={items}
      initialAllowedIds={allowedQuery.data ?? []}
      initialRolledUpIds={rolledUpQuery.data ?? []}
    />
  );
}

type GrantState = { granted: Set<number>; rolledUp: Set<number> };

function CbsTreeEditor({
  projectId,
  tree,
  items,
  initialAllowedIds,
  initialRolledUpIds,
}: {
  projectId: number;
  tree: CbsTreeNode[];
  items: CbsTreeRow[];
  initialAllowedIds: number[];
  initialRolledUpIds: number[];
}) {
  const [grants, setGrants] = React.useState<GrantState>(() => ({
    granted: new Set(initialAllowedIds),
    rolledUp: new Set(initialRolledUpIds),
  }));
  const selectedIds = grants.granted;
  const [selected, setSelected] = React.useState<CbsTreeNode | null>(null);
  // Every CBS tree filters the same way, except that Status and Row Type
  // belong to the Dictionary alone: Setup grants codes rather than reporting
  // on them, and its tree is active-only already.
  const {
    filter,
    filtering: isFiltered,
    searchPending: isFiltering,
    controls,
  } = useCbsRowFilter({ items, deferQuery: true });

  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (delta: CbsGrantDelta) =>
      updateAllowedFefCbsItems({ data: { projectId, ...delta } }),
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: qk.setup.rolledUpCbsItemIds(projectId),
      });
      queryClient.invalidateQueries({
        queryKey: qk.cbs.itemsByL1FilteredAll(),
      });
      queryClient.invalidateQueries({
        queryKey: qk.setup.allowedFefCbsItemIds(projectId),
      });
      queryClient.invalidateQueries({
        queryKey: qk.setup.allowedCbsL1Codes(projectId),
      });
      queryClient.invalidateQueries({
        queryKey: qk.cbs.projectCostCodes(projectId),
      });
    },
    onError: (err, vars) => {
      logger.error("setup updateAllowedFefCbsItems failed", { err, vars });
    },
  });

  const filteredTree = React.useMemo(
    () => filterCbsTree(tree, filter),
    [tree, filter],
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
  } = useCbsTreeExpansion(tree, {
    nodes: filteredTree,
    filtering: isFiltered,
    filter,
  });
  // Only the visible rows are flattened; the panel virtualizes those, so
  // "Expand all" over the whole catalog stays cheap.
  const flat = React.useMemo(
    () => flattenVisibleCbsNodes(shownNodes, expanded, forceOpen),
    [shownNodes, expanded, forceOpen],
  );

  // The estimate summarized onto the tree: each row's own bookings plus
  // everything beneath it, from the version picked above the tree (the app's
  // selected version — the project's latest unless changed). Optional: the
  // tree is fully usable before, or without, it.
  const { versionId, setVersionId } = useSelectedVersion();
  const { data: versions = [] } = useQuery(versionsQueryOptions(projectId));
  const figuresQuery = useQuery(cbsRollupQueryOptions(versionId));
  const figures = figuresQuery.data ?? null;
  const figuresVersion = versions.find((v) => v.id === versionId) ?? null;
  // Over the rows shown, so a filter re-totals the parents it keeps.
  const rollup = React.useMemo(
    () => (figures ? rollupCbsTree(shownNodes, figures.byCode) : null),
    [figures, shownNodes],
  );
  const shownTotal = React.useMemo(
    () => (rollup ? sumCbsRoots(shownNodes, rollup) : null),
    [rollup, shownNodes],
  );
  // Against the whole active tree: rows on no code, a retired code or one
  // the CBS doesn't hold have no row here to sit on.
  const outside = React.useMemo(
    () =>
      figures
        ? cbsAmountsOutsideTree(tree, figures.byCode, figures.uncoded)
        : null,
    [figures, tree],
  );
  const renderFigures = React.useCallback(
    (node: CbsTreeNode) => {
      const r = rollup?.get(node.pathKey);
      return r && r.total.rows > 0 ? (
        <Figures rollup={r} />
      ) : (
        <CatalogUomCells uom={node.item.uom} />
      );
    },
    [rollup],
  );

  const totalSelected = selectedIds.size;

  // Codes beneath a rolled-up one, which it covers; the checkboxes count them
  // as ticked, so a rolled-up branch reads as fully granted.
  const folded = React.useMemo(
    () => foldedCbsItems(tree, grants.rolledUp),
    [tree, grants.rolledUp],
  );
  const covered = React.useMemo(
    () => coveredCbsIds(grants.granted, folded),
    [grants.granted, folded],
  );
  // Roll-ups plan over the whole branch: a filtered node lists only the
  // descendants the filter kept, and the hidden ones must fold too.
  const fullNodes = React.useMemo(
    () => new Map(flattenCbsTree(tree).map((n) => [n.pathKey, n])),
    [tree],
  );
  // Codes the figures' version books rows to.
  const bookedIds = React.useMemo(() => {
    const ids = new Set<number>();
    if (!figures) return ids;
    for (const item of items) {
      if ((figures.byCode[item.displayCode]?.rows ?? 0) > 0) ids.add(item.id);
    }
    return ids;
  }, [figures, items]);
  const uncoveredBooked = React.useMemo(
    () => uncoveredBookedCbsIds(tree, bookedIds, covered),
    [tree, bookedIds, covered],
  );

  // The grants as of the last click, not the last render, so rapid clicks
  // each plan against the one before. Not read out of a state updater: React
  // may run an updater later, at render, and the save below then saw an empty
  // delta and was skipped while the box showed ticked.
  const latest = React.useRef(grants);
  const { mutate } = mutation;
  const apply = React.useCallback(
    (plan: (g: GrantState) => CbsGrantDelta | null) => {
      const delta = plan(latest.current);
      if (!delta) return;
      const next = applyCbsGrantDelta(
        latest.current.granted,
        latest.current.rolledUp,
        delta,
      );
      latest.current = next;
      setGrants(next);
      mutate(delta);
    },
    [mutate],
  );
  const toggleNode = React.useCallback(
    (node: CbsTreeNode) =>
      apply((g) =>
        planCbsToggle(
          node,
          g.granted,
          g.rolledUp,
          coveredCbsIds(g.granted, foldedCbsItems(tree, g.rolledUp)),
        ),
      ),
    [apply, tree],
  );
  const toggleRollUp = React.useCallback(
    (node: CbsTreeNode) => {
      const full = fullNodes.get(node.pathKey) ?? node;
      apply((g) =>
        g.rolledUp.has(full.item.id)
          ? planCbsUnroll(full, g.granted, bookedIds)
          : planCbsRollUp(full, g.granted, g.rolledUp),
      );
    },
    [apply, fullNodes, bookedIds],
  );
  const grantBooked = React.useCallback(
    () =>
      apply(() =>
        uncoveredBooked.length === 0
          ? null
          : {
              addIds: uncoveredBooked,
              removeIds: [],
              addRollupIds: [],
              removeRollupIds: [],
            },
      ),
    [apply, uncoveredBooked],
  );

  // One bottom-up pass per selection change instead of walking every visible
  // row's descendant list on each render.
  const selectionCounts = React.useMemo(
    () => computeCbsSelectionCounts(tree, covered),
    [tree, covered],
  );

  const renderCheckbox = React.useCallback(
    (node: CbsTreeNode) => {
      // A parent the filter does not match is here for shape. Ticking it would
      // grant everything beneath it, the filtered-out rows included.
      if (node.unmatched) return null;
      const item = node.item;
      const label = item.name || item.accountDescription || item.displayCode;
      const foldedInto = folded.get(item.id);
      if (foldedInto) {
        return (
          <span
            className="flex items-center"
            title={`Rolled up into ${foldedInto.item.displayCode} — tracked there, not granted on its own`}
          >
            <Checkbox
              checked
              disabled
              aria-label={`${label} is rolled up into ${foldedInto.item.displayCode}`}
              className={CHECKBOX_CLASS}
            />
          </span>
        );
      }
      const state = selectionStateFromCounts(node, selectionCounts);
      const rolled = grants.rolledUp.has(item.id);
      const booked = bookedIds.has(item.id) && !covered.has(item.id);
      return (
        <span className="flex items-center gap-2">
          <Checkbox
            checked={
              state === "indeterminate" ? "indeterminate" : state === "checked"
            }
            onCheckedChange={() => toggleNode(node)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Toggle ${label}`}
            className={CHECKBOX_CLASS}
          />
          {node.children.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                toggleRollUp(node);
              }}
              aria-pressed={rolled}
              aria-label={`${rolled ? "Undo roll-up of" : "Roll up"} ${label}`}
              title={
                rolled
                  ? "Rolled up: tracked at this code. Click to track the codes beneath it again."
                  : "Roll up: track at this code, folding every code beneath it into it."
              }
              // 24px to click; the negative margin keeps the row its usual height.
              className={`-my-0.5 flex size-6 shrink-0 items-center justify-center rounded border ${
                rolled
                  ? "border-violet-700 bg-violet-600 text-white hover:bg-violet-700"
                  : "border-current/30 bg-white/40 hover:bg-white/90"
              }`}
            >
              <FoldVertical size={14} />
            </button>
          )}
          {booked && (
            <span
              role="img"
              aria-label="Booked in the estimate but not granted"
              title="The estimate books to this code but it isn't granted"
              className="text-amber-600"
            >
              <AlertTriangle size={12} />
            </span>
          )}
        </span>
      );
    },
    [selectionCounts, toggleNode, toggleRollUp, folded, grants.rolledUp, bookedIds, covered],
  );

  return (
    <div className="space-y-3">
      <CbsTreeToolbar
        {...controls}
        placeholder="Search by code, name, or description…"
        onExpandAll={expandAll}
        onCollapseAll={collapseAll}
      >
        <span className="ml-auto text-sm text-slate-600">
          {totalSelected.toLocaleString()} selected
          {grants.rolledUp.size > 0 &&
            ` · ${grants.rolledUp.size.toLocaleString()} rolled up`}
          {mutation.isPending && (
            <span className="ml-2 text-slate-400">saving…</span>
          )}
          {mutation.isError && (
            <span className="ml-2 text-red-600">save failed</span>
          )}
        </span>
      </CbsTreeToolbar>

      <div className="flex flex-wrap items-center gap-3">
        <VersionPicker
          label="Figures from"
          versions={versions}
          value={versionId}
          onChange={setVersionId}
          loading={versionId !== null && figuresQuery.isPending}
          failed={versionId !== null && figuresQuery.isError}
        />
        {shownTotal && outside && (
          <CbsRollupTotalsBar
            shown={shownTotal}
            extra={outside}
            partial={isFiltered}
            baseline={null}
          />
        )}
      </div>

      {uncoveredBooked.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <AlertTriangle size={14} className="text-amber-600" />
          <span>
            <strong>
              {uncoveredBooked.length.toLocaleString()} code
              {uncoveredBooked.length === 1 ? "" : "s"}
            </strong>{" "}
            the{" "}
            {figuresVersion ? versionShortLabel(figuresVersion) : "selected"}{" "}
            estimate books to {uncoveredBooked.length === 1 ? "is" : "are"} not
            granted, so {uncoveredBooked.length === 1 ? "it" : "they"} can&rsquo;t
            be picked on new rows (marked{" "}
            <AlertTriangle size={11} className="inline text-amber-600" />{" "}
            below).
          </span>
          <Button size="sm" variant="outline" onClick={grantBooked}>
            Grant {uncoveredBooked.length === 1 ? "it" : "them"}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
        <span className="mr-1">Level colors (click to expand to a level):</span>
        <CbsLevelLegend
          onExpandToLevel={expandToLevel}
          levelShown={levelShown}
        />
        <span className="ml-2">
          Active codes only — retired codes can&rsquo;t be granted. See the CBS
          Dictionary for the full list.
        </span>
        <span className="ml-2 inline-flex items-center gap-1">
          <FoldVertical size={12} /> rolls a code up: the project tracks it
          there, and the codes beneath it fold into its totals.
        </span>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_22rem]">
        <CbsTreePanel
          flat={flat}
          expanded={expanded}
          forceOpen={forceOpen}
          selectedKey={selected?.pathKey ?? null}
          onToggle={toggle}
          onSelect={setSelected}
          renderLeading={renderCheckbox}
          renderTrailing={rollup ? renderFigures : undefined}
          trailingHeader={rollup ? <TrailingHeader cols={COLS} /> : undefined}
          emptyMessage="No matches."
          emptyAction={
            isFiltered && (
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
          {isFiltering && <LoadMask label="Filtering…" size="sm" rounded />}
        </CbsTreePanel>

        <CbsDetailPanel selected={selected} onClose={() => setSelected(null)} />
      </div>

      {outside && outside.rows > 0 && (
        <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <strong>
            {outside.rows.toLocaleString()} estimate row
            {outside.rows === 1 ? "" : "s"} in{" "}
            {figuresVersion ? versionShortLabel(figuresVersion) : "this version"}
          </strong>{" "}
          — {formatWholeCurrency(cbsAmountsTotal(outside))} (
          {formatNumber(outside.laborHours, 1)} hours) — book to no code, a
          retired code or one the CBS doesn&rsquo;t hold, so no row here
          carries {outside.rows === 1 ? "it" : "them"}. They are in the
          estimate total above; the CBS Summary page places what it can.
        </p>
      )}
    </div>
  );
}
