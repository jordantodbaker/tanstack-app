import { describe, expect, it } from "vitest";
import { defaultCompareVersion, versionLabel } from "./versions";
import type { EstimateVersionOption } from "~/utils/versions";

const v = (
  id: number,
  versionNumber: number,
  parentVersionId: number | null = null,
): EstimateVersionOption => ({
  id,
  versionNumber,
  name: "",
  description: "",
  parentVersionId,
  createdAt: "2026-01-01T00:00:00.000Z",
  ratesFrozenAt: null,
});

describe("defaultCompareVersion", () => {
  it("prefers the version this one was copied from", () => {
    const list = [v(10, 1), v(11, 2), v(12, 3, 10)];
    expect(defaultCompareVersion(list, 12)).toBe(10);
  });
  it("falls back to the version numbered just before", () => {
    const list = [v(10, 1), v(11, 2), v(12, 3)];
    expect(defaultCompareVersion(list, 12)).toBe(11);
  });
  it("ignores a parent that was deleted", () => {
    const list = [v(11, 2), v(12, 3, 10)];
    expect(defaultCompareVersion(list, 12)).toBe(11);
  });
  it("has nothing to compare a first version to", () => {
    expect(defaultCompareVersion([v(10, 1), v(11, 2)], 10)).toBeNull();
  });
});

describe("versionLabel", () => {
  it("adds the name when there is one", () => {
    expect(versionLabel(v(1, 3))).toBe("v3");
    expect(versionLabel({ ...v(1, 3), name: "as-bid" })).toBe("v3 — as-bid");
    expect(versionLabel({ ...v(1, 3), name: "  " })).toBe("v3");
  });
});
