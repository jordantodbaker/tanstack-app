import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import {
  describeIntegration,
  getTestPrisma,
  resetTestDb,
  disconnectTestPrisma,
} from "~/test/integration-db";
import {
  applyCbsImport,
  cbsGrantsRemoved,
  cbsImportIsCurrent,
  planCbsImport,
} from "../../prisma/cbs-import";
import { parseCbsDisplayCode } from "./cbs-tree";
import type { CbsDictionaryRow } from "./cbs-dictionary";

/**
 * The CBS import against Postgres: that it lands whole or not at all, and that
 * the removed-grants report and the "already current" check tell the truth.
 *
 * Skipped unless TEST_DATABASE_URL is set — see docs/integration-testing.md.
 */
describeIntegration("integration: CBS import", () => {
  let db: ReturnType<typeof getTestPrisma>;

  beforeAll(() => {
    db = getTestPrisma();
  });
  beforeEach(() => resetTestDb());
  afterAll(() => disconnectTestPrisma());

  const SAVED = new Date("2026-11-25T12:00:00Z");

  function row(displayCode: string, name = displayCode): CbsDictionaryRow {
    return {
      ...parseCbsDisplayCode(displayCode),
      name,
      displayCode,
      uom: "LS",
      subReporting: false,
      materialCode: null,
      laborCode: true,
      equipmentCode: null,
      otherCode: null,
      rentalCode: null,
      materialType: null,
      costCenter: null,
      costClassification: null,
      status: "Active",
      accountDescription: "",
      l2Description: null,
      core: null,
      coreExtension: null,
      wbs: null,
      p6CostAccount: null,
      gl: null,
      discipline: null,
      costCode: displayCode.replace(/-/g, ""),
      description: null,
      notes: null,
      displayDescription: `${displayCode}:  ${name}`,
      originalRow: 1,
      expandedRow: 2,
      isOriginal: true,
    };
  }

  const KEEP = "100-00-0000-00-0";
  const CHANGE = "200-00-0000-00-0";
  const STALE = "300-00-0000-00-0";
  const NEW = "400-00-0000-00-0";

  /** Three codes stored, two of them granted; returns the next workbook. */
  async function seed() {
    await applyCbsImport(
      db,
      await planCbsImport(db, [row(KEEP), row(CHANGE), row(STALE)]),
      SAVED,
    );
    await db.project.create({
      data: {
        displayId: "1901",
        name: "FIME",
        description: "",
        allowedFefCbsItems: {
          connect: [{ costCode: "200000000000" }, { costCode: "300000000000" }],
        },
      },
    });
    return [row(KEEP), row(CHANGE, "Renamed"), row(NEW)];
  }

  /** Everything the import writes, for before / after comparison. */
  const snapshot = async () => ({
    items: await db.cbsItem.findMany({ orderBy: { costCode: "asc" } }),
    grants: await db.project.findMany({
      select: {
        allowedFefCbsItems: {
          select: { id: true },
          orderBy: { id: "asc" },
        },
      },
    }),
    imports: await db.cbsImport.findMany({ orderBy: { id: "asc" } }),
  });

  it("creates, updates in place and deletes, and records what it did", async () => {
    const next = await seed();
    const before = await db.cbsItem.findUniqueOrThrow({
      where: { costCode: "200000000000" },
    });

    const plan = await planCbsImport(db, next);
    expect(await applyCbsImport(db, plan, SAVED)).toBe(3);

    const items = await db.cbsItem.findMany({
      orderBy: { costCode: "asc" },
      select: { displayCode: true, name: true },
    });
    expect(items).toEqual([
      { displayCode: KEEP, name: KEEP },
      { displayCode: CHANGE, name: "Renamed" },
      { displayCode: NEW, name: NEW },
    ]);
    // Same row id, so the project keeps its grant of the changed code and
    // loses only the deleted one.
    const project = await db.project.findFirstOrThrow({
      include: { allowedFefCbsItems: true },
    });
    expect(project.allowedFefCbsItems.map((i) => i.id)).toEqual([before.id]);
    expect(
      await db.cbsImport.findFirstOrThrow({ orderBy: { id: "desc" } }),
    ).toMatchObject({
      workbookModified: SAVED,
      workbookRows: 3,
      created: 1,
      updated: 1,
      unchanged: 1,
      deleted: 1,
      finalCount: 3,
    });
  });

  it("changes nothing when the record at the very end cannot be written", async () => {
    const next = await seed();
    const before = await snapshot();
    const plan = await planCbsImport(db, next);
    const steps: string[] = [];

    await expect(
      applyCbsImport(db, plan, new Date(NaN), (l) => steps.push(l)),
    ).rejects.toThrow();

    // It got as far as the record: every write before it had gone through.
    expect(steps.join("\n")).toContain("Deleted 1");
    expect(steps.join("\n")).toContain("Final CbsItem count: 3");
    expect(await snapshot()).toEqual(before);
  });

  it("changes nothing when a code vanishes between the plan and the write", async () => {
    const next = await seed();
    const plan = await planCbsImport(db, next);
    await db.cbsItem.delete({ where: { costCode: "200000000000" } });
    const before = await snapshot();

    await expect(applyCbsImport(db, plan, SAVED)).rejects.toThrow(
      "a costCode went missing",
    );
    expect(await snapshot()).toEqual(before);
  });

  it("reports the grants a deletion removes, by project", async () => {
    const plan = await planCbsImport(db, await seed());
    expect(await cbsGrantsRemoved(db, plan)).toEqual([
      { project: "FIME", codes: [STALE] },
    ]);
  });

  it("is current after an import, and not before it", async () => {
    const next = await seed();
    const plan = await planCbsImport(db, next);
    expect(cbsImportIsCurrent(plan)).toBe(false);
    await applyCbsImport(db, plan, SAVED);

    const again = await planCbsImport(db, next);
    expect(cbsImportIsCurrent(again)).toBe(true);
    expect(await cbsGrantsRemoved(db, again)).toEqual([]);
  });

  it("refuses two rows with one cost code before touching anything", async () => {
    await expect(
      planCbsImport(db, [row(KEEP), row(KEEP, "Again")]),
    ).rejects.toThrow("1 duplicate costCode");
  });
});
