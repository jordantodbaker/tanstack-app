/**
 * Reseeds the three FIME projects as a small / medium / large demo of the app,
 * built on the CBS as it stands in the database (run `cbs:import` first).
 *
 *   1903 FIME Product Handling  small   5 disciplines,  1 version,  light change log
 *   1902 FIME Mechanical        medium  9 disciplines,  2 versions, moderate change log
 *   1901 FIME Engineering       large   all disciplines, 3 versions, full change log + EVM
 *
 * For each target project it WIPES the estimate (every version, row, basis,
 * snapshot, reporting period), the change log (CVR / FCO / RFI / Trend / PCO
 * with their comments, attachments, audit events and notifications), areas,
 * number sequences and custom columns, then rebuilds them. The project row,
 * its name and its user assignments are kept. Any project not listed in
 * TARGETS — the DEMO project in particular — is never read for writing.
 *
 * Every estimate row books to a real, active catalog code picked from the
 * discipline's own L1 blocks, priced with the role book's real rates, so the
 * Summary, CBS Summary, Code Usage, Validation and EVM pages all read sensibly.
 * Picks are seeded, so two runs against the same catalog produce the same data.
 *
 *   npx tsx scripts/seed-demo-projects.ts            plan only (default)
 *   npx tsx scripts/seed-demo-projects.ts --apply    write
 */
import "dotenv/config";

import { prisma } from "../src/server/db";
import type { Prisma } from "../src/generated/prisma/client";
import { cbsIsActive } from "../src/lib/cbs-tree";
import {
  disciplinesData,
  isMaterialL1,
  isSupportL1,
} from "../src/config/disciplines-data";
import {
  accumulateProjectTotals,
  type ProjectTotalsRow,
} from "../src/lib/project-totals";

const APPLY = process.argv.includes("--apply");

// ── targets ──────────────────────────────────────────────────────────────

type Size = "small" | "medium" | "large";

type Target = {
  displayId: string;
  size: Size;
  description: string;
  seed: number;
  start: string;
  end: string;
  disciplines: string[];
  /** Take Off rows in v1. */
  takeOffRows: number;
  versions: number;
  areas: { displayId: string; name: string }[];
  changes: { cvr: number; fco: number; rfi: number; trend: number; pco: number };
  /** Monthly reporting periods against the v1 baseline. */
  periods: number;
};

const TARGETS: Target[] = [
  {
    displayId: "1903",
    size: "small",
    description:
      "Small demo: a truck load-out and conveyor tie-in. One estimate version, a handful of changes.",
    seed: 1903,
    start: "2026-06-01",
    end: "2027-01-29",
    disciplines: ["civil", "concrete", "steel", "equipment", "electric"],
    takeOffRows: 40,
    versions: 1,
    areas: [{ displayId: "LO", name: "Load-out Building" }],
    changes: { cvr: 3, fco: 3, rfi: 4, trend: 2, pco: 1 },
    periods: 3,
  },
  {
    displayId: "1902",
    size: "medium",
    description:
      "Medium demo: a pump station and pipe rack expansion. Bid and revised estimate versions, an active change log.",
    seed: 1902,
    start: "2026-03-02",
    end: "2027-04-30",
    disciplines: [
      "indirects",
      "civil",
      "concrete",
      "steel",
      "equipment",
      "piping",
      "electric",
      "instruments",
      "coatings",
    ],
    takeOffRows: 170,
    versions: 2,
    areas: [
      { displayId: "PS", name: "Pump Station" },
      { displayId: "PR", name: "Pipe Rack" },
      { displayId: "ER", name: "Electrical Room" },
    ],
    changes: { cvr: 7, fco: 6, rfi: 9, trend: 5, pco: 3 },
    periods: 6,
  },
  {
    displayId: "1901",
    size: "large",
    description:
      "Large demo: a full process unit, home office through commissioning. Three estimate versions, a mature change log and monthly EVM.",
    seed: 1901,
    start: "2026-01-05",
    end: "2027-09-30",
    disciplines: [
      "administration",
      "engineering",
      "indirects",
      "demolition",
      "civil",
      "concrete",
      "grout",
      "steel",
      "buildings",
      "equipment",
      "piping",
      "electric",
      "instruments",
      "coatings",
      "commissioning",
    ],
    takeOffRows: 620,
    versions: 3,
    areas: [
      { displayId: "PU", name: "Process Unit" },
      { displayId: "TF", name: "Tank Farm" },
      { displayId: "UT", name: "Utilities" },
      { displayId: "SUB", name: "Substation" },
      { displayId: "ADM", name: "Admin & Control Building" },
    ],
    changes: { cvr: 14, fco: 12, rfi: 18, trend: 10, pco: 6 },
    periods: 10,
  },
];

// ── deterministic randomness ─────────────────────────────────────────────

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    between: (lo: number, hi: number) => lo + next() * (hi - lo),
    int: (lo: number, hi: number) => Math.floor(lo + next() * (hi - lo + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)],
    chance: (p: number) => next() < p,
  };
}
type Rng = ReturnType<typeof rng>;

const round = (n: number, step: number) => Math.max(step, Math.round(n / step) * step);
const fmt = (n: number, dp = 1) => String(Number(n.toFixed(dp)));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
const daysAgo = (n: number) => addDays(new Date(), -n);

// ── catalog ──────────────────────────────────────────────────────────────

type Code = {
  id: number;
  displayCode: string;
  name: string;
  uom: string;
  l1: string;
  l2: string;
  l3: string;
  l4: string;
  type: string;
};

