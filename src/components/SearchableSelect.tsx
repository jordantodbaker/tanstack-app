import {
  SearchDropdown,
  SearchDropdownFooter,
  useSearchDropdown,
  type SearchableSelectOption,
} from "~/components/SearchDropdown";

export type { SearchableSelectOption };

/**
 * Searchable single-select. Used in take-off grid cells (Name, steel Task
 * Code, piping pickers) and, through `CbsSelect`, in dialogs. Placement, the
 * popover and search are `SearchDropdown`'s.
 */
export function SearchableSelect({
  value,
  options,
  placeholder = "-- Select --",
  onSelect,
  onSearchChange,
  loading = false,
}: {
  value: string;
  options: SearchableSelectOption[];
  placeholder?: string;
  onSelect: (value: string) => void;
  /** When provided, the parent owns search: the term is reported here (the
   *  parent fetches matching `options`) and client-side filtering is skipped. */
  onSearchChange?: (query: string) => void;
  /** Show a "Searching…" hint while the parent's fetch is in flight. */
  loading?: boolean;
}) {
  const { open, setOpen, search, setSearch, filtered, visible, hiddenCount } =
    useSearchDropdown(options, onSearchChange);

  function apply(next: string) {
    onSelect(next);
    setOpen(false);
  }

  const selected = options.find((o) => o.value === value);

  return (
    <SearchDropdown
      open={open}
      onOpenChange={setOpen}
      search={search}
      onSearch={setSearch}
      muted={!value}
      // Fall back to the raw value when the selected option isn't in the
      // current (possibly server-paged) options, so a saved code still shows
      // instead of reverting to the placeholder.
      label={
        selected
          ? (selected.shortLabel ?? selected.label)
          : value
            ? value
            : placeholder
      }
    >
      <li>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => apply("")}
          className="block w-full cursor-pointer px-2 py-1 text-left text-sm text-slate-400 hover:bg-slate-100"
        >
          {placeholder}
        </button>
      </li>
      {visible.map((opt) => (
        <li key={opt.value}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => apply(opt.value)}
            className={`block w-full cursor-pointer px-2 py-1 text-left text-sm hover:bg-slate-100 ${
              opt.value === value ? "bg-slate-50 font-medium" : ""
            }`}
          >
            {opt.label}
          </button>
        </li>
      ))}
      <SearchDropdownFooter
        empty={filtered.length === 0}
        loading={loading}
        hiddenCount={hiddenCount}
      />
    </SearchDropdown>
  );
}
