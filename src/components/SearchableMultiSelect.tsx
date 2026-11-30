import React from "react";
import { Check, X } from "lucide-react";
import {
  SearchDropdown,
  SearchDropdownFooter,
  useSearchDropdown,
  type SearchableSelectOption,
} from "~/components/SearchDropdown";

/**
 * Searchable dropdown allowing multiple selections. Selected values render as
 * removable chips below the control. The list stays open as you toggle
 * items; it closes on an outside click or Escape. Placement, the popover and
 * search are `SearchDropdown`'s.
 */
export function SearchableMultiSelect({
  values,
  options,
  placeholder = "-- Select --",
  onChange,
  onSearchChange,
  loading = false,
}: {
  values: string[];
  options: SearchableSelectOption[];
  placeholder?: string;
  onChange: (values: string[]) => void;
  /** When provided, the parent owns search: the term is reported here (the
   *  parent fetches matching `options`) and client-side filtering is skipped,
   *  since `options` are already the server-filtered results. */
  onSearchChange?: (query: string) => void;
  /** Show a "Searching…" hint while the parent's fetch is in flight. */
  loading?: boolean;
}) {
  const { open, setOpen, search, setSearch, visible, hiddenCount } =
    useSearchDropdown(options, onSearchChange);

  const selectedSet = React.useMemo(() => new Set(values), [values]);

  function toggle(value: string) {
    onChange(
      selectedSet.has(value)
        ? values.filter((v) => v !== value)
        : [...values, value],
    );
  }

  return (
    <div>
      <SearchDropdown
        open={open}
        onOpenChange={setOpen}
        search={search}
        onSearch={setSearch}
        muted={values.length === 0}
        label={values.length ? `${values.length} selected` : placeholder}
      >
        {visible.map((opt) => {
          const checked = selectedSet.has(opt.value);
          return (
            <li key={opt.value}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => toggle(opt.value)}
                className={`flex w-full items-center gap-2 cursor-pointer px-2 py-1 text-left text-sm hover:bg-slate-100 ${
                  checked ? "bg-slate-50" : ""
                }`}
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded border border-slate-300">
                  {checked && <Check size={12} className="text-slate-700" />}
                </span>
                <span className="truncate">{opt.label}</span>
              </button>
            </li>
          );
        })}
        <SearchDropdownFooter
          empty={visible.length === 0}
          loading={loading}
          hiddenCount={hiddenCount}
        />
      </SearchDropdown>

      {values.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {values.map((value) => (
            <span
              key={value}
              className="inline-flex items-center gap-1 rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700"
            >
              {value}
              <button
                type="button"
                onClick={() => toggle(value)}
                aria-label={`Remove ${value}`}
                className="text-slate-400 hover:text-red-600"
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
