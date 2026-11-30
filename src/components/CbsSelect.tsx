import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { cbsCodeSearchQueryOptions } from "~/utils/cbs";
import { useDebouncedValue } from "~/lib/use-debounced-value";
import {
  SearchableSelect,
  type SearchableSelectOption,
} from "~/components/SearchableSelect";

/**
 * The server-side CBS code search both pickers run: the catalog a small page
 * at a time instead of all ~13k codes up front, so opening a dialog stays
 * cheap. Hand `onSearchChange` to the select; it reports each term, and the
 * query follows a quarter second behind the typing.
 */
export function useCbsCodeSearch(): {
  options: SearchableSelectOption[];
  onSearchChange: (query: string) => void;
  loading: boolean;
} {
  const [query, setQuery] = React.useState("");
  const debouncedQuery = useDebouncedValue(query, 250);
  const { data = [], isFetching } = useQuery(
    cbsCodeSearchQueryOptions(debouncedQuery),
  );
  const options = React.useMemo(
    () =>
      data.map((c) => ({
        value: c.displayCode,
        label: c.name ? `${c.displayCode} — ${c.name}` : c.displayCode,
        searchText: `${c.displayCode} ${c.name ?? ""}`.toLowerCase(),
      })),
    [data],
  );
  return { options, onSearchChange: setQuery, loading: isFetching };
}

/**
 * Single-select CBS-code picker (e.g. a CVR cost-buildup line). The selected
 * code falls back to showing its raw value when it isn't in the current
 * result page (see SearchableSelect), so saved codes still display.
 */
export function CbsSelect({
  value,
  onSelect,
  placeholder = "— CBS item —",
}: {
  value: string;
  onSelect: (value: string) => void;
  placeholder?: string;
}) {
  const search = useCbsCodeSearch();
  return (
    <SearchableSelect
      value={value}
      placeholder={placeholder}
      onSelect={onSelect}
      {...search}
    />
  );
}
