// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog";
import { SearchableSelect, type SearchableSelectOption } from "./SearchableSelect";

afterEach(cleanup);

const OPTIONS: SearchableSelectOption[] = [
  {
    value: "101-05-0500-00-0",
    label: "101-05-0500-00-0: Topsoil",
    shortLabel: "Topsoil",
    searchText: "101-05-0500-00-0 topsoil",
  },
  {
    value: "101-05-1000-00-0",
    label: "101-05-1000-00-0: Site/Road Excavation",
    shortLabel: "Site/Road Excavation",
    searchText: "101-05-1000-00-0 site/road excavation",
  },
];

const trigger = () => screen.getAllByRole("button")[0];

describe("SearchableSelect", () => {
  it("rests on the short label, and lists the full label when open", () => {
    // A grid cell shows just the item name; the code has its own column. The
    // open list still identifies each option by code, which is what you search.
    render(
      <SearchableSelect
        value="101-05-0500-00-0"
        options={OPTIONS}
        onSelect={vi.fn()}
      />,
    );
    expect(trigger()).toHaveTextContent("Topsoil");
    expect(trigger()).not.toHaveTextContent("101-05-0500-00-0");

    fireEvent.click(trigger());
    expect(screen.getByText("101-05-0500-00-0: Topsoil")).toBeInTheDocument();
  });

  it("falls back to the full label when an option has no short one", () => {
    render(
      <SearchableSelect
        value="A"
        options={[{ value: "A", label: "A: Thing" }]}
        onSelect={vi.fn()}
      />,
    );
    expect(trigger()).toHaveTextContent("A: Thing");
  });

  it("falls back to the raw value when the option isn't in the list", () => {
    // Server-paged lists may not contain the saved option; show its code
    // rather than reverting to the placeholder.
    render(
      <SearchableSelect value="999-00-0000-00-0" options={OPTIONS} onSelect={vi.fn()} />,
    );
    expect(trigger()).toHaveTextContent("999-00-0000-00-0");
  });

  it("shows the placeholder when nothing is selected", () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={vi.fn()} />);
    expect(trigger()).toHaveTextContent("-- Select --");
  });

  it("filters the list as you type, matching code or name", () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={vi.fn()} />);
    fireEvent.click(trigger());
    const search = screen.getByRole("textbox");

    fireEvent.change(search, { target: { value: "topsoil" } });
    expect(screen.getByText("101-05-0500-00-0: Topsoil")).toBeInTheDocument();
    expect(screen.queryByText(/Site\/Road Excavation/)).toBeNull();

    // Searching by code works too — that is the point of the full label.
    fireEvent.change(search, { target: { value: "1000" } });
    expect(
      screen.getByText("101-05-1000-00-0: Site/Road Excavation"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Topsoil/)).toBeNull();
  });

  it("says so when nothing matches", () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={vi.fn()} />);
    fireEvent.click(trigger());
    fireEvent.change(screen.getByRole("textbox"), {
      target: { value: "nothing here" },
    });
    expect(screen.getByText("No matches")).toBeInTheDocument();
  });

  it("reports the chosen option's value", () => {
    const onSelect = vi.fn();
    render(<SearchableSelect value="" options={OPTIONS} onSelect={onSelect} />);
    fireEvent.click(trigger());
    fireEvent.click(screen.getByText("101-05-0500-00-0: Topsoil"));
    expect(onSelect).toHaveBeenCalledWith("101-05-0500-00-0");
  });

  it("reports an empty value when the placeholder is chosen, to clear the cell", () => {
    const onSelect = vi.fn();
    render(
      <SearchableSelect
        value="101-05-0500-00-0"
        options={OPTIONS}
        onSelect={onSelect}
      />,
    );
    fireEvent.click(trigger());
    // The placeholder row inside the open list, not the trigger.
    const rows = screen.getAllByText("-- Select --");
    fireEvent.click(rows[rows.length - 1]);
    expect(onSelect).toHaveBeenCalledWith("");
  });
});

const search = () => screen.queryByPlaceholderText("Search…");
const list = () =>
  document.querySelector<HTMLElement>("[data-slot=popover-content]");
