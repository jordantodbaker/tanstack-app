import * as React from "react";

/**
 * `value`, held back until it has stopped changing for `ms`. For a search box
 * feeding a query, so each keystroke doesn't fire a fetch.
 */
export function useDebouncedValue<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return debounced;
}
