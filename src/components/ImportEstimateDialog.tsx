import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileUp } from "lucide-react";
import { MutationDialog } from "~/components/MutationDialog";
import { Button } from "~/components/ui/button";
import {
  IMPORT_FIELDS,
  findHeaderRow,
  guessFields,
  importCodeKey,
  parseCsvGrid,
  planImport,
  readImportLines,
  type ImportField,
  type ImportPlan,
  type SkippedLine,
} from "~/lib/estimate-import";
import { cbsMoved } from "~/lib/cbs-rollup";
import { formatNumber, formatWholeCurrency } from "~/lib/formatting";
import { qk } from "~/lib/query-keys";
import { useXlsxExport } from "~/lib/use-xlsx-export";
import {
  MAX_IMPORT_BYTES,
  downloadSampleEstimate,
  fetchImportCatalog,
  importEstimate,
  readImportWorkbook,
  type ImportResult,
} from "~/utils/estimateImport";
import {
  allowedFefCbsItemIdsQueryOptions,
  rolledUpCbsItemIdsQueryOptions,
} from "~/utils/setup";
import { versionsQueryOptions } from "~/utils/versions";

/**
 * Import an estimate exported from HeavyBid. Pick a file, check what each
 * column was taken for, read the totals against HeavyBid, import. Nothing is
 * saved until the last step.
 */

type Sheet = { name: string; grid: string[][] };
type LoadedFile = { name: string; sheets: Sheet[] };

/** How the open sheet is being read; starts as a guess, editable. */
type Reading = { sheet: number; headerRow: number; fields: ImportField[] };

function guessReading(sheets: Sheet[], sheet: number): Reading {
  const grid = sheets[sheet].grid;
  const headerRow = findHeaderRow(grid);
  return { sheet, headerRow, fields: guessFields(grid[headerRow] ?? []) };
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read that file."));
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.readAsDataURL(file);
  });
}

async function loadFile(file: File): Promise<LoadedFile> {
  if (file.size > MAX_IMPORT_BYTES) {
    throw new Error("That file is over 3 MB. Export fewer columns, or a CSV.");
  }
  const ext = file.name.split(".").pop()?.toLowerCase();
  let sheets: Sheet[];
  if (ext === "csv") {
    sheets = [{ name: file.name, grid: parseCsvGrid(await file.text()) }];
  } else if (ext === "xlsx") {
    sheets = await readImportWorkbook({
      data: { base64: await toBase64(file) },
    });
  } else {
    throw new Error(
      "Choose an .xlsx or .csv file. Save an .xls as .xlsx first.",
    );
  }
  if (!sheets.some((s) => s.grid.length > 0)) {
    throw new Error("That file has no rows.");
  }
  return { name: file.name.replace(/\.[^.]+$/, ""), sheets };
}

const REASONS: Record<SkippedLine["reason"], string> = {
  "no-code": "No cost code",
  "unknown-code": "Code not in the CBS",
  "labor-without-hours": "Labor $ with no hours (labor only)",
};

