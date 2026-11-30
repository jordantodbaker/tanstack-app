import { openApp, BASE } from "./session.mjs";

/**
 * Regression check for what unit tests cannot see: whether a dropdown, menu
 * or popover is actually PAINTED on top, and whether pages render at all.
 *
 *   node scripts/browser/verify-overlays.mjs            (dev server running)
 *   BROWSER_TEST_BASE_URL=http://localhost:3101 node scripts/browser/verify-overlays.mjs
 *
 * Why it exists. The take-off Name dropdown was "fixed" on 2026-10-08 by
 * drawing its list at `position: fixed; z-index: 50`, and a unit test checked
 * those classes. But the Name column is frozen: its cells are sticky with
 * z-index 10, which makes each one a stacking context, and anything drawn
 * inside one paints at the cell's level whatever its own z-index. The list sat
 * under the frozen cells of the rows below until 2026-11-30. happy-dom
 * computes no layout and paints nothing, so no unit test could have caught it.
 * This asks the real browser what is on top (`elementFromPoint`) at several
 * points of every open overlay.
 *
 * It also visits each main page and fails on an error screen or a console
 * error — the 2026-11-30 "Cannot access 'requireUser' before initialization"
 * showed only in a real browser, on a dev server's first load.
 *
 * Read-only by design: it opens and closes overlays but never picks a grid
 * value, sorts, or saves a dialog. Grid edits autosave; a check that changed
 * the estimate would be worse than none.
 */

const PROJECT_ID = process.env.PROJECT_ID ?? "1";
const ROUTES = [
  "/",
  "/dashboard",
  "/summary",
  "/civil",
  "/piping",
  "/steel",
  "/materials",
  "/validation",
  "/setup",
  "/project-cost-codes",
  "/basis",
  "/changelog",
  "/fco-log",
  "/rfis",
  "/trends",
  "/pco",
  "/reporting",
  "/help",
];

const app = await openApp({ width: 1500, height: 900 });
const { page, consoleErrors } = app;
const failures = [];
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "  ok  " : "  FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
  if (!ok) failures.push(label);
};

/**
 * Is `selector`'s element the top-most thing at points across it, and fully
 * on screen? Samples a 3×3 grid inset from the edges.
 */
const onTop = (selector) =>
  page.evaluate((sel) => {
    const el = [...document.querySelectorAll(sel)].at(-1);
    if (!el) return { open: false };
    const r = el.getBoundingClientRect();
    const covered = [];
    for (const fx of [0.2, 0.5, 0.8]) {
      for (const fy of [0.2, 0.5, 0.8]) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !el.contains(hit)) {
          covered.push(hit ? `${hit.tagName.toLowerCase()}.${String(hit.className).split(" ")[0]}` : "nothing");
        }
      }
    }
    return {
      open: true,
      covered,
      onScreen: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth,
    };
  }, selector);

const expectOnTop = async (label, selector) => {
  const s = await onTop(selector);
  if (!s.open) return check(false, label, "did not open");
  check(s.covered.length === 0 && s.onScreen, label,
    s.covered.length ? `covered by ${[...new Set(s.covered)].join(", ")}` : s.onScreen ? "" : "off screen");
};

// A searchable list, however it is drawn: the element holding its search box.
const POPOVER = "div:has(> input[placeholder='Search…'])";
const RADIX_SELECT = "[data-slot=select-content], [role=listbox]";
const GRID_MENU = "div.fixed.z-50";

