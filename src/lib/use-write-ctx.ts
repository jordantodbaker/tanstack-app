import React from "react";
import { WRITE_CTX_KEYS, writeCtxFromMeta, type WriteCtx } from "./grid-range";

/** `writeCtxFromMeta`, rebuilt only when one of the lookups it reads changes. */
export function useWriteCtx(meta: Partial<WriteCtx> | undefined): WriteCtx {
  return React.useMemo(
    () => writeCtxFromMeta(meta),
    // Not `meta` itself, which is a new object whenever anything on it
    // changes — a row selection, say.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    WRITE_CTX_KEYS.map((k) => meta?.[k]),
  );
}