/** Quantity range, hours per unit and material $ per unit, by unit of measure. */
const UOM_PROFILE: Record<string, { qty: [number, number]; step: number; hrs: [number, number]; mat: [number, number] }> = {
  LF: { qty: [40, 1800], step: 10, hrs: [0.12, 0.6], mat: [6, 140] },
  FT: { qty: [40, 1800], step: 10, hrs: [0.12, 0.6], mat: [6, 140] },
  CY: { qty: [8, 450], step: 1, hrs: [0.8, 3.2], mat: [165, 260] },
  SF: { qty: [150, 6000], step: 25, hrs: [0.04, 0.22], mat: [2, 18] },
  SY: { qty: [80, 2500], step: 10, hrs: [0.05, 0.3], mat: [4, 25] },
  EA: { qty: [1, 60], step: 1, hrs: [2, 24], mat: [80, 6500] },
  TON: { qty: [2, 90], step: 1, hrs: [12, 32], mat: [1400, 3600] },
  TN: { qty: [2, 90], step: 1, hrs: [12, 32], mat: [1400, 3600] },
  LB: { qty: [500, 20000], step: 50, hrs: [0.01, 0.04], mat: [1.2, 4] },
  LS: { qty: [1, 1], step: 1, hrs: [60, 900], mat: [4000, 85000] },
  HR: { qty: [40, 1200], step: 10, hrs: [1, 1], mat: [0, 0] },
  MH: { qty: [40, 1200], step: 10, hrs: [1, 1], mat: [0, 0] },
  WK: { qty: [4, 52], step: 1, hrs: [40, 50], mat: [500, 3500] },
  MO: { qty: [2, 18], step: 1, hrs: [160, 190], mat: [2000, 15000] },
  WELD: { qty: [10, 400], step: 1, hrs: [1.5, 6], mat: [20, 120] },
  DI: { qty: [50, 3000], step: 10, hrs: [0.4, 1.4], mat: [5, 40] },
};
const DEFAULT_PROFILE = { qty: [1, 40] as [number, number], step: 1, hrs: [2, 16] as [number, number], mat: [100, 4000] as [number, number] };
const profileFor = (uom: string) => UOM_PROFILE[uom.trim().toUpperCase()] ?? DEFAULT_PROFILE;

/** Short location tags, so repeated codes read as distinct line items. */
const LINE_TAGS = [
  "North", "South", "East", "West", "Phase 1", "Phase 2", "Grid A-C", "Grid D-F",
  "El. 100'", "El. 120'", "Bay 1", "Bay 2", "Line 101", "Line 204", "TK-201", "P-301",
];

type Pools = {
  takeOff: Code[];
  support: Code[];
  materials: Code[];
};

async function loadCatalog() {
  const rows = await prisma.cbsItem.findMany({
    select: { id: true, displayCode: true, name: true, uom: true, status: true },
    orderBy: { id: "asc" },
  });
  return rows
    .filter((r) => cbsIsActive(r.status))
    .map<Code>((r) => ({
      id: r.id,
      displayCode: r.displayCode,
      name: r.name.replace(/\*\s*$/, "").trim(),
      uom: r.uom,
      l1: r.displayCode.slice(0, 3),
      l2: r.displayCode.slice(4, 6),
      l3: r.displayCode.slice(7, 9),
      l4: r.displayCode.slice(9, 11),
      type: r.displayCode.slice(15, 16),
    }));
}

function poolsFor(catalog: Code[], disciplineId: string): Pools {
  const l1s = new Set(disciplinesData.find((d) => d.id === disciplineId)?.l1Codes ?? []);
  const mine = catalog.filter((c) => l1s.has(c.l1));
  const prefer = (list: Code[], types: string[]) => {
    for (const t of types) {
      const hit = list.filter((c) => c.type === t);
      if (hit.length > 0) return hit;
    }
    return [];
  };
  return {
    takeOff: prefer(
      mine.filter((c) => !isMaterialL1(c.l1) && !isSupportL1(c.l1)),
      ["L"],
    ),
    support: prefer(mine.filter((c) => isSupportL1(c.l1)), ["L", "0"]),
    materials: prefer(mine.filter((c) => isMaterialL1(c.l1)), ["M"]),
  };
}

/**
 * Grant every active code in the L1 accounts the estimate books to — what an
 * estimator setting the job up would tick — so the allow-list is a realistic
 * size and Code Usage has something to say.
 */
function grantsFor(catalog: Code[], rows: readonly { cbsCode?: string | null }[]): number[] {
  const l1s = new Set(rows.map((r) => String(r.cbsCode ?? "").slice(0, 3)).filter(Boolean));
  return catalog.filter((c) => l1s.has(c.l1)).map((c) => c.id);
}

// ── rates ────────────────────────────────────────────────────────────────

type RoleBook = { name: string; disciplines: string[]; rates: Map<string, number> }[];

async function loadRoles(): Promise<RoleBook> {
  const roles = await prisma.role.findMany({ include: { rates: true }, orderBy: { id: "asc" } });
  return roles.map((r) => ({
    name: r.name,
    disciplines: r.disciplines,
    rates: new Map(r.rates.map((x) => [x.schedule, Number(x.rate)])),
  }));
}

const SCHEDULES = ["1x5x10", "1x5x10", "1x5x10", "1x4x10", "1x6x10", "1x6x10", "1x7x10"];

function roleFor(book: RoleBook, discipline: string, r: Rng, support = false) {
  const own = book.filter((x) => x.disciplines.includes(discipline) && x.rates.size > 0);
  const indirect = book.find((x) => /indirect|support/i.test(x.name) && x.rates.size > 0);
  const role = support && indirect ? indirect : own.length > 0 ? r.pick(own) : (indirect ?? book[0]);
  let schedule = r.pick(SCHEDULES);
  if (!role.rates.has(schedule)) schedule = [...role.rates.keys()][0];
  return { role: role.name, schedule, rate: role.rates.get(schedule) ?? 95 };
}

// ── estimate rows ────────────────────────────────────────────────────────

type Row = Prisma.FefRowCreateManyInput;

/** Piping take-off attributes read back off the code, as the piping grid writes them. */
function pipingAttributes(c: Code): Partial<Row> {
  const shop = /^6[123]/.test(c.l1);
  const out: Partial<Row> = { shopField: shop ? "Shop" : "Field", metallurgyCode: c.l1 };
  if (["SB", "MB", "LB"].includes(c.l2)) {
    out.boreSize = c.l2;
    const n = parseInt(c.l3, 10);
    if (n > 0) out.size = c.l2 === "SB" ? fmt(n / 10, 1) : String(n);
  }
  if (c.l4 === "FB") out.fabricateErect = "Fabricate";
  if (c.l4 === "ER") out.fabricateErect = "Erect";
  return out;
}