export function ImportEstimateDialog({
  projectId,
  onImported,
}: {
  projectId: number;
  /** After the save, with the caches the page reads already refreshed. */
  onImported: (result: ImportResult) => void;
}) {
  const queryClient = useQueryClient();
  const [open, setOpen] = React.useState(false);
  const [file, setFile] = React.useState<LoadedFile | null>(null);
  const [reading, setReading] = React.useState<Reading | null>(null);
  const [accepted, setAccepted] = React.useState(false);

  const sample = useXlsxExport(() => downloadSampleEstimate(), {
    export: "sample estimate",
  });

  const load = useMutation({
    mutationFn: loadFile,
    onSuccess: (loaded) => {
      setFile(loaded);
      // The first sheet whose headings name a cost code, else the first.
      const readings = loaded.sheets.map((_, i) =>
        guessReading(loaded.sheets, i),
      );
      setReading(
        readings.find((r) => r.fields.includes("code")) ?? readings[0],
      );
      setAccepted(false);
    },
  });

  const grid = file && reading ? file.sheets[reading.sheet].grid : null;
  const lines = React.useMemo(
    () =>
      grid && reading
        ? readImportLines(grid, reading.headerRow, reading.fields)
        : [],
    [grid, reading],
  );
  const codes = React.useMemo(
    () => [...new Set(lines.map((l) => importCodeKey(l.code)))].sort(),
    [lines],
  );
  const catalog = useQuery({
    queryKey: ["importCatalog", codes],
    queryFn: () => fetchImportCatalog({ data: codes }),
    enabled: open && codes.length > 0,
    staleTime: 60_000,
  });
  const plan = React.useMemo(
    () => (catalog.data ? planImport(lines, catalog.data) : null),
    [lines, catalog.data],
  );

  const save = useMutation({
    mutationFn: () =>
      importEstimate({ data: { projectId, name: file?.name ?? "", lines } }),
    onSuccess: async (result) => {
      const { versionId } = result;
      // A filled-in v1 may have been read as empty; drop those copies rather
      // than let an open sheet start from a blank.
      queryClient.removeQueries({ queryKey: ["fefRows", versionId] });
      await Promise.all(
        [
          versionsQueryOptions(projectId).queryKey,
          allowedFefCbsItemIdsQueryOptions(projectId).queryKey,
          rolledUpCbsItemIdsQueryOptions(projectId).queryKey,
          qk.setup.allowedCbsL1Codes(projectId),
          qk.cbs.itemsByL1FilteredAll(),
          qk.cbs.projectCostCodes(projectId),
          qk.projectFefRowTotals(versionId),
          qk.invalidByDiscipline(versionId),
          qk.dashboardSummary(projectId),
          qk.reporting.budgetReconciliationAll(projectId),
        ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
      setOpen(false);
      onImported(result);
    },
  });

  // Any change to how the file is read changes what is left out.
  const read = (next: Reading) => {
    setReading(next);
    setAccepted(false);
  };
  const onOpenChange = (next: boolean) => {
    if (!next && save.isPending) return;
    setOpen(next);
    if (next) {
      setFile(null);
      setReading(null);
      setAccepted(false);
      load.reset();
      save.reset();
    }
  };

  const leftOut =
    plan?.skipped.some((s) => s.amount !== 0 || s.hours !== 0) ?? false;
  const hasCode = reading?.fields.includes("code") ?? false;

  return (
    <MutationDialog
      open={open}
      onOpenChange={onOpenChange}
      trigger={
        <Button variant="outline" size="sm">
          <FileUp className="size-4" /> Import estimate
        </Button>
      }
      title="Import estimate from HeavyBid"
      description="An .xlsx or .csv with a cost code on each line. A new project's empty v1 takes the rows; otherwise they become a new version, and existing versions are left alone."
      className="max-h-[90vh] overflow-y-auto sm:max-w-4xl"
      onConfirm={() => save.mutate()}
      pending={save.isPending}
      error={load.error ?? catalog.error ?? save.error}
      errorFallback="The import failed. Nothing was saved."
      confirmLabel={
        plan && plan.rows.length > 0
          ? `Import ${plan.rows.length.toLocaleString()} rows`
          : "Import"
      }
      pendingLabel="Importing…"
      confirmDisabled={
        !plan || plan.rows.length === 0 || (leftOut && !accepted)
      }
    >
      <input
        type="file"
        aria-label="Estimate file"
        accept=".xlsx,.csv"
        disabled={load.isPending || save.isPending}
        className="block text-sm"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (!picked) return;
          setFile(null);
          setReading(null);
          save.reset();
          load.mutate(picked);
        }}
      />
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={sample.start}
          disabled={sample.busy}
        >
          <Download className="size-4" />
          {sample.busy ? "Preparing…" : "Download sample"}
        </Button>
        {sample.failed ? (
          <span role="alert" className="text-red-600">
            The sample could not be downloaded.
          </span>
        ) : (
          <span>A made-up estimate to try the import with.</span>
        )}
      </div>
      {load.isPending && <p className="text-sm">Reading the file…</p>}

      {file && reading && grid && (
        <>
          <ColumnMapping
            file={file}
            reading={reading}
            grid={grid}
            onChange={read}
          />
          {!hasCode ? (
            <p className="text-sm text-amber-800">
              Choose which column holds the cost code.
            </p>
          ) : lines.length === 0 ? (
            <p className="text-sm text-amber-800">
              No line has any figures. Check the heading row and the columns.
            </p>
          ) : plan ? (
            <PlanSummary plan={plan} />
          ) : (
            !catalog.isError && (
              <p className="text-sm">Checking codes against the CBS…</p>
            )
          )}
          {leftOut && (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
              />
              Import without the lines listed above
            </label>
          )}
        </>
      )}
    </MutationDialog>
  );
}

