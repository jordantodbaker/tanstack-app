// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { Table } from "@tanstack/react-table";
import { makeFefRow } from "~/lib/fef-helpers";
import type { FefRow } from "~/lib/types";
import {
  CellTooltip,
  useCellTooltip,
  type CellTooltipRenderer,
} from "./cell-tooltip";

const ROWS = [
  makeFefRow({ id: "a", role: "Mason" }),
  makeFefRow({ id: "b", role: "Welder" }),
];
const table = {
  getVisibleLeafColumns: () => [{ id: "role" }, { id: "quantity" }],
  options: { meta: {} },
} as unknown as Table<FefRow>;

function Grid({ render: say }: { render: CellTooltipRenderer }) {
  const tip = useCellTooltip(true);
  return (
    <div data-testid="pane" {...tip.handlers}>
      <table>
        <tbody>
          {ROWS.map((r, i) => (
            <tr key={r.id}>
              <td data-row={i} data-col={0}>
                {r.role}
              </td>
              <td data-row={i} data-col={1}>
                1
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <CellTooltip
        hovered={tip.hovered}
        table={table}
        rows={ROWS}
        render={say}
      />
    </div>
  );
}

const roleOnly: CellTooltipRenderer = ({ row, columnId }) =>
  columnId === "role" ? `All ${row.role}s` : null;

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const rest = (el: Element) => {
  fireEvent.mouseOver(el);
  act(() => {
    vi.advanceTimersByTime(500);
  });
};

describe("cell tooltip", () => {
  it("shows after the pointer rests, for the cell under it", () => {
    render(<Grid render={roleOnly} />);
    fireEvent.mouseOver(screen.getByText("Welder"));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("All Welders");
  });

  it("is drawn at page level, out of any frozen cell", () => {
    const { container } = render(<Grid render={roleOnly} />);
    rest(screen.getByText("Mason"));
    expect(container.contains(screen.getByRole("tooltip"))).toBe(false);
  });

  it("shows nothing where the renderer has nothing to say", () => {
    render(<Grid render={roleOnly} />);
    rest(screen.getAllByText("1")[0]);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("moving to another cell restarts the wait", () => {
    render(<Grid render={roleOnly} />);
    rest(screen.getByText("Mason"));
    fireEvent.mouseOver(screen.getByText("Welder"));
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole("tooltip")).toHaveTextContent("All Welders");
  });

  it.each([
    [
      "leaving the grid",
      () => fireEvent.mouseLeave(screen.getByTestId("pane")),
    ],
    ["a click", () => fireEvent.mouseDown(document.body)],
    ["a key", () => fireEvent.keyDown(window, { key: "ArrowDown" })],
    ["a scroll", () => fireEvent.scroll(window)],
  ])("goes away on %s", (_name, act_) => {
    render(<Grid render={roleOnly} />);
    rest(screen.getByText("Mason"));
    expect(screen.getByRole("tooltip")).toBeTruthy();
    act(() => act_());
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
