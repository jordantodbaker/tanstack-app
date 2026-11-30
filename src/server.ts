/**
 * The server bundle's entry (TanStack Start picks up `src/server.ts`): its own
 * request handler, plus what should start once per server process.
 *
 * The reminder schedule lived on `server/db.ts` as a side-effect import, so
 * anything that touched the database loaded it, scripts and tests included.
 * Here it registers when the server starts and nowhere else. `start.ts` would
 * not do: it is bundled for the browser too.
 *
 * A call, not a bare `import "./server/cron"`: package.json marks modules
 * side-effect free, so the bundler dropped that import, and the schedule never
 * registered in a production build.
 */
import { registerReminderCron } from "./server/cron";
import handler, { createServerEntry } from "@tanstack/react-start/server-entry";

registerReminderCron();

/**
 * Dev only: load the auth guards whole before the first request is handled.
 *
 * Vite's dev server loads modules asynchronously, and when a module is asked
 * for while another request is still loading it, Vite hands back the
 * half-loaded module whenever its cycle check fires — which it does across
 * concurrent requests even with no real cycle. A take-off page's first load
 * runs several server functions at once, all through `users.server.ts`, so
 * one of them got the module before its body ran: "Cannot access
 * 'requireUser' before initialization" on the first load after every dev
 * server start. Loaded here first, every later import finds it complete.
 *
 * Not needed in a build, where modules load natively and never half-way.
 */
let guardsLoaded: Promise<unknown> | undefined;

export default createServerEntry({
  async fetch(request) {
    if (import.meta.env.DEV) {
      await (guardsLoaded ??= import("./utils/users.server"));
    }
    return handler.fetch(request);
  },
});
