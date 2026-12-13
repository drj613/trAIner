import { test, expect, type Page } from "@playwright/test";
import { seedDemoIfNeeded, clearDb, waitForIdb, finishWorkout } from "./helpers";

// ---------------------------------------------------------------------------
// Helpers local to this spec
// ---------------------------------------------------------------------------

async function openHistoryDrawer(page: Page) {
  await page.getByRole("button", { name: /history for/i }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
}

test("a deload keeps the previous weight for an unlisted exercise after import and reload", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  const name = "Seated twin pulley press";
  await page.goto("import");
  await page.locator("textarea").fill(JSON.stringify({
    title: "Training block", weeks: 2,
    days: [{ day: 1, title: "Upper", sections: [{ type: "strength", name: "Main", groups: [
      { type: "single", exercises: [{ name, sets: 1, reps: "8", unit: "kg", variants: [
        { weeks: [2], reps: "5", load: "RPE 6" },
      ] }] },
    ] }] }],
  }));
  await page.getByRole("button", { name: /validate/i }).click();
  await page.getByRole("button", { name: "Keep as custom" }).click();
  await page.getByRole("button", { name: /review import/i }).click();
  await page.getByRole("button", { name: /save program/i }).click();
  await expect(page.getByRole("heading", { name: "Training block" })).toBeVisible();
  await page.goto("today");
  const cell = page.locator('input[id^="cell-"]').first();
  await cell.fill("22.5kgx8");
  await cell.blur();
  await finishWorkout(page, { review: false });
  await page.getByRole("button", { name: "Continue to next day" }).click();
  await expect(page.locator(".wk-ex-rx").first()).toContainText("RPE 6");
  await page.reload();
  await openHistoryDrawer(page);
  const previous = page.getByRole("button", { name: "22.5 kg × 8" });
  await expect(previous).toBeVisible();
  await expect(page.getByTestId("history-row")).toHaveCount(1);
  await previous.click();
  await expect(page.getByLabel("Reps", { exact: true })).toHaveValue("8");
  await expect(cell).toHaveValue("");
});

// ---------------------------------------------------------------------------
// Exercise History suite — serial mode so tests share seeded DB state
// ---------------------------------------------------------------------------

