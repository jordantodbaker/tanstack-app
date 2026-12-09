export function formatMoney(n: number): string {
  return n.toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatCompact(n: number): string {
  if (n === 0) return "$0";
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${formatMoney(n)}`;
}

/**
 * Standard currency display: "$0" for zero / NaN / Infinity, "$X,XXX.XX" for
 * positives, "-$X,XXX.XX" for negatives (sign before the dollar, not before
 * the digits). Shared across the Summary / Reporting / Dashboard surfaces so
 * negative money formats consistently — earlier each file had its own
 * variant and one of them produced "$-100.00" with the sign in the middle.
 */
export function formatCurrency(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "$0";
  const abs = Math.abs(n);
  const sign = n < 0 ? "-" : "";
  return `${sign}$${formatMoney(abs)}`;
}

/**
 * Currency with an explicit sign for non-zero values: "+$X,XXX.XX" for
 * positive, "-$X,XXX.XX" for negative, "$0" for zero. Use for variance
 * displays where the direction is the whole point.
 */
export function formatSignedCurrency(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "$0";
  if (n > 0) return `+${formatCurrency(n)}`;
  return formatCurrency(n);
}

/**
 * A plain quantity — hours, headcount, a grid statistic — with thousands
 * separators and at most `maxDigits` decimals: 1234.56 → "1,234.6" at 1.
 */
export function formatNumber(n: number, maxDigits = 0): string {
  return n.toLocaleString("en-US", { maximumFractionDigits: maxDigits });
}

/** As `formatNumber`, with "+" on positives: "+1,234.5", "-3", "0". */
export function formatSignedNumber(n: number, maxDigits = 0): string {
  return `${n > 0 ? "+" : ""}${formatNumber(n, maxDigits)}`;
}

/**
 * Whole-dollar currency for dense tables, where cents are noise: "$1,235",
 * "-$40", and "$0" for zero / NaN / Infinity — the sign placed as
 * `formatCurrency` places it.
 */
export function formatWholeCurrency(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "$0";
  return `${n < 0 ? "-" : ""}$${formatNumber(Math.abs(n))}`;
}

/** As `formatWholeCurrency`, with "+" on positives — for Δ columns. */
export function formatSignedWholeCurrency(n: number): string {
  if (!Number.isFinite(n) || n === 0) return "$0";
  return `${n > 0 ? "+" : ""}${formatWholeCurrency(n)}`;
}

/**
 * A value that is already a percentage: 12.345 → "12.3%". Non-finite → "—".
 */
export function formatPercent(pct: number, digits = 1): string {
  if (!Number.isFinite(pct)) return "—";
  return `${pct.toFixed(digits)}%`;
}

/** As `formatPercent`, with "+" on zero and up: "+12.3%", "-4.0%". */
export function formatSignedPercent(pct: number, digits = 1): string {
  if (!Number.isFinite(pct)) return "—";
  return `${pct >= 0 ? "+" : ""}${formatPercent(pct, digits)}`;
}

/** `part` as a share of `whole`: "25.0%"; "0.0%" when the whole is 0. */
export function formatShare(part: number, whole: number, digits = 1): string {
  return formatPercent(whole > 0 ? (part / whole) * 100 : 0, digits);
}

/**
 * Performance index / ratio formatter. Returns "—" for nulls and non-finite
 * values (typically when a divisor is zero, e.g. CPI when AC = 0).
 */
export function formatRatio(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return "—";
  return n.toFixed(2);
}

/**
 * Semantic tone — three-way "good / neutral / bad" classifier that callers
 * map to whatever CSS shade fits the surface (some places use slate-800 for
 * neutral, others slate-500). Keeping the semantic decision here and the CSS
 * mapping at the call site avoids forcing every consumer onto identical
 * shades while still centralizing the "what does this number mean" rule.
 */
export type SemanticTone = "slate" | "green" | "red";

/**
 * Cost-variance tone: positive (under budget / favorable) is green; negative
 * (over budget / unfavorable) is red; zero or non-finite is neutral. Use for
 * CV, SV, VAC and the "Δ" columns in variance views.
 */
export function cvTone(n: number): SemanticTone {
  if (!Number.isFinite(n) || n === 0) return "slate";
  return n > 0 ? "green" : "red";
}

/**
 * Performance-index tone: ≥ 1 is green (on or ahead of plan), < 1 is red,
 * null / non-finite is neutral. Use for CPI and SPI.
 */
export function indexTone(n: number | null): SemanticTone {
  if (n === null || !Number.isFinite(n)) return "slate";
  return n >= 1 ? "green" : "red";
}
