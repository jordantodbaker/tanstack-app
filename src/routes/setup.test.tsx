// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// jsdom has no layout, so the real virtualizer would render 0 rows. Stub it to
// render every row — these tests exercise selection/search/expand logic, not
// the windowing itself.
vi.mock("@tanstack/react-virtual", () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 29,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        start: index * 29,
        size: 29,
        key: index,
      })),
    measureElement: () => {},
    // The real virtualizer exposes this; a deep link calls it.
    scrollToIndex: () => {},
  }),
}));

// Fix the selected project so our seeded query keys (projectId 1) line up.
vi.mock("~/lib/selected-project", () => ({
  useSelectedProject: () => ({
    projectId: 1,
    setProjectId: vi.fn(),
    isHydrated: true,
  }),
}));

// The project picker fetches the project list; it's not what's under test.
vi.mock("~/components/ProjectSelect", () => ({
  ProjectSelect: () => null,
}));

// Keep the query options real (they build the cache keys) but stub the save.
vi.mock("~/utils/setup", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/utils/setup")>()),
  updateAllowedFefCbsItems: vi.fn().mockResolvedValue({ ok: true }),
}));

import { Route } from "./setup";
import {
  allowedFefCbsItemIdsQueryOptions,
  updateAllowedFefCbsItems,
} from "~/utils/setup";
import {
  cbsCatalogQueryOptions,
  cbsItemDetailQueryOptions,
  type CbsItemDetail,
  type CbsTreeRow,
} from "~/utils/cbs";
import { qk } from "~/lib/query-keys";
import { parseCbsDisplayCode, type CbsTreeItem } from "~/lib/cbs-tree";

type SetupItem = CbsTreeRow;

afterEach(cleanup);
beforeEach(() => {
  vi.mocked(updateAllowedFefCbsItems).mockClear();
});

let nextId = 1;
function item(displayCode: string, name: string): SetupItem {
  return {
    id: nextId++,
    ...parseCbsDisplayCode(displayCode),
    displayCode,
    name,
    uom: "LS",
    accountDescription: name,
    subReporting: null,
    materialCode: null,
    laborCode: null,
    equipmentCode: null,
    otherCode: null,
    rentalCode: null,
    // Active unless a case overrides it — the Code Book and the project list
    // hide anything that is not.
    status: "Active",
    costClassification: null,
    materialType: null,
    discipline: null,
    isOriginal: null,
  };
}

// Civil root → Civil Shop Materials → Earthwork → Topsoil (M leaf), plus an
// unrelated Piping root so search has something to prune.
const civil = item("100-00-0000-00-0", "Civil");
const shop = item("101-00-0000-00-0", "Civil Shop Materials");
const earthwork = item("101-05-0000-00-0", "Earthwork & Trenching");
const topsoil = item("101-05-0500-00-M", "Topsoil");
const piping = item("600-00-0000-00-0", "Piping");
const retired = {
  ...item("101-05-0600-00-M", "Hot Tap (reserved)"),
  status: "Inactive",
};
const CATALOG = [civil, shop, earthwork, topsoil, piping, retired];

/** The full column set the detail panel fetches for one row. */
function detail(
  row: CbsTreeRow,
  over: Partial<CbsItemDetail> = {},
): CbsItemDetail {
  return {
    id: row.id,
    displayCode: row.displayCode,
    costCode: row.displayCode.replace(/-/g, ""),
    name: row.name,
    uom: row.uom,
    // Workbook provenance, shown at the bottom of the detail pane.
    originalRow: null,
    expandedRow: null,
    subReporting: null,
    materialCode: null,
    materialType: null,
    isOriginal: null,
    costCenter: null,
    costClassification: null,
    status: "Active",
    accountDescription: row.name,
    l2Description: null,
    core: null,
    coreExtension: null,
    wbs: null,
    p6CostAccount: null,
    gl: null,
    discipline: null,
    description: null,
    notes: null,
    ...over,
  };
}

