import { expect, test } from "@playwright/test";
import { seedDemoIfNeeded } from "./helpers";

test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

test("Iris lets a lifter review a dumbbell substitute without carrying the existing load", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await seedDemoIfNeeded(page);
  const exercise = page.locator(".wk-ex").first();
  await exercise.getByRole("button", { name: /More actions for/ }).tap();
  await exercise.getByRole("button", { name: /Replace .* from catalogue/ }).tap();
  const sheet = page.getByRole("dialog", { name: "Find a substitute" });
  await sheet.getByLabel("Available equipment").selectOption("dumbbell");
  await sheet.getByText("Dumbbell Squat", { exact: true }).tap();
  await expect(sheet.getByRole("checkbox", { name: /Keep the original load/ })).not.toBeChecked();
  const confirm = sheet.getByRole("button", { name: "Replace exercise" });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  expect(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await confirm.tap();
  await expect(page.getByRole("heading", { name: "Review changes" })).toBeVisible();
  const impact = page.getByRole("region", { name: "Edit impact preview" });
  await expect(impact).not.toContainText('"groups"');
  await expect(page.getByText("→ Dumbbell Squat", { exact: true })).toBeVisible();
  await expect(page.getByText("Cleared", { exact: true })).toBeVisible();
  await impact.getByText(/Compare full workouts/).tap();
  await expect(impact).toContainText("Dumbbell Squat");
  await expect(impact).toContainText("RPE 8");
  expect(await impact.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.getByRole("button", { name: "Apply changes" }).tap();
  await expect(exercise.locator(".wk-ex-name")).toHaveText("Dumbbell Squat");
  await expect(exercise.locator(".wk-ex-rx")).not.toContainText("RPE 8");
  await page.reload();
  await expect(exercise.locator(".wk-ex-name")).toHaveText("Dumbbell Squat");
});
