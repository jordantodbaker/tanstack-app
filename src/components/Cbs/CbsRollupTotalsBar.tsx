import {
  cbsAmountsTotal,
  cbsMoved,
  sumCbsAmounts,
  type CbsAmounts,
} from "~/lib/cbs-rollup";
import {
  formatNumber,
  formatSignedNumber,
  formatSignedWholeCurrency,
  formatWholeCurrency,
  type SemanticTone,
} from "~/lib/formatting";
import { deltaPct, estimateDeltaTone } from "~/components/Cbs/CbsRollupFigures";

/**
 * The pills above the CBS Summary tree: the estimate's (or the shown part's)
 * totals, and with a comparison, how far the total moved.
 */

const PILL_TONE: Record<SemanticTone, string> = {
  slate: "bg-slate-100 text-slate-700",
  red: "bg-red-50 text-red-700",
  green: "bg-emerald-50 text-emerald-800",
};

export type TotalsBarBaseline = {
  shown: CbsAmounts;
  extra: CbsAmounts;
  label: string;
};

export function CbsRollupTotalsBar({
  shown,
  extra,
  partial,
  baseline,
}: {
  shown: CbsAmounts;
  /** In the estimate total but in no branch: uncoded and unplaceable rows. */
  extra: CbsAmounts;
  /** Part of the tree is hidden (a filter, or "changed only"). */
  partial: boolean;
  baseline: TotalsBarBaseline | null;
}) {
  // Rows outside the tree belong in the estimate's total but can't match a
  // filter, so a partial view totals only what it shows.
  const all = partial ? shown : sumCbsAmounts([shown, extra]);
  const was = baseline
    ? partial
      ? baseline.shown
      : sumCbsAmounts([baseline.shown, baseline.extra])
    : null;
  const pill = "rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-700";
  const nowTotal = cbsAmountsTotal(all);
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      <span className={`${pill} font-semibold`}>
        {partial ? "Shown" : "Estimate"} total {formatWholeCurrency(nowTotal)}
      </span>
      {was && baseline && (
        <CompareTotalPill
          now={nowTotal}
          was={cbsAmountsTotal(was)}
          dHours={all.laborHours - was.laborHours}
          label={baseline.label}
        />
      )}
      <span className={pill}>Labor {formatWholeCurrency(all.labor)}</span>
      <span className={pill}>Material {formatWholeCurrency(all.material)}</span>
      {all.equipment !== 0 && (
        <span className={pill}>
          Equipment {formatWholeCurrency(all.equipment)}
        </span>
      )}
      {all.subcontract !== 0 && (
        <span className={pill}>Sub {formatWholeCurrency(all.subcontract)}</span>
      )}
      <span className={pill}>{formatNumber(all.laborHours, 1)} hours</span>
      <span className={pill}>
        {all.rows.toLocaleString()} estimate row{all.rows === 1 ? "" : "s"}
      </span>
    </div>
  );
}

function CompareTotalPill({
  now,
  was,
  dHours,
  label,
}: {
  now: number;
  was: number;
  dHours: number;
  label: string;
}) {
  const d = now - was;
  return (
    <span
      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${PILL_TONE[estimateDeltaTone(d)]}`}
      title={`${label}: ${formatWholeCurrency(was)}`}
    >
      {cbsMoved(d) ? (
        <>
          {formatSignedWholeCurrency(d)}
          {was !== 0 && ` (${deltaPct(now, was)})`}
          {cbsMoved(dHours) && `, ${formatSignedNumber(dHours, 1)} h`} vs{" "}
          {label}
        </>
      ) : (
        <>No change vs {label}</>
      )}
    </span>
  );
}
