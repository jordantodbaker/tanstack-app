import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The administrator-only CBS reads, run through the REAL guard: only an
 * administrator gets an answer, and nothing is read for anyone else. And the
 * catalog query end to end — packed by the server function, unpacked by the
 * query — since each half is only right with the other.
 */
const { db, auth } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn() },
    cbsItem: { findMany: vi.fn() },
    cbsLegacyItem: { findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
    cbsImport: { findFirst: vi.fn() },
  },
  auth: vi.fn(),
}));
vi.mock("../server/db", () => ({ prisma: db }));
vi.mock("@clerk/tanstack-react-start/server", () => ({
  auth,
  clerkClient: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      inputValidator: () => builder,
      handler: (h: (args: unknown) => unknown) => h,
    };
    return builder;
  },
}));

import {
  cbsCatalogQueryOptions,
  cbsTreeRowSelect,
  fetchCbsCatalog,
  fetchCbsLastImport,
  fetchCbsLegacy,
  fetchCbsLegacyDetail,
} from "./cbs";

const signInAs = (role: string | null) => {
  auth.mockResolvedValue({ userId: role ? "clerk_1" : null });
  db.user.findUnique.mockResolvedValue(
    role && {
      id: 1,
      clerkId: "clerk_1",
      email: "someone@example.com",
      name: "Someone",
      role,
    },
  );
};

const READS = [
  ["catalog", () => fetchCbsCatalog()],
  ["legacy codes", () => fetchCbsLegacy()],
  ["legacy detail", () => fetchCbsLegacyDetail({ data: 1 })],
  ["last import", () => fetchCbsLastImport()],
] as const;

const tableReads = () => [
  ...db.cbsItem.findMany.mock.calls,
  ...db.cbsLegacyItem.findMany.mock.calls,
  ...db.cbsLegacyItem.findUniqueOrThrow.mock.calls,
  ...db.cbsImport.findFirst.mock.calls,
];

beforeEach(() => {
  vi.clearAllMocks();
  db.cbsItem.findMany.mockResolvedValue([]);
  db.cbsLegacyItem.findMany.mockResolvedValue([]);
  db.cbsLegacyItem.findUniqueOrThrow.mockResolvedValue({ id: 1 });
  db.cbsImport.findFirst.mockResolvedValue(null);
});

describe.each(READS)("%s", (_name, read) => {
  it.each([null, "USER", "APPROVER"])(
    "is refused to %s, and nothing is read",
    async (role) => {
      signInAs(role);
      await expect((async () => read())()).rejects.toThrow();
      expect(tableReads()).toEqual([]);
    },
  );

  it("is answered for an administrator", async () => {
    signInAs("ADMINISTRATOR");
    await read();
    expect(tableReads()).toHaveLength(1);
  });
});

describe("the catalog query", () => {
  const stored = (id: number, displayCode: string, over = {}) => ({
    id,
    displayCode,
    name: "Pipe*",
    uom: "LF",
    accountDescription: "",
    subReporting: null,
    materialCode: true,
    laborCode: false,
    equipmentCode: null,
    otherCode: null,
    rentalCode: null,
    status: "Active",
    costClassification: null,
    materialType: null,
    discipline: "60 - Piping",
    isOriginal: true,
    ...over,
  });

  it("gives the page the stored rows, with their levels", async () => {
    signInAs("ADMINISTRATOR");
    const rows = [
      stored(1, "601-05-1050-00-0"),
      stored(7, "601-05-1050-00-L", { status: null, isOriginal: false }),
    ];
    db.cbsItem.findMany.mockResolvedValue(rows);
    const got = await cbsCatalogQueryOptions().queryFn!({} as never);
    expect(got).toEqual([
      {
        ...rows[0],
        l1: "601",
        l2: "05",
        l3: "10",
        l4: "50",
        l5: "00",
        l6: "0",
      },
      {
        ...rows[1],
        l1: "601",
        l2: "05",
        l3: "10",
        l4: "50",
        l5: "00",
        l6: "L",
      },
    ]);
  });

  it("carries every column the tree selects", async () => {
    signInAs("ADMINISTRATOR");
    db.cbsItem.findMany.mockResolvedValue([stored(1, "601-05-1050-00-0")]);
    const [row] = await cbsCatalogQueryOptions().queryFn!({} as never);
    expect(Object.keys(row)).toEqual(
      expect.arrayContaining(Object.keys(cbsTreeRowSelect)),
    );
  });
});
