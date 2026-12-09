import { Loader2 } from "lucide-react";
import { versionLabel } from "~/lib/versions";
import type { EstimateVersionOption } from "~/utils/versions";

/**
 * A labeled estimate-version dropdown for a page's own controls — "Compare
 * to" on the CBS Summary, "Figures from" on Setup — with the picked version's
 * load state beside it. Unlike the header's `VersionSelect` it creates and
 * manages nothing; it only picks.
 */
export function VersionPicker({
  label,
  versions,
  value,
  onChange,
  noneLabel,
  loading = false,
  failed = false,
}: {
  label: string;
  versions: readonly EstimateVersionOption[];
  value: number | null;
  onChange: (id: number | null) => void;
  /** Offer picking no version, under this name. Omit to require one. */
  noneLabel?: string;
  loading?: boolean;
  failed?: boolean;
}) {
  return (
    <label className="flex items-center gap-2 text-xs text-slate-600">
      {label}
      <select
        aria-label={label}
        value={value ?? ""}
        onChange={(e) =>
          onChange(e.target.value ? Number(e.target.value) : null)
        }
        className="h-8 rounded-md border border-input bg-white px-2 text-sm"
      >
        {(noneLabel !== undefined || value === null) && (
          <option value="">{noneLabel ?? "Choose a version…"}</option>
        )}
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            {versionLabel(v)}
          </option>
        ))}
      </select>
      {loading && <Loader2 size={14} className="animate-spin text-slate-400" />}
      {failed && (
        <span className="text-red-600">Failed to load that version.</span>
      )}
    </label>
  );
}