/** Radix starts listening for outside presses a tick after it opens. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 0)));

describe("SearchableSelect's popover", () => {
  it("draws the list outside the cell, so a frozen cell's z-index cannot bury it", () => {
    // A frozen column's cell: sticky with a z-index, i.e. its own stacking
    // context. A list inside it painted at the cell's z-10 whatever its own
    // z-50 said, under the frozen cells of the rows below.
    const { container } = render(
      <div style={{ position: "sticky", zIndex: 10 }}>
        <SearchableSelect value="" options={OPTIONS} onSelect={() => {}} />
      </div>,
    );
    fireEvent.click(trigger());
    expect(container.contains(search())).toBe(false);
    expect(list()!.className).toContain("z-50");
  });

  it("is as wide as the cell, but never narrower than a readable list", () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={() => {}} />);
    fireEvent.click(trigger());
    expect(list()!.className).toContain(
      "w-[max(18rem,var(--radix-popover-trigger-width))]",
    );
  });

  it("stays open on a press inside the list, closes on one outside", async () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={() => {}} />);
    fireEvent.click(trigger());
    await settle();
    fireEvent.pointerDown(search()!);
    expect(search()).not.toBeNull();
    // Radix closes on the click that follows an outside press.
    fireEvent.pointerDown(document.body);
    fireEvent.click(document.body);
    expect(search()).toBeNull();
  });

  it("closes on Escape, and a second click on the trigger closes it", async () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={() => {}} />);
    fireEvent.click(trigger());
    fireEvent.keyDown(search()!, { key: "Escape" });
    expect(search()).toBeNull();

    fireEvent.click(trigger());
    await settle();
    // The press lands outside the list, but must not reopen it on the click.
    fireEvent.pointerDown(trigger());
    fireEvent.click(trigger());
    expect(search()).toBeNull();
  });

  it("starts each opening from the whole list", () => {
    render(<SearchableSelect value="" options={OPTIONS} onSelect={() => {}} />);
    fireEvent.click(trigger());
    fireEvent.change(search()!, { target: { value: "topsoil" } });
    fireEvent.keyDown(search()!, { key: "Escape" });
    fireEvent.click(trigger());
    expect(search()!).toHaveValue("");
    expect(
      screen.getByText("101-05-1000-00-0: Site/Road Excavation"),
    ).toBeTruthy();
  });

  describe("in a modal dialog (the Change Log's cost buildup)", () => {
    function inDialog() {
      const onSelect = vi.fn();
      const onOpenChange = vi.fn();
      render(
        <Dialog open onOpenChange={onOpenChange}>
          <DialogContent>
            <DialogTitle>Change</DialogTitle>
            <SearchableSelect value="" options={OPTIONS} onSelect={onSelect} />
          </DialogContent>
        </Dialog>,
      );
      fireEvent.click(screen.getByText("-- Select --"));
      return { onSelect, onOpenChange };
    }

    it("keeps focus in the search box and takes clicks the dialog blocks elsewhere", () => {
      // A plain panel outside the dialog had focus pulled back from it and
      // inherited the dialog's pointer-events: none, so typing and clicking
      // did nothing.
      inDialog();
      search()!.focus();
      expect(document.activeElement).toBe(search());
      expect(document.body.style.pointerEvents).toBe("none");
      expect(list()!.style.pointerEvents).toBe("auto");
    });

    it("picks without closing the dialog", async () => {
      const { onSelect, onOpenChange } = inDialog();
      await settle();
      const row = screen.getByText("101-05-1000-00-0: Site/Road Excavation");
      fireEvent.pointerDown(row);
      fireEvent.click(row);
      expect(onSelect).toHaveBeenCalledWith("101-05-1000-00-0");
      expect(onOpenChange).not.toHaveBeenCalled();
    });

    it("closes only the list on Escape", () => {
      const { onOpenChange } = inDialog();
      fireEvent.keyDown(search()!, { key: "Escape" });
      expect(search()).toBeNull();
      expect(onOpenChange).not.toHaveBeenCalled();
    });
  });
});