type Ctx = {
  r: Rng;
  roles: RoleBook;
  areaIds: string[];
  projectId: number;
};

function buildVersionRows(t: Target, pools: Record<string, Pools>, ctx: Ctx): Omit<Row, "versionId">[] {
  const { r } = ctx;
  const rows: Omit<Row, "versionId">[] = [];
  const positions = new Map<string, number>();
  const pos = (discipline: string, section: string) => {
    const k = `${discipline}|${section}`;
    const p = positions.get(k) ?? 0;
    positions.set(k, p + 1);
    return p;
  };
  const area = () => r.pick(ctx.areaIds);

  // Take Off rows, weighted toward the disciplines that carry most direct cost.
  const WEIGHT: Record<string, number> = {
    piping: 5, electric: 4, steel: 3, concrete: 3, civil: 3, equipment: 2.5,
    instruments: 2.5, buildings: 2, coatings: 1.5, demolition: 1, grout: 0.6,
    commissioning: 1, indirects: 1, administration: 0.8, engineering: 1,
    procurement: 0.6, "project-development": 0.4,
  };
  const live = t.disciplines.filter((d) => pools[d].takeOff.length > 0);
  const totalWeight = live.reduce((s, d) => s + (WEIGHT[d] ?? 1), 0);

  for (const d of live) {
    const pool = pools[d].takeOff;
    const n = Math.max(2, Math.round((t.takeOffRows * (WEIGHT[d] ?? 1)) / totalWeight));
    // A realistic estimate reuses codes: a few line items per account.
    const codes = Array.from({ length: Math.max(1, Math.ceil(n / 2.2)) }, () => r.pick(pool));
    for (let i = 0; i < n; i++) {
      const c = codes[i % codes.length];
      const p = profileFor(c.uom);
      const qty = round(r.between(...p.qty), p.step);
      const factor = r.between(...p.hrs);
      const { role, schedule, rate } = roleFor(ctx.roles, d, r);
      rows.push({
        projectId: ctx.projectId,
        discipline: d,
        section: "TAKE_OFF",
        position: pos(d, "TAKE_OFF"),
        cbsCode: c.displayCode,
        name: c.name,
        description: `${c.name} — ${r.pick(LINE_TAGS)}`,
        quantity: String(qty),
        unit: c.uom,
        laborFactor: fmt(factor, 3),
        laborHours: fmt(qty * factor, 1),
        role,
        schedule,
        laborRate: String(rate),
        area: area(),
        ...(d === "piping" ? pipingAttributes(c) : {}),
      });
    }

    // Support labor: supervision and craft support for the discipline.
    const support = pools[d].support;
    if (support.length > 0) {
      const count = t.size === "small" ? 1 : t.size === "medium" ? 2 : 3;
      for (let i = 0; i < count; i++) {
        const c = r.pick(support);
        const { role, schedule, rate } = roleFor(ctx.roles, d, r, true);
        rows.push({
          projectId: ctx.projectId,
          discipline: d,
          section: "SUPPORT_LABOR",
          position: pos(d, "SUPPORT_LABOR"),
          cbsCode: c.displayCode,
          name: c.name,
          unit: "LS",
          laborHours: String(round(r.between(80, t.size === "large" ? 2400 : 900), 10)),
          role,
          schedule,
          laborRate: String(rate),
          area: area(),
        });
      }
    }

    // Materials, stored under the L1 they belong to (the Materials page's key).
    const mats = pools[d].materials;
    if (mats.length > 0) {
      const count = Math.max(1, Math.round(n / 6));
      for (let i = 0; i < count; i++) {
        const c = r.pick(mats);
        const p = profileFor(c.uom);
        const qty = round(r.between(...p.qty), p.step);
        rows.push({
          projectId: ctx.projectId,
          discipline: c.l1,
          section: "MATERIALS",
          position: pos(c.l1, "MATERIALS"),
          cbsCode: c.displayCode,
          name: c.name,
          description: r.pick(["Bulk buy", "Vendor quote", "Owner-furnished spares", "Budget price"]),
          quantity: String(qty),
          unit: c.uom,
          materialCost: fmt(r.between(...(p.mat[1] > 0 ? p.mat : DEFAULT_PROFILE.mat)), 2),
          area: area(),
        });
      }
    }
  }
  return rows;
}

/**
 * The next version: the same estimate revised the way a real revision is —
 * quantities firmed up, a few lines dropped, a few added, rates bumped.
 */
function reviseRows(prev: Omit<Row, "versionId">[], t: Target, pools: Record<string, Pools>, ctx: Ctx, rev: number) {
  const { r } = ctx;
  const kept = prev
    .filter(() => !r.chance(0.04))
    .map((row) => {
      const q = parseFloat(String(row.quantity ?? ""));
      if (row.section !== "TAKE_OFF" || !Number.isFinite(q)) return { ...row };
      const qty = Math.max(1, Math.round(q * r.between(0.92, 1.14)));
      const factor = parseFloat(String(row.laborFactor ?? "1"));
      const rate = parseFloat(String(row.laborRate ?? "0"));
      return {
        ...row,
        quantity: String(qty),
        laborHours: fmt(qty * factor, 1),
        laborRate: String(Math.round(rate * (1 + 0.03 * rev))),
      };
    });
  const extra = buildVersionRows({ ...t, takeOffRows: Math.round(t.takeOffRows * 0.08) }, pools, ctx);
  const all = [...kept, ...extra.filter((x) => x.section === "TAKE_OFF")];
  // Positions must stay sequential within (discipline, section).
  const cursor = new Map<string, number>();
  return all.map((row) => {
    const k = `${row.discipline}|${row.section}`;
    const p = cursor.get(k) ?? 0;
    cursor.set(k, p + 1);
    return { ...row, position: p };
  });
}