test.describe("Exercise history", () => {
  test.describe.configure({ mode: "serial" });

  let sharedPage: Page;

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext();
    sharedPage = await ctx.newPage();
    // Navigate first so IDB is accessible, then clear and re-seed
    await sharedPage.goto("today");
    await clearDb(sharedPage);
    await seedDemoIfNeeded(sharedPage);
  });

  test.afterAll(async () => {
    await sharedPage.context().close();
  });

  // 1. history drawer opens on history button click
  test("history drawer opens on history button click", async () => {
    await openHistoryDrawer(sharedPage);
    await expect(sharedPage.getByRole("dialog")).toBeVisible();
    // close before next test
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 2. history drawer closes on Escape
  test("history drawer closes on Escape", async () => {
    await openHistoryDrawer(sharedPage);
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 3. history drawer closes on backdrop click
  test("history drawer closes on backdrop click", async () => {
    await openHistoryDrawer(sharedPage);
    await sharedPage.getByTestId("history-drawer-backdrop").click({ position: { x: 10, y: 10 } });
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 4. drawer shows "No history yet" before any workout is logged
  // (must run BEFORE tests 5-7 which log workouts)
  test('drawer shows "No history yet" before any workout is logged', async () => {
    await openHistoryDrawer(sharedPage);
    await expect(
      sharedPage.getByRole("dialog").getByText("No history yet for this exercise.")
    ).toBeVisible();
    // close before logging tests
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 5. drawer shows today's session after logging
  test("drawer shows today's session after logging", async () => {
    // Log first exercise set
    const firstInput = sharedPage.locator('input[id^="cell-"]').first();
    await firstInput.fill("80x5");
    await firstInput.blur();
    await waitForIdb(sharedPage);

    // Finish workout and wait for saved confirmation
    await finishWorkout(sharedPage);
    await expect(
      sharedPage.getByRole("button", { name: /finish workout/i }),
    ).toHaveText(/saved/i, { timeout: 3000 });

    // Open history for first exercise (Banded Face Pulls)
    await openHistoryDrawer(sharedPage);

    // Drawer now formats the local date as e.g. "Apr 22 (Wed)".
    const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const now = new Date();
    const label = `${MONTHS[now.getMonth()]} ${now.getDate()} (${WEEKDAYS[now.getDay()]})`;
    await expect(sharedPage.getByRole("dialog").getByText(label)).toBeVisible({ timeout: 3000 });

    // Workouts and entries are counted separately now. One workout, one entry —
    // the header used to call one entry "1 session" and a second entry in the
    // same workout "2 sessions".
    await expect(sharedPage.getByRole("dialog").getByText("1 workout · 1 entry")).toBeVisible();

    // The performed label is the row's primary text, and this exercise has only
    // one version in history, so no version filter is offered.
    await expect(sharedPage.getByTestId("history-row")).toHaveCount(1);
    await expect(sharedPage.getByLabel("Filter by version")).toHaveCount(0);

    // close drawer
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 6. drawer shows correct set labels
  test("drawer shows correct set labels", async () => {
    // State from test 5: first exercise (Banded Face Pulls) has 1 session with "80x5"
    // Open history drawer for first exercise and verify set label is visible
    await openHistoryDrawer(sharedPage);
    await expect(sharedPage.getByRole("dialog").getByText("80x5")).toBeVisible();
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });

    // Also log a second set on the same exercise and verify its label too
    const inputs = sharedPage.locator('input[id^="cell-"]');
    const secondInput = inputs.nth(1);
    await secondInput.fill("85x3");
    await secondInput.blur();
    // The cell autosave is debounced (1.5s) — wait for it to flush to IDB.
    await sharedPage.waitForTimeout(1700);
    await waitForIdb(sharedPage);

    // Both set labels should appear in the session row
    await openHistoryDrawer(sharedPage);
    await expect(sharedPage.getByRole("dialog").getByText("80x5")).toBeVisible();
    await expect(sharedPage.getByRole("dialog").getByText("85x3")).toBeVisible();

    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });

  // 7. volume column shows calculated total
  test("volume column shows calculated total", async () => {
    // Session volume from tests 5–6: 80x5 + 85x3 = 655
    await openHistoryDrawer(sharedPage);
    await expect(
      sharedPage.getByRole("dialog").getByText("655", { exact: true })
    ).toBeVisible();
    // Both sets were logged in ONE workout, so they are one block with one
    // volume total — not two rows repeating the same date.
    await expect(sharedPage.getByTestId("history-workout")).toHaveCount(1);
    await sharedPage.keyboard.press("Escape");
    await expect(sharedPage.getByRole("dialog")).not.toBeVisible({ timeout: 2000 });
  });
});

test.describe("Mid-workout history on a phone", () => {
  test.use({ viewport: { width: 360, height: 720 }, hasTouch: true, isMobile: true });

  test("tapping the lift shows previous loads and preserves the set being logged", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
    await page.clock.setFixedTime(new Date("2026-06-08T15:00:00-04:00"));
    await seedDemoIfNeeded(page);
    const cells = page.locator('input[id^="cell-"]');
    await cells.nth(0).fill("185lb x5");
    await cells.nth(1).fill("82.5kg x6");
    await cells.nth(1).blur();
    await finishWorkout(page);

    await page.clock.setFixedTime(new Date("2026-06-15T15:00:00-04:00"));
    await page.reload();
    await page.getByRole("button", { name: "Start new session" }).tap();
    await cells.first().fill("190x4");
    await cells.first().blur();
    await expect(page.getByRole("status").filter({ hasText: /saved/i })).toBeVisible();

    await page.locator(".wk-ex-name").first().tap();
    const dialog = page.getByRole("dialog", { name: /history for/i });
    const last = dialog.getByRole("region", { name: "Previous session" });
    await expect(last.getByText("185 lb × 5")).toBeInViewport();
    await expect(last.getByText("82.5 kg × 6")).toBeInViewport();
    await expect(dialog.getByTestId("history-workout")).toHaveCount(1);
    await expect(dialog).not.toContainText("190");
    await dialog.getByRole("button", { name: "Close history" }).tap();
    await expect(cells.first()).toHaveValue("190x4");
  });
});
