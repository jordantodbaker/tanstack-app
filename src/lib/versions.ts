import type { EstimateVersionOption } from "~/utils/versions";

/**
 * Estimate-version helpers with no React and no server code, shared by the
 * version picker and the pages that compare versions.
 */

/** Display label for a version: "v3" or "v3 — as-bid". */
export function versionLabel(v: EstimateVersionOption): string {
  return v.name.trim()
    ? `${versionShortLabel(v)} — ${v.name}`
    : versionShortLabel(v);
}

/** Just the number: "v3" — for tight spots like "+$4M vs v2". */
export function versionShortLabel(
  v: Pick<EstimateVersionOption, "versionNumber">,
): string {
  return `v${v.versionNumber}`;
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