// ── change log content ───────────────────────────────────────────────────

const PEOPLE = {
  super: ["B. Tessmann (Super)", "L. Whitfield (Foreman)", "R. Tanaka (Foreman)"],
  eng: ["M. Cruz (PE)", "K. Olesen (Process Eng)", "J. Park (QC)", "S. Adler (Material Mgr)"],
  pm: ["L. Aldridge (PM)", "D. Moreno (PM)"],
  owner: [
    { name: "D. Reilly (Owner PM)", email: "d.reilly@owner.example" },
    { name: "S. Whittaker (Owner Eng)", email: "s.whittaker@owner.example" },
  ],
  assignee: ["Structural EOR", "Process EOR", "Electrical EOR", "Piping Stress", "MEP Coordination", "Project Owner Rep"],
};

const RFI_TEMPLATES = [
  { s: "Dimension conflict at {item}", q: "Plan and section disagree on the {item} dimensions at {area}. Which governs?" },
  { s: "Spec clarification for {item}", q: "The spec for {item} references a superseded standard. Confirm the edition to build to." },
  { s: "Interference between {item} and adjacent work", q: "{item} at {area} clashes with work by another discipline in the model. Please advise on routing." },
  { s: "Missing detail for {item}", q: "No connection detail is shown for {item} at {area}. Provide a detail or confirm the standard applies." },
  { s: "Substitution request: {item}", q: "Specified product for {item} has a 14-week lead time. Is the attached equivalent acceptable?" },
  { s: "Elevation discrepancy at {area}", q: "Top of {item} differs by 6\" between the civil and structural drawings at {area}. Confirm." },
];
const FCO_TEMPLATES = [
  { t: "Unforeseen condition at {area}", d: "Crew uncovered a condition not shown on the drawings while working {item}.", o: "FIELD_CONDITION" },
  { t: "Rework on {item} per revised IFC", d: "IFC revision changed {item} after installation started.", o: "DESIGN_OMISSION" },
  { t: "Weather delay on {item}", d: "Rain and cold held {item} for three shifts.", o: "WEATHER" },
  { t: "Owner directive: change {item}", d: "Owner walk-down requested a change to {item} at {area}.", o: "OWNER_DIRECTIVE" },
  { t: "Subcontractor resequence of {item}", d: "Sub could not mobilize; self-performed {item} out of sequence.", o: "SUBCONTRACTOR" },
  { t: "RFI response changes {item}", d: "Engineer's RFI response adds scope to {item}.", o: "RFI_RESPONSE" },
] as const;
const CVR_TEMPLATES = [
  { t: "Added scope: {item}", d: "Owner-requested addition to {item} at {area}.", type: "SCOPE", reason: "OWNER_REQUEST" },
  { t: "Design change to {item}", d: "Engineering revision increases {item} quantities.", type: "ENGINEERING", reason: "DESIGN_CHANGE" },
  { t: "Field condition: {item}", d: "Unforeseen condition requires additional {item} work.", type: "SCOPE", reason: "FIELD_CONDITION" },
  { t: "Escalation on {item}", d: "Supplier escalation on {item} materials.", type: "COST", reason: "PROCUREMENT" },
  { t: "Schedule acceleration for {item}", d: "Overtime to recover {item} schedule.", type: "SCHEDULE", reason: "OWNER_REQUEST" },
] as const;
const TREND_TEMPLATES = [
  { t: "Productivity drift on {item}", d: "Installed rate on {item} running behind the estimate." },
  { t: "Quantity growth on {item}", d: "IFC take-off for {item} is trending above the bid quantity." },
  { t: "Material price exposure: {item}", d: "Vendor signaled a price increase on {item}." },
  { t: "Weather risk to {item}", d: "Winter work on {item} likely needs heating and protection." },
];

const fill = (s: string, v: { item: string; area: string }) =>
  s.replaceAll("{item}", v.item).replaceAll("{area}", v.area);

const CVR_STATUSES = ["EXECUTED", "APPROVED", "APPROVED", "PENDING_APPROVAL", "IN_REVIEW", "REQUESTED", "REJECTED"] as const;
const FCO_STATUSES = ["CLOSED", "IMPLEMENTED", "APPROVED", "IN_REVIEW", "SUBMITTED", "DRAFT"] as const;
const RFI_STATUSES = ["CLOSED", "CLOSED", "ANSWERED", "OPEN", "OPEN", "DRAFT"] as const;
const TREND_STATUSES = ["PROBABLE", "IDENTIFIED", "PROBABLE", "IDENTIFIED", "REJECTED"] as const;
const PCO_STATUSES = ["CLOSED", "INVOICED", "APPROVED", "NEGOTIATING", "SUBMITTED", "DRAFT"] as const;
const PRIORITIES = ["NORMAL", "NORMAL", "HIGH", "LOW", "URGENT"] as const;
const RISK = ["LOW", "MEDIUM", "MEDIUM", "HIGH"] as const;

const num = (prefix: string, n: number) => `${prefix}${String(n).padStart(3, "0")}`;

// ── reset ────────────────────────────────────────────────────────────────

