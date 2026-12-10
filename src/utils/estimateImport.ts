import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { prisma } from "../server/db";
import {
  adminHandler,
  adminHandlerNoInput,
  requireAdmin,
} from "./users.server";
import { allocateEntityNumberValue } from "./entityNumbers.server";
import { ProjectId } from "~/lib/validators";
import {
  importCodeKey,
  importGrantIds,
  planImport,
  type ImportCatalogItem,
} from "~/lib/estimate-import";
import { SAMPLE_CODES, buildSampleGrid } from "~/lib/sample-estimate";
import { cbsSelectableWhere } from "./cbs-rows.server";
import {
  buildSampleWorkbook,
  readWorkbookSheets,
} from "./estimate-import.server";

/**
 * Importing a HeavyBid estimate: read the workbook, look its codes up, save.
 * The rules live in `~/lib/estimate-import`; the save re-plans from the lines
 * it is sent, so what is written never depends on the browser's arithmetic.
 *
 * Admin-only throughout, because an import also grants CBS codes.
 */

/** Base64 of a 3 MB file — under the host's request-size limit. */
export const MAX_IMPORT_BYTES = 3 * 1024 * 1024;
const MAX_LINES = 20_000;

const ITEM_SELECT = {
  id: true,
  costCode: true,
  displayCode: true,
  name: true,
  uom: true,
  status: true,
} as const;

/** An .xlsx as its sheets' cell text. (CSV is parsed in the browser.) */
export const readImportWorkbook = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z
      .object({
        base64: z.string().max(Math.ceil((MAX_IMPORT_BYTES * 4) / 3) + 4),
      })
      .parse(input),
  )
  .handler(
    adminHandler(async ({ data }) =>
      readWorkbookSheets(Buffer.from(data.base64, "base64")),
    ),
  );

/** A made-up estimate on this CBS's own codes, for trying the import. */
export const downloadSampleEstimate = createServerFn({ method: "GET" }).handler(
  adminHandlerNoInput(async () => {
    const items = await prisma.cbsItem.findMany({
      where: {
        AND: [cbsSelectableWhere, { displayCode: { in: SAMPLE_CODES } }],
      },
      select: { displayCode: true, name: true, uom: true },
    });
    if (items.length === 0) {
      throw new Error("The CBS holds none of the sample's codes.");
    }
    const bytes = await buildSampleWorkbook(buildSampleGrid(items));
    return {
      filename: "sample-heavybid-estimate.xlsx",
      base64: Buffer.from(bytes).toString("base64"),
    };
  }),
);

/** The catalog items (any status) for the codes a file carries. */
export const fetchImportCatalog = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) =>
    z.array(z.string().max(100)).max(MAX_LINES).parse(input),
  )
  .handler(
    adminHandler(async ({ data }): Promise<ImportCatalogItem[]> => {
      const keys = [...new Set(data.map(importCodeKey))].filter(Boolean);
      if (keys.length === 0) return [];
      return prisma.cbsItem.findMany({
        where: { costCode: { in: keys } },
        select: ITEM_SELECT,
      });
    }),
  );

const Amount = z.number().finite();
const LineSchema = z.object({
  row: z.number().int(),
  code: z.string().max(100),
  description: z.string().max(2000),
  unit: z.string().max(100),
  quantity: Amount,
  hours: Amount,
  labor: Amount,
  material: Amount,
  equipment: Amount,
  subcontract: Amount,
  total: Amount.nullable(),
});

const ImportSchema = z.object({
  projectId: ProjectId,
  name: z.string().trim().max(200),
  lines: z.array(LineSchema).min(1).max(MAX_LINES),
});

/** Rows per INSERT, well under Postgres's bind-parameter cap. */
const INSERT_BATCH = 1000;

export type ImportResult = {
  versionId: number;
  versionNumber: number;
  rowCount: number;
  grantedCount: number;
};

/**
 * Save an import as an estimate version and grant the codes it uses — all or
 * nothing. A project whose only version is still empty (a new project's v1)
 * takes the rows into it; otherwise they become a new version, so an import
 * never overwrites an estimate.
 */
export const importEstimate = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => ImportSchema.parse(input))
  .handler(async ({ data }): Promise<ImportResult> => {
    const actor = await requireAdmin();
    const { projectId, name, lines } = data;
    const keys = [...new Set(lines.map((l) => importCodeKey(l.code)))];
    const catalog = await prisma.cbsItem.findMany({
      where: { costCode: { in: keys.filter(Boolean) } },
      select: ITEM_SELECT,
    });
    const plan = planImport(lines, catalog);
    if (plan.rows.length === 0) {
      throw new Error("No line in this file has a code the CBS holds.");
    }

    return prisma.$transaction(
      async (tx) => {
        const project = await tx.project.findUniqueOrThrow({
          where: { id: projectId },
          select: {
            allowedFefCbsItems: { select: { id: true } },
            rolledUpCbsItems: { select: { displayCode: true } },
            estimateVersions: {
              orderBy: { versionNumber: "asc" },
              select: {
                id: true,
                versionNumber: true,
                _count: { select: { fefRows: true } },
              },
            },
          },
        });
        const versions = project.estimateVersions;
        const empty =
          versions.length === 1 && versions[0]._count.fefRows === 0
            ? versions[0]
            : null;
        let version: { id: number; versionNumber: number };
        if (empty) {
          version = await tx.estimateVersion.update({
            where: { id: empty.id },
            data: { name },
            select: { id: true, versionNumber: true },
          });
        } else {
          const { value } = await allocateEntityNumberValue(
            tx,
            projectId,
            "EstimateVersion",
          );
          version = await tx.estimateVersion.create({
            data: {
              projectId,
              versionNumber: value,
              name,
              // So the CBS Summary compares against it by default.
              parentVersionId: versions.at(-1)?.id ?? null,
              createdById: actor.id,
            },
            select: { id: true, versionNumber: true },
          });
        }

        for (let i = 0; i < plan.rows.length; i += INSERT_BATCH) {
          await tx.fefRow.createMany({
            data: plan.rows
              .slice(i, i + INSERT_BATCH)
              .map((r) => ({ ...r, projectId, versionId: version.id })),
          });
        }

        const had = new Set(project.allowedFefCbsItems.map((i) => i.id));
        const grants = importGrantIds(
          plan.items,
          new Set(project.rolledUpCbsItems.map((i) => i.displayCode)),
        ).filter((id) => !had.has(id));
        if (grants.length > 0) {
          await tx.project.update({
            where: { id: projectId },
            data: {
              allowedFefCbsItems: { connect: grants.map((id) => ({ id })) },
            },
          });
        }
        return {
          versionId: version.id,
          versionNumber: version.versionNumber,
          rowCount: plan.rows.length,
          grantedCount: grants.length,
        };
      },
      { timeout: 60_000, maxWait: 10_000 },
    );
  });