function renderSetup(allowedIds: number[], catalog: CbsTreeRow[] = CATALOG) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.setQueryData(cbsCatalogQueryOptions().queryKey, catalog);
  qc.setQueryData(allowedFefCbsItemIdsQueryOptions(1).queryKey, allowedIds);
  for (const row of catalog) {
    qc.setQueryData(
      cbsItemDetailQueryOptions(row.id).queryKey,
      detail(row, { costCenter: "2010", description: `About ${row.name}.` }),
    );
  }
  const SetupPage = Route.options.component!;
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <SetupPage />
      </QueryClientProvider>,
    ),
  };
}

const checkbox = (label: string) =>
  screen.getByRole("checkbox", { name: `Toggle ${label}` });

describe("Setup page, a level picked while filtering", () => {
  const boxes = () =>
    screen
      .queryAllByRole("checkbox")
      .map((b) => b.getAttribute("aria-label"))
      .filter((l) => l?.startsWith("Toggle "));

  it("gives the parents that do not match no checkbox", () => {
    renderSetup([]);
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    fireEvent.click(screen.getByRole("button", { name: "L5" }));
    // The parents are there for shape…
    for (const name of ["Civil", "Civil Shop Materials"]) {
      expect(screen.getByText(name)).toBeInTheDocument();
    }
    // …but ticking one would grant everything beneath it, filtered out or not.
    expect(boxes()).toEqual(["Toggle Topsoil"]);
  });

  it("still grants a row that does match, and only it", async () => {
    renderSetup([]);
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    fireEvent.click(screen.getByRole("button", { name: "L5" }));
    fireEvent.click(checkbox("Topsoil"));
    await waitFor(() =>
      expect(updateAllowedFefCbsItems).toHaveBeenCalledWith({
        data: { projectId: 1, addIds: [topsoil.id], removeIds: [] },
      }),
    );
  });

  it("gives the checkboxes back when the filter is cleared", () => {
    renderSetup([]);
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    fireEvent.click(screen.getByRole("button", { name: "L0" }));
    expect(boxes()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(checkbox("Civil")).toBeInTheDocument();
  });
});

describe("Setup page", () => {
  it("does not load the catalog in a route loader", () => {
    // A loader puts all ~5 MB of it in the HTML, and runs on nav-link hover.
    expect(Route.options.loader).toBeUndefined();
  });

  it("shows a mask, not an empty tree, until the catalog is in", () => {
    const qc = new QueryClient({
      // Nothing is fetched, so the catalog stays pending.
      defaultOptions: { queries: { retry: false, enabled: false } },
    });
    qc.setQueryData(allowedFefCbsItemIdsQueryOptions(1).queryKey, []);
    const SetupPage = Route.options.component!;
    render(
      <QueryClientProvider client={qc}>
        <SetupPage />
      </QueryClientProvider>,
    );
    expect(screen.getByText("Loading the CBS…")).toBeInTheDocument();
    expect(screen.queryByText("No matches.")).toBeNull();
  });

  it("never lists a retired code", () => {
    // Setup decides what a project may estimate against, so a retired account
    // must not be grantable at all.
    renderSetup([]);
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.queryByText("Hot Tap (reserved)")).toBeNull();
    expect(screen.getByText("Topsoil")).toBeInTheDocument();
  });

  it("does not revoke a retired code that was already granted", async () => {
    // The row is hidden, so it is in no node's `descendantItemIds` and cannot
    // reach `removeIds`. Checking its parent must leave the existing grant
    // alone rather than silently dropping it.
    renderSetup([retired.id]);
    fireEvent.click(checkbox("Civil"));
    await waitFor(() => expect(updateAllowedFefCbsItems).toHaveBeenCalled());
    const { data } = vi.mocked(updateAllowedFefCbsItems).mock.calls[0][0] as {
      data: { addIds: number[]; removeIds: number[] };
    };
    expect(data.removeIds).not.toContain(retired.id);
    expect(data.addIds).not.toContain(retired.id);
  });

  it("shows a parent as indeterminate when only some descendants are allowed", () => {
    renderSetup([topsoil.id]);
    expect(checkbox("Civil")).toHaveAttribute("aria-checked", "mixed");
    expect(checkbox("Piping")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("1 selected")).toBeInTheDocument();
  });

  it("checking a parent allows every unselected descendant and saves the delta", async () => {
    renderSetup([topsoil.id]);
    fireEvent.click(checkbox("Civil"));

    expect(checkbox("Civil")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("4 selected")).toBeInTheDocument();
    await waitFor(() =>
      expect(updateAllowedFefCbsItems).toHaveBeenCalledWith({
        data: {
          projectId: 1,
          addIds: [civil.id, shop.id, earthwork.id],
          removeIds: [],
        },
      }),
    );
  });

  it("refreshes the take-off pickers after a grant change", async () => {
    // Discipline pages load only the codes the project is granted, cached
    // with no expiry. Unless a save invalidates that cache, a newly granted
    // code never reaches the Name picker until a full reload.
    const { qc } = renderSetup([topsoil.id]);
    const picker = qk.cbs.itemsByL1Filtered({
      l1Values: ["100"],
      projectId: 1,
    });
    qc.setQueryData(picker, []);
    expect(qc.getQueryState(picker)?.isInvalidated).toBe(false);

    fireEvent.click(checkbox("Civil"));
    await waitFor(() => expect(updateAllowedFefCbsItems).toHaveBeenCalled());
    await waitFor(() =>
      expect(qc.getQueryState(picker)?.isInvalidated).toBe(true),
    );
  });

  it("unchecking a fully-selected parent removes its whole subtree", async () => {
    renderSetup([civil.id, shop.id, earthwork.id, topsoil.id]);
    fireEvent.click(checkbox("Civil"));

    expect(checkbox("Civil")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    await waitFor(() =>
      expect(updateAllowedFefCbsItems).toHaveBeenCalledWith({
        data: {
          projectId: 1,
          addIds: [],
          removeIds: [civil.id, shop.id, earthwork.id, topsoil.id],
        },
      }),
    );
  });

  it("starts collapsed and reveals children with Expand all", () => {
    renderSetup([]);
    const tree = screen.getByRole("tree");
    expect(within(tree).queryByText("Topsoil")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(within(tree).getByText("Topsoil")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(within(tree).queryByText("Topsoil")).toBeNull();
  });

  it("search keeps only matching paths and opens them", async () => {
    renderSetup([]);
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "topsoil" },
    });
    const tree = screen.getByRole("tree");
    expect(await within(tree).findByText("Topsoil")).toBeInTheDocument();
    expect(within(tree).getByText("Earthwork & Trenching")).toBeInTheDocument();
    expect(within(tree).queryByText("Piping")).toBeNull();
  });

  it("shows a placeholder until a row is selected", () => {
    renderSetup([]);
    expect(
      screen.getByText(/Select a row to see its full CBS detail/),
    ).toBeInTheDocument();
  });

  it("shows the clicked row's detail, and swaps it when another is clicked", () => {
    renderSetup([]);
    fireEvent.click(screen.getByText("Civil"));
    expect(screen.getByText("About Civil.")).toBeInTheDocument();
    expect(screen.getByText("2010")).toBeInTheDocument();
    // The header repeats the code; the list carries the cost code.
    expect(screen.getByText("100000000000")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Piping"));
    expect(screen.getByText("About Piping.")).toBeInTheDocument();
    expect(screen.queryByText("About Civil.")).toBeNull();
  });

  it("closes the detail back to the placeholder", () => {
    renderSetup([]);
    fireEvent.click(screen.getByText("Civil"));
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    expect(screen.queryByText("About Civil.")).toBeNull();
    expect(
      screen.getByText(/Select a row to see its full CBS detail/),
    ).toBeInTheDocument();
  });

  it("selecting a row does not toggle its checkbox", () => {
    // The row is clickable for selection AND carries a checkbox; the two must
    // not fire together, or browsing the tree would silently edit the
    // allow-list.
    renderSetup([]);
    fireEvent.click(screen.getByText("Civil"));
    expect(checkbox("Civil")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("0 selected")).toBeInTheDocument();
    expect(updateAllowedFefCbsItems).not.toHaveBeenCalled();
  });

  it("ticking the checkbox does not select the row", () => {
    renderSetup([]);
    fireEvent.click(checkbox("Civil"));
    expect(screen.getByText("4 selected")).toBeInTheDocument();
    expect(
      screen.getByText(/Select a row to see its full CBS detail/),
    ).toBeInTheDocument();
  });
});

/**
 * The filters above the Setup tree. Setup lists cost lines like the CBS
 * views, so a cost type is read off each line's own code — an account's
 * flags say what it CARRIES, not what a line IS — and the Cost
 * Classification picker narrows to the classifications ticked.
 */
describe("Setup filters", () => {
  const classified = (
    displayCode: string,
    name: string,
    costClassification: string | null,
    over: Partial<CbsTreeRow> = {},
  ): CbsTreeRow => ({
    ...item(displayCode, name),
    costClassification,
    // Every line carries the account's flags, as the workbook ships them.
    subReporting: true,
    materialCode: true,
    ...over,
  });
  const WELDING = [
    classified("600-00-0000-00-0", "Piping", "INDIRECT"),
    classified("601-00-0000-00-0", "Welding", "INDIRECT"),
    classified("601-00-0000-00-L", "Welding Labor", "DIRECT LABOR"),
    classified("601-00-0000-00-S", "Welding Subs", "DIRECT SUBCONTRACTS"),
    classified("601-00-0000-00-M", "Welding Materials", "MATERIALS"),
  ];
  const shown = () =>
    within(screen.getByRole("tree"))
      .getAllByRole("treeitem")
      .map((r) => r.textContent ?? "")
      .join("|");

  it("filters cost types by each line's own code, not the account's flags", () => {
    renderSetup([], WELDING);
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    expect(shown()).toContain("Welding Materials");
    // Carries Material Code YES, but is the subcontract line.
    expect(shown()).not.toContain("Welding Subs");
    expect(shown()).not.toContain("Welding Labor");
  });

  it("enables the Material type picker once Materials is pressed, like the other trees", () => {
    renderSetup([], WELDING);
    const picker = () =>
      screen.getByRole("button", { name: /^Material type:/ });
    expect(picker()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    expect(picker()).toBeEnabled();
    expect(picker()).toHaveTextContent("All material types");
  });

  it("offers the Cost Classification picker with the catalog's values", () => {
    renderSetup([], WELDING);
    fireEvent.click(
      screen.getByRole("button", { name: /^Cost classification:/ }),
    );
    const group = screen.getByRole("group", {
      name: "Filter by cost classification",
    });
    for (const value of [
      "DIRECT LABOR",
      "DIRECT SUBCONTRACTS",
      "INDIRECT",
      "MATERIALS",
    ]) {
      expect(within(group).getByLabelText(value)).toBeInTheDocument();
    }
  });

  it("narrows the tree to the classifications ticked", () => {
    renderSetup([], WELDING);
    fireEvent.click(
      screen.getByRole("button", { name: /^Cost classification:/ }),
    );
    const group = screen.getByRole("group", {
      name: "Filter by cost classification",
    });
    fireEvent.click(within(group).getByLabelText("MATERIALS"));
    fireEvent.click(within(group).getByLabelText("DIRECT LABOR"));
    expect(shown()).toContain("Welding Materials");
    expect(shown()).toContain("Welding Labor");
    expect(shown()).not.toContain("Welding Subs");
  });

  it("still grants a row picked out by a filter", async () => {
    // Filtering changes what is shown, not what a tick does.
    renderSetup([], WELDING);
    fireEvent.click(screen.getByRole("button", { name: "Materials" }));
    fireEvent.click(checkbox("Welding Materials"));
    await waitFor(() =>
      expect(updateAllowedFefCbsItems).toHaveBeenCalledWith({
        data: {
          projectId: 1,
          addIds: [WELDING[4].id],
          removeIds: [],
        },
      }),
    );
  });
});