async function wipeProject(projectId: number) {
  const [cvr, fco, rfi, trend, pco] = await Promise.all([
    prisma.changeLog.findMany({ where: { projectId }, select: { id: true } }),
    prisma.fieldChangeOrder.findMany({ where: { projectId }, select: { id: true } }),
    prisma.rfi.findMany({ where: { projectId }, select: { id: true } }),
    prisma.trend.findMany({ where: { projectId }, select: { id: true } }),
    prisma.pco.findMany({ where: { projectId }, select: { id: true } }),
  ]);
  const ids = (l: { id: number }[]) => l.map((x) => x.id);
  const polymorphic = [
    { entityType: "ChangeLog", entityId: { in: ids(cvr) } },
    { entityType: "FieldChangeOrder", entityId: { in: ids(fco) } },
    { entityType: "Rfi", entityId: { in: ids(rfi) } },
    { entityType: "Trend", entityId: { in: ids(trend) } },
    { entityType: "Pco", entityId: { in: ids(pco) } },
  ];
  await prisma.auditEvent.deleteMany({ where: { OR: [{ projectId }, ...polymorphic] } });
  await prisma.notification.deleteMany({ where: { projectId } });
  await prisma.reminderLog.deleteMany({ where: { projectId } });
  await prisma.attachment.deleteMany({ where: { projectId } });
  await prisma.comment.deleteMany({ where: { projectId } });
  await prisma.trend.deleteMany({ where: { projectId } });
  await prisma.fieldChangeOrder.deleteMany({ where: { projectId } });
  await prisma.changeLog.deleteMany({ where: { projectId } });
  await prisma.pco.deleteMany({ where: { projectId } });
  await prisma.rfi.deleteMany({ where: { projectId } });
  await prisma.reportingPeriod.deleteMany({ where: { projectId } });
  await prisma.estimateSnapshot.deleteMany({ where: { projectId } });
  await prisma.fefRow.deleteMany({ where: { projectId } });
  await prisma.estimateVersion.deleteMany({ where: { projectId } });
  await prisma.area.deleteMany({ where: { projectId } });
  await prisma.customFieldDef.deleteMany({ where: { projectId } });
  await prisma.numberSequence.deleteMany({ where: { projectId } });
}

// ── seed one project ─────────────────────────────────────────────────────

async function seedProject(
  t: Target,
  project: { id: number; name: string },
  catalog: Code[],
  roles: RoleBook,
  users: { adminId: number; approverId: number; approverEmail: string },
) {
  const r = rng(t.seed);
  const start = new Date(t.start);
  const pools = Object.fromEntries(t.disciplines.map((d) => [d, poolsFor(catalog, d)]));

  if (!APPLY) {
    const preview = buildVersionRows(t, pools, { r, roles, areaIds: t.areas.map((_, i) => String(i)), projectId: project.id });
    const grants = grantsFor(catalog, preview);
    const totals = accumulateProjectTotals(preview.map(toTotalsRow));
    const direct = Object.values(totals.laborByDigit).reduce((a, b) => a + b, 0) +
      Object.values(totals.materialsByDigit).reduce((a, b) => a + b, 0) + totals.craftSupportLabor;
    console.log(
      `  [${t.size}] ${project.name}: grant ${grants.length} codes; v1 ${preview.length} rows (~$${Math.round(direct).toLocaleString()}); ` +
        `${t.versions} version(s); ${t.areas.length} area(s); ` +
        `CVR ${t.changes.cvr} / FCO ${t.changes.fco} / RFI ${t.changes.rfi} / Trend ${t.changes.trend} / PCO ${t.changes.pco}; ${t.periods} period(s)`,
    );
    const empty = t.disciplines.filter((d) => pools[d].takeOff.length === 0);
    if (empty.length) console.log(`    no active Take Off codes for: ${empty.join(", ")} (skipped)`);
    return;
  }

  console.log(`\n${project.name} (${t.size})`);
  await wipeProject(project.id);

  const areas = [];
  for (const a of t.areas) areas.push(await prisma.area.create({ data: { projectId: project.id, ...a } }));
  const ctx: Ctx = { r, roles, areaIds: areas.map((a) => String(a.id)), projectId: project.id };

  // Versions, built up front so the allow-list can follow what they book to.
  const versionRows: Omit<Row, "versionId">[][] = [buildVersionRows(t, pools, ctx)];
  for (let v = 2; v <= t.versions; v++) versionRows.push(reviseRows(versionRows[v - 2], t, pools, ctx, v - 1));
  const grants = grantsFor(catalog, versionRows.flat());

  await prisma.project.update({
    where: { id: project.id },
    data: {
      description: t.description,
      startDate: start,
      endDate: new Date(t.end),
      allowedFefCbsItems: { set: grants.map((id) => ({ id })) },
      users: { connect: [{ id: users.adminId }, { id: users.approverId }] },
    },
  });
  console.log(`  granted ${grants.length} codes`);

  const subs = await prisma.subcontractor.findMany({ select: { id: true, disciplines: true } });
  for (const s of subs.filter((s) => s.disciplines.some((d) => t.disciplines.includes(d)))) {
    await prisma.subcontractor.update({ where: { id: s.id }, data: { projects: { connect: [{ id: project.id }] } } });
  }

  const versionNames = ["Bid", "Rev A — IFC update", "Rev B — Re-forecast"];
  const versionIds: number[] = [];
  for (let v = 1; v <= t.versions; v++) {
    const version = await prisma.estimateVersion.create({
      data: {
        projectId: project.id,
        versionNumber: v,
        name: versionNames[v - 1] ?? `v${v}`,
        parentVersionId: versionIds[v - 2] ?? null,
      },
    });
    versionIds.push(version.id);
    const rows = versionRows[v - 1].map((row) => ({ ...row, versionId: version.id }));
    for (let i = 0; i < rows.length; i += 500) await prisma.fefRow.createMany({ data: rows.slice(i, i + 500) });
    await prisma.basisInputs.create({
      data: {
        versionId: version.id,
        estimateFactor: fmt(1 + 0.04 * v, 2),
        compositeLaborRate: fmt(r.between(92, 104), 2),
        milestones: milestones(start, new Date(t.end)),
        manpower: t.disciplines
          .filter((d) => pools[d].takeOff.length > 0)
          .map((d) => ({
            discipline: d,
            durationWeeks: String(r.int(6, t.size === "large" ? 40 : 20)),
            avgHeadcount: String(r.int(2, t.size === "large" ? 30 : 12)),
          })),
      },
    });
    console.log(`  v${v}: ${rows.length} estimate rows`);
  }
  await prisma.numberSequence.create({
    data: { projectId: project.id, entityType: "EstimateVersion", prefix: "v", padWidth: 1, lastValue: t.versions },
  });

  // Snapshot of the bid, and of each later version for the large project.
  const snapshotIds: number[] = [];
  for (let v = 1; v <= t.versions; v++) {
    if (v > 1 && t.size !== "large") break;
    const frozen = versionRows[v - 1].map(toTotalsRow);
    const snap = await prisma.estimateSnapshot.create({
      data: {
        projectId: project.id,
        versionId: versionIds[v - 1],
        label: v === 1 ? `As-bid ${t.start}` : `${versionNames[v - 1]} baseline`,
        notes: v === 1 ? "Baseline submitted to the owner." : "Re-baselined after the version was approved.",
        fefRows: frozen as unknown as object,
        basisInputs: { estimateFactor: fmt(1 + 0.04 * v, 2), milestones: [] } as unknown as object,
        totals: accumulateProjectTotals(frozen) as unknown as object,
        rowCount: frozen.length,
        createdById: users.adminId,
        createdAt: addDays(start, (v - 1) * 90),
      },
    });
    snapshotIds.push(snap.id);
  }
  console.log(`  ${snapshotIds.length} snapshot(s)`);

  await seedChanges(t, project.id, versionRows[t.versions - 1], areas.map((a) => a.id), r, users);
  await seedPeriods(t, project.id, snapshotIds[0], versionRows[0], r, users.adminId);
}