try {
  await page.evaluate((id) => {
    localStorage.setItem("selectedProjectId", id);
    document.cookie = `selectedProjectId=${id}; path=/`;
  }, PROJECT_ID);

  // ── Pages render ──
  console.log("\nPages");
  for (const route of ROUTES) {
    const before = consoleErrors.length;
    await page.goto(BASE + route, { waitUntil: "networkidle" });
    await page.waitForTimeout(800);
    const crashed = await page.locator("text=Something went wrong").count();
    const errors = consoleErrors.slice(before);
    check(!crashed && errors.length === 0, `renders ${route}`,
      crashed ? "error screen" : errors.length ? errors[0].slice(0, 120) : "");
  }

  // ── Take-off grid ──
  console.log("\nTake-off grid (civil)");
  await page.goto(BASE + "/civil", { waitUntil: "networkidle" });
  await page.locator("table tbody tr").first().waitFor();
  // Data columns are numbered after the row-number gutter, hence the - 1.
  const colOf = (re) =>
    page
      .locator("table thead tr")
      .last()
      .locator("th")
      .evaluateAll(
        (ths, src) =>
          ths.findIndex((th) => new RegExp(src).test(th.textContent?.trim() ?? "")) - 1,
        re.source,
      );
  const nameCol = await colOf(/^Name/);
  const pickers = page.locator(`td[data-col='${nameCol}'] button`);

  // Frozen column, top row: the original bug.
  await pickers.first().click();
  await page.waitForTimeout(300);
  await expectOnTop("Name list over the frozen rows below", POPOVER);
  await page.keyboard.press("Escape");

  // Frozen column, a low row: must flip upward and stay on screen.
  const lowIndex = Math.max(0, (await pickers.count()) - 1);
  await pickers.nth(lowIndex).scrollIntoViewIfNeeded();
  await pickers.nth(lowIndex).click();
  await page.waitForTimeout(300);
  await expectOnTop("Name list from the last visible row", POPOVER);
  await page.keyboard.press("Escape");

  // A non-frozen dropdown cell (Area / Role / Schedule).
  const cellSelect = page.locator("table tbody td").filter({ hasText: "-- Select --" }).first();
  if (await cellSelect.count()) {
    await cellSelect.click();
    await page.waitForTimeout(400);
    // Display-until-edit: the first click mounts the real Radix trigger.
    const trigger = cellSelect.locator("button, [role=combobox]").first();
    if (await page.locator(RADIX_SELECT).count() === 0 && (await trigger.count())) {
      await trigger.click();
      await page.waitForTimeout(400);
    }
    await expectOnTop("cell dropdown (Area / Role)", RADIX_SELECT);
    await page.keyboard.press("Escape");
  } else {
    check(false, "cell dropdown (Area / Role)", "no '-- Select --' cell found");
  }

  // Right-click menu, on a text cell and on a dropdown cell. Until
  // 2026-11-30 a right-click focused a dropdown cell, which opened its list
  // instead of the menu.
  const rightClick = async (label, col) => {
    const cell = page.locator(`td[data-row='1'][data-col='${col}']`);
    await cell.click({ button: "right", position: { x: 5, y: 5 } });
    await page.waitForTimeout(300);
    check(
      (await page.locator(RADIX_SELECT).count()) === 0,
      `right-click on ${label} leaves its dropdown shut`,
    );
    await expectOnTop(`grid right-click menu on ${label}`, GRID_MENU);
    await page.keyboard.press("Escape");
    await page.mouse.click(5, 5);
    await page.waitForTimeout(200);
  };
  await rightClick("a text cell", await colOf(/^Description/));
  await rightClick("a dropdown cell", await colOf(/^Area/));

  // ── Record dialog ──
  console.log("\nChange Log dialog");
  await page.goto(BASE + "/changelog", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /^new/i }).first().click();
  const dialog = page.getByRole("dialog").first();
  await dialog.waitFor();

  const multi = dialog.getByText("Search CBS items…").first();
  await multi.scrollIntoViewIfNeeded();
  await multi.click();
  await page.waitForTimeout(400);
  await expectOnTop("Affected CBS Codes list", POPOVER);
  // Scrolls inside the dialog's scroll lock.
  await page.keyboard.type("pipe");
  await page.waitForTimeout(1500);
  const list = page.locator(`${POPOVER} ul`).last();
  const box = await list.boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(300);
    check((await list.evaluate((e) => e.scrollTop)) > 0, "wheel scrolls the list inside the dialog");
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  check(await dialog.isVisible(), "Escape closes the list, not the dialog");

  await dialog.getByRole("tab", { name: /build/i }).first().click();
  await dialog.getByRole("button", { name: /add line/i }).first().click();
  await page.waitForTimeout(300);
  await dialog.getByText("— CBS item —").first().click();
  await page.waitForTimeout(400);
  await expectOnTop("cost buildup CBS list", POPOVER);
  const focusInList = await page.evaluate(
    (sel) => !!document.activeElement?.closest(sel),
    POPOVER,
  );
  check(focusInList, "the list's search box keeps focus inside the dialog");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape"); // and the dialog, unsaved
} catch (e) {
  check(false, "script ran to the end", e.message.split("\n")[0]);
} finally {
  await app.close();
}

console.log(
  failures.length
    ? `\n${failures.length} problem(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`
    : "\nAll overlay and page checks passed.",
);
process.exit(failures.length ? 1 : 0);
