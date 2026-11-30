import type { QueryClient } from "@tanstack/react-query";
import { createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { z } from "zod";
import { prisma } from "../server/db";
import { projectScopedHandler } from "./users.server";
import { getLatestVersionId } from "./versions.server";
import { versionsQueryOptions } from "./versions";

const COOKIE_NAME = "selectedVersionId";

export const getVersionIdFromCookie = createServerFn({ method: "GET" }).handler(
  () => {
    const value = getCookie(COOKIE_NAME);
    if (!value) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  },
);

/**
 * Read the raw persisted versionId (cookie during SSR, localStorage on client).
 * May be null (first visit) or stale (points at another project's version) —
 * callers that need a version guaranteed to belong to a project should use
 * `resolveVersionIdForLoader` instead.
 */
export async function readVersionIdForLoader(): Promise<number | null> {
  if (typeof window === "undefined") {
    return await getVersionIdFromCookie();
  }
  const raw = window.localStorage.getItem(COOKIE_NAME);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

const ResolveVersionSchema = z.object({
  projectId: z.number().int().positive(),
  persisted: z.number().int().positive().nullable(),
});

// Server-side resolution so SSR prefetches the version the user actually has
// selected: keep `persisted` when it belongs to this project, else the latest.
const resolveVersionForProject = createServerFn({ method: "GET" })
  .inputValidator((input: unknown) => ResolveVersionSchema.parse(input))
  .handler(
    projectScopedHandler(async ({ data }): Promise<number | null> => {
      if (data.persisted !== null) {
        const owns = await prisma.estimateVersion.findFirst({
          where: { id: data.persisted, projectId: data.projectId },
          select: { id: true },
        });
        if (owns) return owns.id;
      }
      return await getLatestVersionId(data.projectId);
    }),
  );

/**
 * Resolve the versionId a route loader should prefetch for `projectId`: the
 * persisted selection when it belongs to this project, otherwise the project's
 * latest version. Returns null when there's no project, and null again when
 * the caller may not see it — a signed-out request, or a cookie left pointing
 * at a project the user has since lost. The prefetch is only an optimization —
 * the client's SelectedVersionProvider re-resolves after hydration, and
 * `ProjectGuard` shows the not-assigned state — so any mismatch self-corrects
 * rather than erroring.
 */
export async function resolveVersionIdForLoader(
  projectId: number | null,
  queryClient?: QueryClient,
): Promise<number | null> {
  if (projectId === null) return null;
  const persisted = await readVersionIdForLoader();
  // In the browser the project's version list is usually cached already (the
  // version picker reads it, and nothing expires it but a version mutation),
  // so answer from it rather than spend a round trip before every take-off,
  // summary or validation page can start fetching. Same rule as the server:
  // the persisted version if it is this project's, else the latest. An empty
  // list goes to the server, which creates the first version.
  if (queryClient && typeof window !== "undefined") {
    let versions;
    try {
      versions = await queryClient.ensureQueryData(
        versionsQueryOptions(projectId),
      );
    } catch {
      return null;
    }
    if (versions.length > 0) {
      return versions.some((v) => v.id === persisted)
        ? persisted
        : versions[versions.length - 1].id;
    }
  }
  try {
    return await resolveVersionForProject({ data: { projectId, persisted } });
  } catch {
    return null;
  }
}