function toTotalsRow(row: Omit<Row, "versionId">): ProjectTotalsRow {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  return {
    discipline: row.discipline,
    section: row.section as string,
    cbsCode: s(row.cbsCode),
    area: s(row.area),
    name: s(row.name),
    description: s(row.description),
    shopField: s(row.shopField),
    weldGroupDescription: s(row.weldGroupDescription),
    quantity: s(row.quantity),
    size: s(row.size),
    unit: s(row.unit),
    metallurgyCode: s(row.metallurgyCode),
    boreSize: s(row.boreSize),
    role: s(row.role),
    schedule: s(row.schedule),
    taskCode: s(row.taskCode),
    laborHours: s(row.laborHours),
    laborRate: s(row.laborRate),
    materialCost: s(row.materialCost),
    equipment: s(row.equipment),
    notes: s(row.notes),
    sub: s(row.sub),
  };
}

function milestones(start: Date, end: Date) {
  const span = (end.getTime() - start.getTime()) / 86_400_000;
  const cuts = [0, 0.06, 0.14, 0.26, 0.45, 0.88, 0.95, 1];
  const names = ["Assess", "Select", "Define", "Detailed Engineering", "Construction", "Commissioning", "Closeout"];
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return names.map((event, i) => ({
    event,
    startDate: iso(addDays(start, Math.round(span * cuts[i]))),
    endDate: iso(addDays(start, Math.round(span * cuts[i + 1]) - 1)),
  }));
}

