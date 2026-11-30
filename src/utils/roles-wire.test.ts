import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Role data travels with its rates once, tagged by source; the query puts the
 * plain list back. Runs the real handler and the real query function, so the
 * two halves are checked against each other.
 */
const { db } = vi.hoisted(() => ({
  db: {
    role: { findMany: vi.fn() },
    roleRate: { findMany: vi.fn() },
    schedule: { findMany: vi.fn() },
    projectRoleRate: { findMany: vi.fn() },
    versionRoleRate: { findMany: vi.fn() },
  },
}));
vi.mock("../server/db", () => ({ prisma: db }));
vi.mock("./users.server", () => ({
  requireUser: vi.fn(async () => ({ id: 1, role: "USER" })),
  requireProjectAccess: vi.fn(async () => ({ id: 1, role: "USER" })),
  requireVersionAccess: vi.fn(async () => ({ id: 1, role: "USER" })),
  adminHandler: (fn: unknown) => fn,
  adminHandlerNoInput: (fn: unknown) => fn,
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      inputValidator: (v: (i: unknown) => unknown) => {
        const run = builder.handler;
        builder.handler = (h: (a: { data: unknown }) => unknown) =>
          run((a: { data: unknown }) => h({ data: v(a.data) }));
        return builder;
      },
      handler: (h: (args: { data: unknown }) => unknown) => h,
    };
    return builder;
  },
}));

import { fetchRoleData, roleDataQueryOptions } from "./roles";

const rate = (role: string, schedule: string, r: number) => ({
  schedule,
  rate: r,
  role: { name: role },
});

beforeEach(() => {
  vi.clearAllMocks();
  db.role.findMany.mockResolvedValue([
    { name: "Pipefitter" },
    { name: "Welder" },
  ]);
  db.schedule.findMany.mockResolvedValue([{ name: "1x5x8" }]);
  db.roleRate.findMany.mockResolvedValue([
    rate("Pipefitter", "1x5x8", 100),
    rate("Welder", "1x5x8", 110),
  ]);
  db.projectRoleRate.findMany.mockResolvedValue([rate("Welder", "1x5x8", 120)]);
  db.versionRoleRate.findMany.mockResolvedValue([]);
});

describe("role data on the wire", () => {
  const scope = { disciplineId: "piping", projectId: 1, versionId: 4 };

  it("sends each rate once, tagged with its source", async () => {
    const wire = await (
      fetchRoleData as unknown as (a: {
        data: unknown;
      }) => Promise<Record<string, unknown>>
    )({ data: scope });
    expect(wire).not.toHaveProperty("roleRates");
    expect(wire.resolvedRates).toEqual([
      {
        roleName: "Pipefitter",
        schedule: "1x5x8",
        rate: 100,
        source: "global",
      },
      { roleName: "Welder", schedule: "1x5x8", rate: 120, source: "project" },
    ]);
  });

  it("gives the page both lists, the plain one rebuilt from the tagged", async () => {
    const data = await roleDataQueryOptions(scope).queryFn!({} as never);
    expect(data.roleOptions).toEqual(["Pipefitter", "Welder"]);
    expect(data.scheduleOptions).toEqual(["1x5x8"]);
    expect(data.roleRates).toEqual([
      { roleName: "Pipefitter", schedule: "1x5x8", rate: 100 },
      { roleName: "Welder", schedule: "1x5x8", rate: 120 },
    ]);
    expect(data.resolvedRates.map((r) => r.source)).toEqual([
      "global",
      "project",
    ]);
  });
});
