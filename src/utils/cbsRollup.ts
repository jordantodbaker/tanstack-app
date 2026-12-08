import { queryOptions } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { prisma } from "../server/db";
import { requireVersionAccess } from "./users.server";
import { cbsTreeRowSelect, type CbsWireRow } from "./cbs";
import { cbsAncestorCodes, withCbsLevels } from "../lib/cbs-tree";
import {
  accumulateCbsAmounts,
  cbsRollupItems,
  isPlaceableCbsCode,
  type CbsAmounts,
  type CbsRollupItem,
} from "../lib/cbs-rollup";
import { qk } from "../lib/query-keys";
import { parseIdScalar } from "../lib/validators";

/**
 * CBS Summary: one estimate version's figures by cost code, plus the catalog
 * rows needed to hang them in the CBS tree. The roll-up itself happens in the
 * browser (`~/lib/cbs-rollup`) so filtering can re-total what is shown.
 */

type CbsRollupWire = {
  /** Catalog rows booked to, and their ancestors. */
  catalog: CbsWireRow[];
  byCode: Record<string, CbsAmounts>;
  uncoded: CbsAmounts;
};

export type CbsRollupData = {
  items: CbsRollupItem[];
  byCode: Record<string, CbsAmounts>;
  /** Rows with no CBS code at all. */
  uncoded: CbsAmounts;
  /** Booked codes not shaped like a display code, so the tree cannot place them. */
  unplaced: string[];
};

/**
 * Plain loader; module-private so the client build strips it with the prisma
 * import (see the note on `loadProjectTotals`).
 */
async function loadCbsRollup(versionId: number): Promise<CbsRollupWire> {
  const rows = await prisma.fefRow.findMany({
    where: { versionId },
    select: {
      cbsCode: true,
      section: true,
      quantity: true,
      laborHours: true,
      laborRate: true,
      materialCost: true,
      unit: true,
    },
  });
  const { byCode, uncoded } = accumulateCbsAmounts(rows);

  const wanted = new Set<string>();
  for (const code of Object.keys(byCode)) {
    wanted.add(code);
    if (isPlaceableCbsCode(code)) {
      for (const a of cbsAncestorCodes(code)) wanted.add(a);
    }
  }
  const catalog =
    wanted.size === 0
      ? []
      : await prisma.cbsItem.findMany({
          // Any status: a retired code the estimate still books to must
          // still total, and its ancestors are structure either way.
          where: { displayCode: { in: [...wanted] } },
          orderBy: { id: "asc" },
          select: cbsTreeRowSelect,
        });
  return { catalog, byCode, uncoded };
}

export const fetchCbsRollup = createServerFn({ method: "GET" })
  .inputValidator(parseIdScalar)
  .handler(async ({ data: versionId }): Promise<CbsRollupWire> => {
    await requireVersionAccess(versionId);
    return loadCbsRollup(versionId);
  });

export const cbsRollupQueryOptions = (versionId: number | null) =>
  queryOptions({
    // Nested under the version's totals key, so every save that refreshes
    // the Summary (an exact-prefix invalidation) refreshes this too.
    queryKey: qk.cbsRollup(versionId),
    queryFn: async (): Promise<CbsRollupData> => {
      if (versionId === null) {
        return {
          items: [],
          byCode: {},
          uncoded: accumulateCbsAmounts([]).uncoded,
          unplaced: [],
        };
      }
      const wire = await fetchCbsRollup({ data: versionId });
      const { items, unplaced } = cbsRollupItems(
        wire.catalog.map(withCbsLevels),
        Object.keys(wire.byCode),
      );
      return { items, byCode: wire.byCode, uncoded: wire.uncoded, unplaced };
    },
    enabled: versionId !== null,
    staleTime: Infinity,
  });
