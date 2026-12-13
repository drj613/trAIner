import { test, expect } from "@playwright/test";
import { finishWorkout, seedDemoIfNeeded } from "./helpers";

test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

test("review a past set, adjust it and repeat into empty cells with Undo", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await page.clock.setFixedTime(new Date("2026-04-02T15:00:00"));
  await seedDemoIfNeeded(page);
  const cells = page.locator(".wk-ex .cell");
  await cells.first().fill("65kgx6");
  await cells.first().blur();
  await finishWorkout(page);
  await page.clock.setFixedTime(new Date("2026-04-09T15:00:00"));
  await page.reload();
  await page.getByRole("button", { name: "Start new session" }).tap();
  const history = page.getByRole("button", { name: /history for/i }).first();
  await history.tap();
  await page.getByRole("button", { name: "65 kg × 6" }).tap();
  await expect(cells.first()).toHaveValue("");
  await page.getByLabel("Increase Reps by 1").tap();
  await history.tap();
  await expect(page.getByText("Finish or cancel the open set", { exact: false })).toBeVisible();
  await page.getByLabel("Close history").tap();
  await expect(page.getByLabel("Reps", { exact: true })).toHaveValue("7");
  await page.getByRole("button", { name: /Save set 1/ }).tap();
  await expect(cells.first()).toHaveValue("65kgx7");
  await expect(page.getByRole("group", { name: "Rest timer" })).toHaveCount(0);
  await page.getByRole("button", { name: "Repeat 65 kg × 7" }).tap();
  await expect(cells.nth(1)).toHaveValue("65kgx7");
  await expect(cells.nth(2)).toHaveValue("");
  await page.getByRole("button", { name: "Undo repeat" }).tap();
  await expect(cells.nth(1)).toHaveValue("");
  await expect(page.getByRole("status").filter({ hasText: /saved/i })).toBeVisible();
  await page.reload();
  await expect(cells.first()).toHaveValue("65kgx7");
  await expect(cells.nth(1)).toHaveValue("");
});

test("the mobile bar advances, pins one rest clock and switches to Finish", async ({ page }) => {
  await seedDemoIfNeeded(page);
  const actions = page.getByRole("button", { name: "Workout actions" });
  await actions.tap();
  const auto = page.getByRole("switch", { name: "Auto-start rest" });
  await expect(auto).not.toBeChecked();
  await auto.tap();
  await page.getByRole("button", { name: "Close workout actions" }).tap();
  const bar = page.locator(".wk-bar");
  await bar.getByRole("button", { name: /Log set 1/ }).tap();
  await page.getByRole("textbox", { name: /^Weight/ }).fill("100");
  await bar.getByRole("button", { name: /Save set 1/ }).tap();
  const timer = bar.getByRole("group", { name: "Rest timer" });
  await timer.getByRole("button", { name: "Pause rest" }).tap();
  await timer.getByRole("button", { name: "Add 30 seconds" }).tap();
  await expect(timer).toContainText(/2:00|1:59/);
  await timer.getByRole("button", { name: "Resume rest" }).tap();
  await page.getByRole("button", { name: /Repeat .* × 5/ }).tap();
  await expect(bar.getByRole("status").filter({ hasText: "Repeated set 2" })).toHaveCount(1);
  await expect(timer).toHaveCount(1);
  await expect(timer).toBeInViewport({ ratio: 1 });
  await timer.getByRole("button", { name: "Skip rest" }).tap();
  await expect(timer).toHaveCount(0);
  await bar.getByRole("button", { name: /Log set 3/ }).tap();
  await bar.getByRole("button", { name: /Save set 3/ }).tap();
  await expect(bar.getByRole("button", { name: "Finish workout" })).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.reload();
  await actions.tap();
  await expect(auto).toBeChecked();
});

test("the workout bar follows a superset and starts rest only after the full round", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("trainer-theme", "iris");
    localStorage.setItem("trainer-auto-rest", "on");
  });
  const exercises = [
    { name: "Romanian Deadlift", sets: 2, reps: "8", load: "135 lb", rest: "0s" },
    { name: "Barbell Bench Press", sets: 2, reps: "6", load: "105 lb", rest: "75s" },
  ];
  await seedDemoIfNeeded(page, JSON.stringify({
    program_name: "Alternating sets",
    days: [{ title: "Day 1", sections: [
      { type: "strength", name: "Main", groups: [{ type: "superset", exercises }] },
    ] }],
  }));
  const bar = page.locator(".wk-bar");
  await bar.getByRole("button", { name: /Log set 1 Romanian Deadlift/i }).tap();
  await expect(page.getByRole("textbox", { name: /^Weight/ })).toHaveValue("");
  await page.getByRole("textbox", { name: /^Weight/ }).fill("135");
  await bar.getByRole("button", { name: /Save set 1/ }).tap();
  await expect(bar.getByRole("group", { name: "Rest timer" })).toHaveCount(0);
  await bar.getByRole("button", { name: /Log set 1 Barbell Bench Press/i }).tap();
  await expect(page.getByRole("textbox", { name: /^Weight/ })).toHaveValue("");
  await page.getByRole("textbox", { name: /^Weight/ }).fill("105");
  await bar.getByRole("button", { name: /Save set 1/ }).tap();
  await expect(bar.getByRole("group", { name: "Rest timer" })).toContainText(/1:1[345]/);
  await expect(bar.getByRole("button", { name: /Log set 2 Romanian Deadlift/i })).toBeVisible();
  await page.getByRole("button", { name: /More actions for Romanian Deadlift/i }).tap();
  await page.getByRole("button", { name: /Replace Romanian Deadlift from catalogue/i }).tap();
  await expect(page.getByRole("dialog")).toContainText("already has sets or notes");
});

test("non-Iris themes match Iris mobile horizontal space and full-bleed workout bar", async ({ page }) => {
  await seedDemoIfNeeded(page);
  for (const theme of ["editor", "linen", "iris"] as const) {
    await page.evaluate((t) => {
      localStorage.setItem("trainer-theme", t);
      document.documentElement.dataset.theme = t;
    }, theme);
    for (const width of [390, 700]) {
      await page.setViewportSize({ width, height: 844 });
      const metrics = await page.evaluate(() => {
        const main = document.querySelector(".app-main")!;
        const bar = document.querySelector(".wk-bar")!.getBoundingClientRect();
        const style = getComputedStyle(main);
        return {
          padL: parseFloat(style.paddingLeft),
          padR: parseFloat(style.paddingRight),
          barX: Math.round(bar.x),
          barWidth: Math.round(bar.width),
          overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
        };
      });
      expect(metrics.padL, `${theme} @${width}px left padding`).toBe(14);
      expect(metrics.padR, `${theme} @${width}px right padding`).toBe(14);
      expect(metrics.barX, `${theme} @${width}px bar left`).toBe(0);
      expect(metrics.barWidth, `${theme} @${width}px bar width`).toBe(width);
      expect(metrics.overflow, `${theme} @${width}px overflow`).toBe(false);
    }
  }
});
