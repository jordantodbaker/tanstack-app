/**
 * A made-up estimate laid out like a HeavyBid export, for trying the import.
 *
 * It has what a real report has and the import must cope with: a title block
 * above the headings, columns to ignore, labor split from its burden, a line
 * carrying more than one kind of cost, and a grand total that must not be
 * imported as a cost. Sibling codes are included so there is something to
 * roll up.
 */

type SampleLine = {
  item: string;
  code: string;
  qty: number;
  hours?: number;
  labor?: number;
  burden?: number;
  material?: number;
  equipment?: number;
  sub?: number;
};

const LINES: readonly SampleLine[] = [
  // Civil
  {
    item: "100",
    code: "150-05-0000-00-L",
    qty: 1200,
    hours: 48,
    labor: 2400,
    burden: 960,
    equipment: 3600,
  },
  {
    item: "100",
    code: "150-10-0000-00-L",
    qty: 4500,
    hours: 180,
    labor: 9000,
    burden: 3600,
    equipment: 13500,
  },
  { item: "100", code: "150-15-0000-00-S", qty: 800, sub: 14400 },
  { item: "100", code: "144-10-0000-00-E", qty: 18500, equipment: 18500 },
  // Concrete
  {
    item: "200",
    code: "250-05-1005-00-L",
    qty: 2600,
    hours: 260,
    labor: 13000,
    burden: 5200,
  },
  {
    item: "200",
    code: "250-05-1020-00-L",
    qty: 2600,
    hours: 390,
    labor: 19500,
    burden: 7800,
  },
  {
    item: "200",
    code: "250-05-1030-00-L",
    qty: 2600,
    hours: 130,
    labor: 6500,
    burden: 2600,
  },
  { item: "200", code: "241-10-0000-00-M", qty: 22, material: 30800 },
  { item: "200", code: "241-20-0000-00-M", qty: 340, material: 61200 },
  // Piping
  {
    item: "300",
    code: "650-LB-12FB-ST-L",
    qty: 640,
    hours: 512,
    labor: 28160,
    burden: 11264,
  },
  {
    item: "300",
    code: "650-LB-12ER-ST-L",
    qty: 640,
    hours: 768,
    labor: 42240,
    burden: 16896,
  },
  { item: "300", code: "641-05-1000-00-M", qty: 640, material: 51200 },
  { item: "300", code: "641-05-3000-00-M", qty: 12, material: 38400 },
  { item: "300", code: "641-05-5000-00-M", qty: 64, material: 9600 },
  { item: "300", code: "644-10-0000-00-E", qty: 320, equipment: 24000 },
  { item: "300", code: "644-20-0000-00-S", qty: 80, sub: 16000 },
  // Electrical
  {
    item: "400",
    code: "750-10-0000-00-L",
    qty: 2,
    hours: 160,
    labor: 8800,
    burden: 3520,
  },
  { item: "400", code: "750-10-0000-00-M", qty: 2, material: 185000 },
  { item: "400", code: "744-10-0000-00-E", qty: 40, equipment: 3000 },
];

export const SAMPLE_CODES = LINES.map((l) => l.code);

const HEADINGS = [
  "Biditem",
  "Cost Code",
  "Description",
  "Quantity",
  "Unit",
  "Man Hours",
  "Labor",
  "Burden",
  "Perm Material",
  "Equipment",
  "Subcontract",
  "Unit Cost",
  "Total Cost",
] as const;

/** The codes the CBS offers now; a sample line on any other is left out. */
export type SampleItem = { displayCode: string; name: string; uom: string };

/** The sample's cells, row by row. */
export function buildSampleGrid(
  items: readonly SampleItem[],
): (string | number)[][] {
  const byCode = new Map(items.map((i) => [i.displayCode, i]));
  // Hours, labor, burden, material, equipment, sub, then the line total.
  const sums = [0, 0, 0, 0, 0, 0, 0];
  const body = LINES.flatMap((l) => {
    const item = byCode.get(l.code);
    if (!item) return [];
    const costs = [l.labor, l.burden, l.material, l.equipment, l.sub];
    const total = costs.reduce<number>((n, c) => n + (c ?? 0), 0);
    [l.hours, ...costs, total].forEach((n, i) => (sums[i] += n ?? 0));
    const blank = (n: number | undefined) => n ?? "";
    return [
      [
        l.item,
        l.code,
        item.name,
        l.qty,
        item.uom,
        blank(l.hours),
        ...costs.map(blank),
        Math.round((total / l.qty) * 100) / 100,
        total,
      ],
    ];
  });
  const [hours, ...money] = sums;
  return [
    ["SAMPLE ESTIMATE - made-up figures for trying the import"],
    ["Cost Code Summary"],
    [],
    [...HEADINGS],
    ...body,
    ["", "", "Grand Total", "", "", hours, ...money.slice(0, 5), "", money[5]],
  ];
}
