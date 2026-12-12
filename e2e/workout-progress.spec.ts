import { test, expect } from "@playwright/test";
import { finishWorkout, seedDemoIfNeeded } from "./helpers";

test.use({ viewport: { width: 360, height: 720 }, hasTouch: true, isMobile: true });

test("compare two workouts, inspect the exact rep record and revisit the first session", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await page.clock.setFixedTime(new Date("2026-06-08T15:00:00-04:00"));
  await seedDemoIfNeeded(page);
  const cell = page.locator('input[id^="cell-"]').first();
  await cell.fill("85kg x6");
  await cell.blur();
  await finishWorkout(page);

  await page.clock.setFixedTime(new Date("2026-06-15T15:00:00-04:00"));
  await page.reload();
  await page.getByRole("button", { name: "Start new session" }).tap();
  await cell.fill("85kg x8");
  await cell.blur();
  await finishWorkout(page, { review: false });

  const summary = page.getByRole("region", { name: "Changes since last time" });
  await summary.getByText("+2 reps at 85 kg").tap();
  await expect(summary.getByText("85 kg × 6")).toBeVisible();
  await expect(summary.getByText("85 kg × 8")).toBeVisible();
  await page.getByRole("button", { name: "Review session" }).tap();

  await page.getByRole("link", { name: "History", exact: true }).tap();
  await page.getByRole("button", { name: /^Squat\b/ }).tap();
  const panel = page.getByTestId("version-summary");
  await expect(panel.getByText("85 kg × 8")).toBeVisible();
  await panel.getByLabel("Exact rep count").fill("6");
  await expect(panel.getByText("Jun 8, 2026")).toBeVisible();
  await page.getByRole("button", { name: "History index" }).tap();
  await page.getByRole("button", { name: "Sessions", exact: true }).tap();
  const diary = page.getByRole("region", { name: "Workout diary" });
  await diary.getByRole("button", { name: /Jun 8, 2026/ }).tap();
  await expect(diary.getByText("85 kg × 6")).toBeVisible();
  await expect(diary.getByText("85 kg × 8")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
