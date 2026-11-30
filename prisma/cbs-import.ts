/**
 * The CBS import, apart from its command line: what would change, whose grants
 * that costs, and the write. Takes its database rather than importing one, so
 * the integration tests run it against theirs. `scripts/import-cbs.ts` is the
 * command.
 */
import type { PrismaClient } from "../src/generated/prisma/client";
import type { CbsDictionaryRow } from "../src/lib/cbs-dictionary";
import {
  CBS_IMPORT_FIELDS,
  cbsBulkUpdateSql,
  changedCbsFields,
  type CbsImportField,
} from "../src/lib/cbs-import-diff";

// Rows per bulk UPDATE. Each row is ~1 KB of JSON, so a batch stays well
// inside a single statement's comfortable size.
const CHUNK = 1000;

export type CbsImportPlan = {
  /** Rows the workbook loaded to, and rows already stored. */
  workbookRows: number;
  existing: number;
  toCreate: CbsDictionaryRow[];
  toUpdate: { row: CbsDictionaryRow; changed: string[] }[];
  unchanged: number;
  /** Cost codes the workbook no longer has. */
  toDelete: string[];
};

export async function planCbsImport(
  db: PrismaClient,
  items: CbsDictionaryRow[],
): Promise<CbsImportPlan> {
  // Guard: costCode is the upsert key and is @unique — refuse to run on data
  // that would violate it rather than fail halfway through.
  const byCost = new Map(items.map((i) => [i.costCode, i]));
  if (byCost.size !== items.length) {
    throw new Error(
      `Dictionary not loadable: ${items.length - byCost.size} duplicate costCode(s) after expansion.`,
    );
  }

  const existing = await db.cbsItem.findMany({
    select: Object.fromEntries(
      [...CBS_IMPORT_FIELDS, "costCode"].map((f) => [f, true]),
    ) as { [K in CbsImportField | "costCode"]: true },
  });
  const existingByCost = new Map(existing.map((e) => [e.costCode, e]));

  const toUpdate: CbsImportPlan["toUpdate"] = [];
  let unchanged = 0;
  for (const it of items) {
    const prior = existingByCost.get(it.costCode);
    if (!prior) continue;
    const diff = changedCbsFields(prior, it);
    if (diff) toUpdate.push({ row: it, changed: Object.keys(diff) });
    else unchanged++;
  }
  return {
    workbookRows: items.length,
    existing: existing.length,
    toCreate: items.filter((i) => !existingByCost.has(i.costCode)),
    toUpdate,
    unchanged,
    toDelete: existing
      .filter((e) => !byCost.has(e.costCode))
      .map((e) => e.costCode),
  };
}

/** Is there nothing to do? */
export function cbsImportIsCurrent(plan: CbsImportPlan): boolean {
  return (
    plan.toCreate.length + plan.toUpdate.length + plan.toDelete.length === 0
  );
}

/** What deleting the stale codes takes off each project's allow-list. */
export async function cbsGrantsRemoved(
  db: PrismaClient,
  plan: CbsImportPlan,
): Promise<{ project: string; codes: string[] }[]> {
  if (plan.toDelete.length === 0) return [];
  const stale = { costCode: { in: plan.toDelete } };
  const projects = await db.project.findMany({
    where: { allowedFefCbsItems: { some: stale } },
    orderBy: { id: "asc" },
    select: {
      name: true,
      allowedFefCbsItems: {
        where: stale,
        orderBy: { displayCode: "asc" },
        select: { displayCode: true },
      },
    },
  });
  return projects.map((p) => ({
    project: p.name,
    codes: p.allowedFefCbsItems.map((c) => c.displayCode),
  }));
}

/**
 * Write the plan. All or nothing: a failure partway — including writing the
 * record at the end — leaves the catalog and every allow-list as they were.
 * Returns the row count afterwards.
 */
export function applyCbsImport(
  db: PrismaClient,
  plan: CbsImportPlan,
  workbookModified: Date,
  log: (line: string) => void = () => {},
): Promise<number> {
  const { toCreate, toUpdate, toDelete, unchanged, workbookRows } = plan;
  return db.$transaction(
    async (tx) => {
      if (toDelete.length) {
        const del = await tx.cbsItem.deleteMany({
          where: { costCode: { in: toDelete } },
        });
        log(`Deleted ${del.count} stale CbsItems.`);
      }

      for (let i = 0; i < toCreate.length; i += 500) {
        await tx.cbsItem.createMany({ data: toCreate.slice(i, i + 500) });
      }
      if (toCreate.length) log(`Created ${toCreate.length} new CbsItems.`);

      // Update in place — keeps the row id, so allow-list join rows survive.
      // One statement per batch.
      const sql = cbsBulkUpdateSql();
      for (let i = 0; i < toUpdate.length; i += CHUNK) {
        const chunk = toUpdate
          .slice(i, i + CHUNK)
          .map(({ row }) =>
            Object.fromEntries(
              ["costCode", ...CBS_IMPORT_FIELDS].map((f) => [
                f,
                row[f as keyof CbsDictionaryRow],
              ]),
            ),
          );
        const n = await tx.$executeRawUnsafe(sql, JSON.stringify(chunk));
        if (n !== chunk.length) {
          throw new Error(
            `Bulk update wrote ${n} of ${chunk.length} rows — a costCode went missing mid-import.`,
          );
        }
        log(
          `  updated ${Math.min(i + CHUNK, toUpdate.length)}/${toUpdate.length}…`,
        );
      }
      log(
        `Updated ${toUpdate.length} changed CbsItems (${unchanged} unchanged).`,
      );

      const finalCount = await tx.cbsItem.count();
      log(`\nFinal CbsItem count: ${finalCount}`);

      // Leave a record: the Code Book reads the latest to say when the CBS
      // last changed. In the same transaction as the rows, so the two cannot
      // disagree.
      const record = await tx.cbsImport.create({
        data: {
          workbookModified,
          workbookRows,
          created: toCreate.length,
          updated: toUpdate.length,
          unchanged,
          deleted: toDelete.length,
          finalCount,
        },
      });
      log(
        `Recorded as CBS import #${record.id} at ${record.importedAt.toISOString()}.`,
      );
      return finalCount;
    },
    // Explicit because Prisma's 5 s default is easy to pass on a remote pooler.
    { maxWait: 20_000, timeout: 300_000 },
  );
}
