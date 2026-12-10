import * as React from "react";
import {
  cbsAmountsTotal,
  cbsChangeStatus,
  cbsMoved,
  describeCbsQuantity,
  type CbsAmounts,
  type CbsRollup,
} from "~/lib/cbs-rollup";
import {
  cvTone,
  formatNumber,
  formatSignedNumber,
  formatSignedPercent,
  formatSignedWholeCurrency,
  formatWholeCurrency,
  type SemanticTone,
} from "~/lib/formatting";

/**
 * The CBS Summary's figure cells — what sits at the right of each tree row,
 * for one version or for a comparison of two — and the formatting the totals
 * bar shares with them.
 */

/** Whole dollars, blank for zero so empty cells stay quiet. */
export const dollars = (n: number) => (n === 0 ? "" : formatWholeCurrency(n));
const qty = (n: number) => formatNumber(n, 2);

/** The change from `was` to `now` as a percentage of `was`; blank from zero. */
export const deltaPct = (now: number, was: number) =>
  was === 0 ? "" : formatSignedPercent(((now - was) / Math.abs(was)) * 100);

/**
 * A cost delta's tone. A higher estimate reads as bad news and a lower one as
 * good, so the sign is flipped into the variance convention `cvTone` uses.
 */
export function estimateDeltaTone(delta: number): SemanticTone {
  return cbsMoved(delta) ? cvTone(-delta) : "slate";
}

const TONE_TEXT: Record<SemanticTone, string> = {
  slate: "text-slate-400",
  red: "text-red-600",
  green: "text-emerald-700",
};

type Col = { key: string; label: string; width: string; left?: boolean };

/** Column widths, shared by the header and every row so they line up. */
export const COLS: readonly Col[] = [
  { key: "qty", label: "Qty", width: "w-24" },
  { key: "uom", label: "UOM", width: "w-16", left: true },
  { key: "hours", label: "Hours", width: "w-20" },
  { key: "labor", label: "Labor $", width: "w-24" },
  { key: "material", label: "Material $", width: "w-24" },
  { key: "equipment", label: "Equip $", width: "w-24" },
  { key: "subcontract", label: "Sub $", width: "w-24" },
  { key: "total", label: "Total $", width: "w-24" },
];

export const COMPARE_COLS: readonly Col[] = [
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

export function TrailingHeader({ cols }: { cols: readonly Col[] }) {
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
        className={cell(
          "w-16",
          "truncate text-left font-mono text-[11px] opacity-70",
        )}
        title={t}
      >
        {q.uom}
      </span>
    </>
  );
}

/**
 * A row the estimate does not book to, laid out under `COLS`: no figures,
 * and the code's own unit of measure, muted, where a booked row shows the
 * estimate's — so a catalog tree with figures still reads the code's UOM.
 */
export function CatalogUomCells({ uom }: { uom: string }) {
  return (
    <span className="flex items-center text-xs">
      <span className={cell("w-24")} />
      <span
        className={cell(
          "w-16",
          "truncate text-left font-mono text-[11px] opacity-50",
        )}
        title={uom ? `The code's UOM: ${uom}` : undefined}
      >
        {uom}
      </span>
      <span className={cell("w-20")} />
      <span className={cell("w-24")} />
      <span className={cell("w-24")} />
      <span className={cell("w-24")} />
      <span className={cell("w-24")} />
      <span className={cell("w-24")} />
    </span>
  );
}

/** One version's figures for a row. */
export function Figures({ rollup }: { rollup: CbsRollup | undefined }) {
  if (!rollup) return null;
  const { total, own } = rollup;
  // On a parent that is also booked to directly, say how much is its own.
  const ownNote =
    own && total.rows > own.rows
      ? `Booked to this code directly: ${formatWholeCurrency(cbsAmountsTotal(own))}`
      : undefined;
  return (
    <span className="flex items-center text-xs">
      <QtyCells amounts={total} />
      <span className={cell("w-20")}>
        {total.laborHours ? formatNumber(total.laborHours, 1) : ""}
      </span>
      <span className={cell("w-24")}>{dollars(total.labor)}</span>
      <span className={cell("w-24")}>{dollars(total.material)}</span>
      <span className={cell("w-24")}>{dollars(total.equipment)}</span>
      <span className={cell("w-24")}>{dollars(total.subcontract)}</span>
      <span className={cell("w-24", "font-semibold")} title={ownNote}>
        {formatWholeCurrency(cbsAmountsTotal(total))}
      </span>
    </span>
  );
}

/** A row's figures in this version and how they moved from `was`. */
export function CompareFigures({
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
  const totalTitle = `${baseLabel}: ${formatWholeCurrency(wasTotal)}`;
  const totalTone = TONE_TEXT[estimateDeltaTone(dTotal)];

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
      <span className={cell("w-20", TONE_TEXT[estimateDeltaTone(dHours)])}>
        {cbsMoved(dHours) ? formatSignedNumber(dHours, 1) : ""}
      </span>
      <span
        className={cell(
          "w-28",
          status === "removed"
            ? "text-slate-400 line-through"
            : "font-semibold",
        )}
        title={totalTitle}
      >
        {formatWholeCurrency(status === "removed" ? wasTotal : nowTotal)}
      </span>
      <span className={cell("w-28", totalTone)} title={totalTitle}>
        {cbsMoved(dTotal) ? formatSignedWholeCurrency(dTotal) : ""}
      </span>
      <span className={cell("w-20")}>
        {status === "added" ? (
          <ChangeBadge tone="sky">New</ChangeBadge>
        ) : status === "removed" ? (
          <ChangeBadge tone="slate">Removed</ChangeBadge>
        ) : (
          <span className={totalTone}>
            {cbsMoved(dTotal) ? deltaPct(nowTotal, wasTotal) : ""}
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