function ColumnMapping({
  file,
  reading,
  grid,
  onChange,
}: {
  file: LoadedFile;
  reading: Reading;
  grid: string[][];
  onChange: (next: Reading) => void;
}) {
  const headers = grid[reading.headerRow] ?? [];
  const width = Math.max(
    headers.length,
    ...grid
      .slice(reading.headerRow + 1, reading.headerRow + 51)
      .map((r) => r.length),
  );
  // A column with nothing in it isn't worth asking about.
  const columns = Array.from({ length: width }, (_, c) => ({
    c,
    header: headers[c] ?? "",
    sample: grid.slice(reading.headerRow + 1).find((r) => r[c])?.[c] ?? "",
  })).filter((col) => col.header !== "" || col.sample !== "");

  return (
    <fieldset className="rounded-lg border border-slate-200 p-3">
      <legend className="px-1 text-xs font-semibold text-slate-600">
        What each column holds
      </legend>
      <div className="mb-2 flex flex-wrap items-center gap-4 text-xs">
        {file.sheets.length > 1 && (
          <label className="flex items-center gap-1.5">
            Sheet
            <select
              value={reading.sheet}
              onChange={(e) =>
                onChange(guessReading(file.sheets, Number(e.target.value)))
              }
              className="rounded border border-slate-300 px-1 py-0.5"
            >
              {file.sheets.map((s, i) => (
                <option key={i} value={i}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="flex items-center gap-1.5">
          Headings are on row
          <input
            type="number"
            min={1}
            max={grid.length}
            value={reading.headerRow + 1}
            onChange={(e) => {
              const row = Number(e.target.value) - 1;
              if (!Number.isInteger(row) || !grid[row]) return;
              onChange({
                ...reading,
                headerRow: row,
                fields: guessFields(grid[row]),
              });
            }}
            className="w-16 rounded border border-slate-300 px-1 py-0.5"
          />
        </label>
      </div>
      <div className="grid max-h-56 grid-cols-1 gap-x-6 gap-y-1 overflow-y-auto sm:grid-cols-2">
        {columns.map(({ c, header, sample }) => {
          const label = header || `Column ${c + 1}`;
          const field = reading.fields[c] ?? "ignore";
          return (
            <label key={c} className="flex items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate" title={sample}>
                <span className="font-medium">{label}</span>{" "}
                <span className="text-slate-400">{sample}</span>
              </span>
              <select
                aria-label={`${label} holds`}
                value={field}
                onChange={(e) => {
                  const fields = Array.from(
                    { length: width },
                    (_, i) => reading.fields[i] ?? "ignore",
                  );
                  fields[c] = e.target.value as ImportField;
                  onChange({ ...reading, fields });
                }}
                className={`w-40 rounded border border-slate-300 px-1 py-0.5 ${
                  field === "ignore" ? "text-slate-400" : ""
                }`}
              >
                {IMPORT_FIELDS.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

const LISTED = 100;

function PlanSummary({ plan }: { plan: ImportPlan }) {
  const { totals, skipped } = plan;
  const skippedCost = skipped.reduce((n, s) => n + s.amount, 0);
  const off =
    plan.fileTotal !== null && cbsMoved(plan.fileTotal - totals.cost)
      ? plan.fileTotal - totals.cost
      : null;
  const stats: [string, string][] = [
    ["Total", formatWholeCurrency(totals.cost)],
    ["Hours", formatNumber(totals.hours, 1)],
    ["Labor", formatWholeCurrency(totals.labor)],
    ["Material", formatWholeCurrency(totals.material)],
    ["Equipment", formatWholeCurrency(totals.equipment)],
    ["Subcontract", formatWholeCurrency(totals.subcontract)],
    ["CBS codes", plan.items.length.toLocaleString()],
  ];
  const warn =
    "rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900";
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-600">
        To be imported — check these against HeavyBid
      </p>
      <dl className="flex flex-wrap gap-2">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg bg-slate-100 px-3 py-1.5">
            <dt className="text-[11px] text-slate-500">{label}</dt>
            <dd className="text-sm font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {off !== null && plan.fileTotal !== null && (
        <p className={warn}>
          The file&rsquo;s own total for these lines is{" "}
          <strong>{formatWholeCurrency(plan.fileTotal)}</strong>, which is{" "}
          {formatWholeCurrency(Math.abs(off))} {off > 0 ? "more" : "less"} than
          what would be imported. A cost column may be ignored or counted twice.
        </p>
      )}
      {plan.parentCodes.length > 0 && (
        <p className={warn}>
          These codes carry costs, and so do codes beneath them:{" "}
          <span className="font-mono">
            {plan.parentCodes.slice(0, 10).join(", ")}
            {plan.parentCodes.length > 10 &&
              ` and ${plan.parentCodes.length - 10} more`}
          </span>
          . If those lines are subtotals, the costs would be counted twice.
        </p>
      )}
      {plan.retiredCodes.length > 0 && (
        <p className={warn}>
          Retired in the CBS, so imported but not granted:{" "}
          <span className="font-mono">
            {plan.retiredCodes.slice(0, 10).join(", ")}
            {plan.retiredCodes.length > 10 &&
              ` and ${plan.retiredCodes.length - 10} more`}
          </span>
        </p>
      )}
      {skipped.length > 0 && (
        <div className={warn}>
          <p className="font-semibold">
            {skipped.length.toLocaleString()} line
            {skipped.length === 1 ? "" : "s"} not imported in full —{" "}
            {formatWholeCurrency(skippedCost)} left out. Headings and subtotals
            belong here; real costs do not.
          </p>
          <div className="mt-1 max-h-40 overflow-y-auto">
            <table className="w-full">
              <tbody>
                {skipped.slice(0, LISTED).map((s, i) => (
                  <tr key={i}>
                    <td className="pr-2">Row {s.line.row}</td>
                    <td className="pr-2 font-mono">{s.line.code}</td>
                    <td className="max-w-60 truncate pr-2">
                      {s.line.description}
                    </td>
                    <td className="pr-2">{REASONS[s.reason]}</td>
                    <td className="text-right tabular-nums">
                      {formatWholeCurrency(s.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {skipped.length > LISTED && (
              <p>and {(skipped.length - LISTED).toLocaleString()} more</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
