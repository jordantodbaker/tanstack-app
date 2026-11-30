import { SearchableMultiSelect } from "~/components/SearchableMultiSelect";
import { useCbsCodeSearch } from "~/components/CbsSelect";

/**
 * CBS-code multi-select used by every entity dialog (Affected CBS Codes).
 * Searches the catalog server-side (`useCbsCodeSearch`). Selected codes show
 * as chips from their raw value, so they persist even when not in the
 * current result page.
 */
export function CbsMultiSelect({
  values,
  onChange,
  placeholder = "Search CBS items…",
}: {
  values: string[];
  onChange: (values: string[]) => void;
  placeholder?: string;
}) {
  const search = useCbsCodeSearch();
  return (
    <SearchableMultiSelect
      values={values}
      placeholder={placeholder}
      onChange={onChange}
      {...search}
    />
  );
}