async function seedChanges(
  t: Target,
  projectId: number,
  rows: Omit<Row, "versionId">[],
  areaIds: number[],
  r: Rng,
  users: { adminId: number; approverId: number; approverEmail: string },
) {
  const takeOffs = rows.filter((x) => x.section === "TAKE_OFF");
  const areaNames = t.areas.map((a) => a.name);
  const subject = () => {
    const row = r.pick(takeOffs);
    const i = r.int(0, areaIds.length - 1);
    return {
      discipline: row.discipline,
      code: String(row.cbsCode),
      vars: { item: String(row.name).toLowerCase(), area: areaNames[i] },
      area: String(areaIds[i]),
    };
  };
  const at = <T,>(list: readonly T[], i: number) => list[i % list.length];
  const money = (lo: number, hi: number) => round(r.between(lo, hi) * (t.size === "large" ? 2.2 : t.size === "medium" ? 1.3 : 0.7), 50);

  // RFIs.
  const rfiIds: number[] = [];
  for (let i = 0; i < t.changes.rfi; i++) {
    const s = subject();
    const tpl = at(RFI_TEMPLATES, i);
    const status = at(RFI_STATUSES, i);
    const opened = r.int(5, 200);
    const answered = status === "ANSWERED" || status === "CLOSED" ? r.int(1, Math.max(2, opened - 3)) : undefined;
    const rfi = await prisma.rfi.create({
      data: {
        projectId,
        rfiNumber: num("RFI-", i + 1),
        subject: fill(tpl.s, s.vars),
        question: fill(tpl.q, s.vars),
        status,
        priority: at(PRIORITIES, i + 1),
        discipline: s.discipline,
        cbsCodes: [s.code],
        locationArea: s.area,
        drawingRefs: [`${s.discipline.slice(0, 1).toUpperCase()}-${r.int(100, 599)}`],
        specRefs: [],
        suspectsCostImpact: r.chance(0.5),
        suspectsScheduleImpact: r.chance(0.4),
        initiatedBy: r.pick(PEOPLE.super),
        assignedTo: r.pick(PEOPLE.assignee),
        initiatedAt: daysAgo(opened),
        // Some open ones past due, for the reminders and overdue badges.
        dueDate: status === "DRAFT" ? null : addDays(daysAgo(opened), r.int(5, 14)),
        response: answered !== undefined ? "Response issued; see attached sketch and revised detail." : "",
        answeredBy: answered !== undefined ? "eor@firm.example" : "",
        answeredAt: answered !== undefined ? daysAgo(answered) : null,
        closedAt: status === "CLOSED" && answered !== undefined ? daysAgo(Math.max(0, answered - 2)) : null,
        createdById: users.adminId,
      },
    });
    rfiIds.push(rfi.id);
  }

  // CVRs.
  const cvrs: { id: number; status: string; cost: number }[] = [];
  for (let i = 0; i < t.changes.cvr; i++) {
    const s = subject();
    const tpl = at(CVR_TEMPLATES, i);
    const status = at(CVR_STATUSES, i);
    const requested = r.int(5, 220);
    const decided = ["EXECUTED", "APPROVED", "REJECTED"].includes(status);
    const cost = i === t.changes.cvr - 1 && t.size !== "small" ? -money(2000, 8000) : money(4000, 60000);
    const cvr = await prisma.changeLog.create({
      data: {
        projectId,
        cvrNumber: num("CVR-", i + 1),
        title: fill(tpl.t, s.vars),
        description: fill(tpl.d, s.vars),
        status,
        type: tpl.type,
        discipline: s.discipline,
        cbsCodes: [s.code],
        originator: users.approverEmail,
        costImpact: cost,
        scheduleDaysImpact: r.int(-2, 10),
        laborHoursImpact: round(Math.abs(cost) / 110, 1),
        riskLevel: at(RISK, i),
        reasonCode: tpl.reason,
        requestedAt: daysAgo(requested),
        approver: decided ? users.approverEmail : "",
        approvedAt: decided ? daysAgo(r.int(1, Math.max(2, requested - 3))) : null,
        area: s.area,
        createdById: users.approverId,
      },
    });
    cvrs.push({ id: cvr.id, status, cost });
  }

  // FCOs — the first two feed CVRs, a couple come from RFIs.
  const fcoIds: number[] = [];
  for (let i = 0; i < t.changes.fco; i++) {
    const s = subject();
    const tpl = at(FCO_TEMPLATES, i);
    const linkedCvr = i < 2 ? cvrs[i] : undefined;
    const fco = await prisma.fieldChangeOrder.create({
      data: {
        projectId,
        fcoNumber: num("FCO-", i + 1),
        title: fill(tpl.t, s.vars),
        description: fill(tpl.d, s.vars),
        status: linkedCvr ? "LINKED_TO_CVR" : at(FCO_STATUSES, i),
        originType: tpl.o,
        priority: at(PRIORITIES, i),
        discipline: s.discipline,
        cbsCodes: [s.code],
        locationArea: s.area,
        initiatedBy: r.pick(PEOPLE.super),
        estimatedCost: money(1500, 30000),
        estimatedHours: r.int(0, 160),
        workStopped: i === t.changes.fco - 1,
        reasonNarrative: fill(tpl.d, s.vars) + " Crew documented on the daily report.",
        initiatedAt: daysAgo(r.int(1, 210)),
        linkedCvrId: linkedCvr?.id ?? null,
        linkedRfiId: tpl.o === "RFI_RESPONSE" && rfiIds.length ? r.pick(rfiIds) : null,
        createdById: users.adminId,
      },
    });
    fcoIds.push(fco.id);
  }

  // Trends — linked to the RFI / FCO that raised them; one converted to a CVR.
  for (let i = 0; i < t.changes.trend; i++) {
    const s = subject();
    const tpl = at(TREND_TEMPLATES, i);
    const converted = i === t.changes.trend - 1 && t.size !== "small";
    const status = converted ? "CONVERTED" : at(TREND_STATUSES, i);
    const likely = money(6000, 70000);
    const identified = r.int(3, 120);
    await prisma.trend.create({
      data: {
        projectId,
        trendNumber: num("TR-", i + 1),
        title: fill(tpl.t, s.vars),
        description: fill(tpl.d, s.vars),
        status,
        priority: at(PRIORITIES, i + 2),
        discipline: s.discipline,
        cbsCodes: [s.code],
        locationArea: s.area,
        probability: status === "PROBABLE" ? 0.75 : status === "IDENTIFIED" ? 0.4 : 1,
        costLow: round(likely * 0.6, 50),
        costLikely: likely,
        costHigh: round(likely * 1.6, 50),
        scheduleDaysImpact: r.int(0, 12),
        reasonNarrative: fill(tpl.d, s.vars) + " Booked so the forecast carries the exposure.",
        notes: "",
        identifiedAt: daysAgo(identified),
        neededBy: addDays(daysAgo(identified), r.int(14, 45)),
        closedAt: ["CONVERTED", "REJECTED"].includes(status) ? daysAgo(r.int(1, Math.max(2, identified - 1))) : null,
        linkedRfiId: i % 2 === 0 && rfiIds.length ? rfiIds[i % rfiIds.length] : null,
        linkedFcoId: i % 3 === 1 && fcoIds.length ? fcoIds[i % fcoIds.length] : null,
        linkedCvrId: converted ? (cvrs.find((c) => c.status === "APPROVED")?.id ?? null) : null,
        initiatedBy: r.pick([...PEOPLE.eng, ...PEOPLE.super]),
        createdById: users.approverId,
      },
    });
  }

  // PCOs bundle the approved / executed CVRs, two at a time.
  const billable = cvrs.filter((c) => c.status === "EXECUTED" || c.status === "APPROVED");
  for (let i = 0; i < t.changes.pco; i++) {
    const status = at(PCO_STATUSES, i);
    const bundle = billable.slice(i * 2, i * 2 + 2);
    const requested = bundle.reduce((s, c) => s + c.cost, 0) || money(5000, 30000);
    const owner = r.pick(PEOPLE.owner);
    const submitted = status === "DRAFT" ? undefined : r.int(10, 150);
    const approved = ["APPROVED", "INVOICED", "CLOSED"].includes(status) && submitted ? r.int(5, submitted - 2) : undefined;
    const invoiced = ["INVOICED", "CLOSED"].includes(status) && approved ? r.int(2, approved - 1) : undefined;
    const closed = status === "CLOSED" && invoiced ? r.int(1, Math.max(1, invoiced - 1)) : undefined;
    const pco = await prisma.pco.create({
      data: {
        projectId,
        pcoNumber: num("PCO-", i + 1),
        ownerReference: status === "DRAFT" ? "" : `OWNER-CO-${String(i + 3).padStart(2, "0")}`,
        title: bundle.length ? `Change bundle ${i + 1}: ${bundle.length} CVR${bundle.length === 1 ? "" : "s"}` : `Pending change ${i + 1}`,
        description: "Owner change request bundling the internally approved CVRs.",
        status,
        priority: "NORMAL",
        requestedAmount: Math.round(requested * 1.12),
        approvedAmount: approved !== undefined ? Math.round(requested * r.between(1.02, 1.12)) : 0,
        scheduleDaysImpact: r.int(0, 8),
        ownerRepName: owner.name,
        ownerRepEmail: owner.email,
        reasonNarrative: "Cost basis from the linked CVRs plus markup per the contract.",
        notes: "",
        invoiceNumber: invoiced !== undefined ? `AR-2026-${String(r.int(10, 99)).padStart(3, "0")}` : "",
        initiatedBy: r.pick(PEOPLE.pm),
        submittedAt: submitted !== undefined ? daysAgo(submitted) : null,
        approvedAt: approved !== undefined ? daysAgo(approved) : null,
        invoicedAt: invoiced !== undefined ? daysAgo(invoiced) : null,
        paidAt: closed !== undefined ? daysAgo(closed) : null,
        closedAt: closed !== undefined ? daysAgo(closed) : null,
        createdById: users.approverId,
      },
    });
    if (bundle.length) {
      await prisma.changeLog.updateMany({ where: { id: { in: bundle.map((c) => c.id) } }, data: { linkedPcoId: pco.id } });
    }
  }

  const seqs = [
    ["ChangeLog", "CVR-", t.changes.cvr],
    ["FieldChangeOrder", "FCO-", t.changes.fco],
    ["Rfi", "RFI-", t.changes.rfi],
    ["Trend", "TR-", t.changes.trend],
    ["Pco", "PCO-", t.changes.pco],
  ] as const;
  for (const [entityType, prefix, lastValue] of seqs) {
    await prisma.numberSequence.create({ data: { projectId, entityType, prefix, padWidth: 3, lastValue } });
  }
  console.log(
    `  CVR ${t.changes.cvr}, FCO ${t.changes.fco}, RFI ${t.changes.rfi}, Trend ${t.changes.trend}, PCO ${t.changes.pco}`,
  );
}

