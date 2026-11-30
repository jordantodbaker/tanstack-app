import { describe, expect, it } from "vitest";
import { gridBannerSegments } from "./header";

const GROUPS = [
  { label: "Reference", columnIds: ["area", "phase", "drawing"] },
  { label: "Labor Adjustments", columnIds: ["feet", "effic"] },
  // A toggle chip only: no band.
  { label: "Labor & Cost", banner: false, columnIds: ["hours", "cost"] },
];

describe("gridBannerSegments", () => {
  it("coalesces a group's neighbouring columns into one band", () => {
    const segs = gridBannerSegments(
      GROUPS,
      ["name", "area", "phase", "drawing", "feet", "effic", "hours", "cost"],
      0,
    );
    expect(segs).toEqual([
      { label: "", startIndex: 0, span: 1, frozen: false },
      { label: "Reference", startIndex: 1, span: 3, frozen: false },
      { label: "Labor Adjustments", startIndex: 4, span: 2, frozen: false },
      // Chip-only columns read as ungrouped.
      { label: "", startIndex: 6, span: 2, frozen: false },
    ]);
  });

  it("keeps frozen columns one band each, so each can stick on its own", () => {
    const segs = gridBannerSegments(GROUPS, ["id", "name", "area"], 2);
    expect(segs).toEqual([
      { label: "", startIndex: 0, span: 1, frozen: true },
      { label: "", startIndex: 1, span: 1, frozen: true },
      { label: "Reference", startIndex: 2, span: 1, frozen: false },
    ]);
  });

  it("follows the visible columns: a hidden group leaves no band", () => {
    const segs = gridBannerSegments(GROUPS, ["name", "feet", "effic"], 0);
    expect(segs?.map((s) => s.label)).toEqual(["", "Labor Adjustments"]);
  });

  it("is null with no groups, or only chip groups", () => {
    expect(gridBannerSegments(undefined, ["name"], 0)).toBeNull();
    expect(gridBannerSegments([], ["name"], 0)).toBeNull();
    expect(gridBannerSegments([GROUPS[2]], ["hours"], 0)).toBeNull();
  });
});
