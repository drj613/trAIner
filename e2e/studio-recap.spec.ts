import { expect, test } from "@playwright/test";
import { finishWorkout, seedDemoIfNeeded } from "./helpers";

test.use({ viewport: { width: 320, height: 680 }, hasTouch: true, isMobile: true });

test("Iris lets you review and edit completed sets before adding them to the copied prompt", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedDemoIfNeeded(page);
  const cells = page.locator('input[id^="cell-"]');
  await cells.nth(0).fill("185lb x5");
  await cells.nth(1).fill("82.5kg x6");
  await cells.nth(2).fill("Private workout note");
  await cells.nth(2).blur();
  await finishWorkout(page);

  await page.evaluate(() => localStorage.setItem("trainer-theme", "iris"));
  await page.goto("prompts");
  const trigger = page.getByRole("button", { name: /Plan my next block/ });
  const dialog = page.getByRole("dialog", { name: "Plan my next block" });
  await trigger.tap();
  await expect(dialog).toBeVisible();
  await page.touchscreen.tap(10, 4);
  await expect(dialog).toHaveCount(0);
  await trigger.tap();
  await dialog.getByRole("button", { name: "Last 4 weeks" }).tap();
  await expect(dialog.getByText("1 workout selected")).toBeVisible();
  const body = dialog.locator(".recap-body");
  await expect.poll(() => body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const lift = dialog.getByRole("checkbox").first();
  await lift.uncheck();
  const review = dialog.getByRole("button", { name: "Review recap" });
  await expect(review).toBeDisabled();
  await lift.check();
  await review.tap();
  const editor = dialog.getByLabel("Edit training recap");
  const recap = await editor.inputValue();
  expect(recap).toContain("185 lb × 5, 82.5 kg × 6");
  expect(recap).not.toContain("Private workout note");
  await editor.fill(`${recap}\nKeep Fridays free.`);
  await expect.poll(() => dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Add to prompt" }).tap();
  await page.getByRole("button", { name: "Preview", exact: true }).tap();
  const preview = await page.getByRole("textbox", { name: "Complete prompt", exact: true }).inputValue();
  expect(preview).toContain(`## Recent training\n${recap}\nKeep Fridays free.`);
  await page.getByRole("button", { name: "Close preview" }).tap();
  await page.getByRole("button", { name: /copy prompt/i }).tap();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(preview);

  await trigger.tap();
  await dialog.getByRole("button", { name: "Remove recap" }).tap();
  await page.getByRole("button", { name: "Preview", exact: true }).tap();
  await expect(page.getByRole("textbox", { name: "Complete prompt", exact: true })).not.toHaveValue(/Recent training|Keep Fridays free/);
});
