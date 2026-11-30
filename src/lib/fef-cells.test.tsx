// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CbsIdCell, CellSelect, DisplayEditCell } from "./fef-cells";

/**
 * The grid's display-until-edit cells open their editor on focus. A press
 * that isn't a plain left click must not focus them: a right-click belongs to
 * the grid's context menu, and a modifier-click to range selection. Focus is
 * what a mouse-down's default action does, so the check is whether the cell
 * cancels it (`fireEvent` returns false when the default was prevented).
 */
afterEach(cleanup);

const OPTIONS = [{ value: "a", label: "Area A" }];

function select() {
  render(
    <CellSelect
      value=""
      options={OPTIONS}
      ariaLabel="Area"
      onValueChange={() => {}}
    />,
  );
  return screen.getByRole("button", { name: "Area" });
}

function text() {
  const props = {
    getValue: () => "civil scope item 1",
    row: { index: 0 },
    column: { id: "description" },
    table: { options: { meta: {} } },
  } as unknown as Parameters<typeof DisplayEditCell>[0];
  render(<DisplayEditCell {...props} />);
  return screen.getByRole("textbox");
}

describe.each([
  ["a dropdown cell", select],
  ["a text cell", text],
])("pressing %s", (_name, cell) => {
  it("lets a plain left click focus it, to edit", () => {
    expect(fireEvent.mouseDown(cell(), { button: 0 })).toBe(true);
  });

  it("keeps a right-click from focusing it, so the grid's menu opens", () => {
    expect(fireEvent.mouseDown(cell(), { button: 2 })).toBe(false);
  });

  it("keeps a middle click from focusing it", () => {
    expect(fireEvent.mouseDown(cell(), { button: 1 })).toBe(false);
  });

  it.each(["shiftKey", "ctrlKey", "metaKey"])(
    "keeps a %s click for range selection",
    (key) => {
      expect(fireEvent.mouseDown(cell(), { button: 0, [key]: true })).toBe(
        false,
      );
    },
  );
});

it("still opens the dropdown when the cell is focused", () => {
  const cell = select();
  fireEvent.focus(cell);
  // The real Radix trigger replaces the span, open.
  // (Hidden from the accessibility tree by the open list, as Radix does.)
  expect(screen.getByRole("combobox", { hidden: true })).toHaveAttribute(
    "aria-expanded",
    "true",
  );
});

describe("CbsIdCell", () => {
  const id = (value: string) => {
    const { container } = render(<CbsIdCell getValue={() => value} />);
    return container.textContent;
  };

  it("is blank on a new row, before a Name is chosen", () => {
    expect(id("__fe-blank-6")).toBe("");
    // A saved row with no code yet, as the server sends it back.
    expect(id("__fe-blank-loaded-412")).toBe("");
  });

  it("shows the CBS code once one is chosen", () => {
    expect(id("052-15-1000-00-L")).toBe("052-15-1000-00-L");
  });

  it("can't be typed in", () => {
    render(<CbsIdCell getValue={() => "052-15-1000-00-L"} />);
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("every ID column", () => {
  it("hides placeholder ids and can't be typed in", async () => {
    const piping = await import("~/components/Piping/columns");
    const sets = {
      "take-off (piping)": piping.takeOffColumns,
      "craft labor": piping.fieldEstimateColumns,
      "support labor": piping.supportLaborColumns,
    };
    for (const [name, cols] of Object.entries(sets)) {
      const idCol = cols.find(
        (c) => (c as { accessorKey?: string }).accessorKey === "id",
      );
      expect(idCol?.cell, name).toBe(CbsIdCell);
    }
  });
});