/**
 * Monthly reporting periods against the bid baseline. Buckets are discipline
 * ids (the current EVM scheme); progress follows an S-curve with a little
 * per-discipline cost variance so CPI / SPI read as a real job does.
 */
async function seedPeriods(
  t: Target,
  projectId: number,
  baselineSnapshotId: number,
  rows: Omit<Row, "versionId">[],
  r: Rng,
  adminId: number,
) {
  const { L1_TO_DISCIPLINE, DIGIT_TO_DISCIPLINE } = await import("../src/config/disciplines-data");
  const totals = accumulateProjectTotals(rows.map(toTotalsRow));
  const bac: Record<string, number> = {};
  for (const [l1, v] of [...Object.entries(totals.laborByL1), ...Object.entries(totals.materialsByL1)]) {
    const key = L1_TO_DISCIPLINE[l1] ?? DIGIT_TO_DISCIPLINE[l1[0]];
    if (key && v) bac[key] = (bac[key] ?? 0) + v;
  }
  const buckets = Object.keys(bac);
  const costFactor = Object.fromEntries(buckets.map((b) => [b, r.between(0.92, 1.12)]));
  const lag = Object.fromEntries(buckets.map((b) => [b, r.between(0, 0.25)]));
  const start = new Date(t.start);
  const end = new Date(t.end);
  const span = end.getTime() - start.getTime();
  const sCurve = (x: number) => 1 / (1 + Math.exp(-10 * (x - 0.5)));

  for (let i = 0; i < t.periods; i++) {
    const dataDate = new Date(start.getFullYear(), start.getMonth() + i + 1, 0);
    if (dataDate > new Date()) break;
    const elapsed = Math.min(1, (dataDate.getTime() - start.getTime()) / span);
    const period = await prisma.reportingPeriod.create({
      data: {
        projectId,
        label: dataDate.toLocaleString("en-US", { month: "long", year: "numeric" }),
        dataDate,
        baselineSnapshotId,
        createdById: adminId,
        createdAt: dataDate,
      },
    });
    await prisma.periodMeasurement.createMany({
      data: buckets.map((bucket) => {
        const pct = Math.max(0, Math.min(1, sCurve(Math.max(0, elapsed - lag[bucket]))  - sCurve(0)));
        return {
          periodId: period.id,
          bucket,
          percentComplete: Number(pct.toFixed(3)),
          actualCost: Math.round(bac[bucket] * pct * costFactor[bucket]),
          plannedValueOverride: null,
          notes: "",
        };
      }),
    });
  }
  console.log(`  reporting periods through ${Math.min(t.periods, monthsSince(start))} month(s), ${buckets.length} EVM buckets`);
}

const monthsSince = (d: Date) => {
  const now = new Date();
  return (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
};

// ── main ─────────────────────────────────────────────────────────────────

async function demoUsers() {
  const find = (clerkId: string) => prisma.user.findUnique({ where: { clerkId }, select: { id: true, email: true } });
  const [admin, approver] = await Promise.all([find("seed-test-admin"), find("seed-test-approver")]);
  const fallback = await prisma.user.findFirst({ where: { role: "ADMINISTRATOR" }, select: { id: true, email: true } });
  const a = admin ?? fallback;
  const b = approver ?? a;
  if (!a || !b) throw new Error("No administrator user to attribute seeded records to.");
  return { adminId: a.id, approverId: b.id, approverEmail: b.email };
}

async function main() {
  console.log(APPLY ? "Reseeding demo projects (writing)." : "Plan only — pass --apply to write.\n");
  const [catalog, roles, users] = await Promise.all([loadCatalog(), loadRoles(), demoUsers()]);
  console.log(`Catalog: ${catalog.length} active codes; ${roles.length} roles.`);

  for (const t of TARGETS) {
    const matches = await prisma.project.findMany({ where: { displayId: t.displayId }, select: { id: true, name: true, displayId: true } });
    if (matches.length !== 1) {
      console.log(`  skip ${t.displayId}: ${matches.length} projects carry that id`);
      continue;
    }
    if (matches[0].displayId === "DEMO") throw new Error("Refusing to touch the DEMO project.");
    await seedProject(t, matches[0], catalog, roles, users);
  }
  console.log(APPLY ? "\nDone." : "\nNothing written.");
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (err) => {
    console.error(err);
    await prisma.$disconnect();
    process.exit(1);
  });
