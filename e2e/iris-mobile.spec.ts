import { expect, test } from "@playwright/test";
import { seedDemoIfNeeded } from "./helpers";

test.use({ viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true });

test("theme and auto-rest remain usable when the browser blocks local preferences", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() { throw new DOMException("Blocked", "SecurityError"); },
    });
  });
  await page.goto("settings");
  await page.getByRole("button", { name: "Iris", exact: true }).tap();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "iris");
  await seedDemoIfNeeded(page);
  await page.getByRole("button", { name: "Workout actions" }).tap();
  const auto = page.getByRole("switch", { name: "Auto-start rest" });
  await auto.tap();
  await expect(auto).toBeChecked();
});

test("Iris follows the phone appearance or remembers an explicit choice", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("settings");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-theme", "linen");
  await page.getByRole("button", { name: "Iris", exact: true }).tap();
  await expect(root).toHaveAttribute("data-iris-mode", "dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).toHaveAttribute("data-iris-mode", "light");
  const modes = page.getByRole("group", { name: "Iris appearance" });
  await modes.getByRole("button", { name: "Dark" }).tap();
  await page.reload();
  await expect(root).toHaveAttribute("data-theme", "iris");
  await expect(root).toHaveAttribute("data-iris-mode", "dark");
  await expect(modes.getByRole("button", { name: "Dark" })).toHaveAttribute("aria-pressed", "true");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.getByRole("link", { name: "History" }).tap();
  await expect(nav.getByRole("link", { name: "History" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "More" }).tap();
  await page.getByRole("dialog").getByRole("link", { name: "Workspace" }).tap();
  await page.getByRole("button", { name: "linen" }).tap();
  await expect(root).toHaveAttribute("data-theme", "linen");
  await expect(root).not.toHaveAttribute("data-iris-mode");
  await expect(page.getByRole("button", { name: "Open menu" })).toBeVisible();
  await expect(page.getByRole("button", { name: "More", exact: true })).toHaveCount(0);
});

test("Iris quick logging and exercise history share the live grid without covering workout actions", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await seedDemoIfNeeded(page);
  const tabs = page.getByRole("navigation", { name: "Main navigation" });
  await expect(tabs.getByRole("link", { name: "Today" })).toHaveAttribute("aria-current", "page");
  const exercise = page.locator(".wk-ex").first();
  await exercise.getByRole("button", { name: /Log set 1 for/ }).tap();
  const entry = exercise.getByRole("group", { name: /Log set 1 for/ });
  const weight = entry.getByRole("textbox", { name: /^Weight/ });
  await expect(weight).toHaveValue("");
  await weight.fill("100");
  await entry.getByRole("button", { name: /Increase Weight/ }).tap();
  await entry.getByRole("button", { name: "Log set 1", exact: true }).tap();
  const first = exercise.locator(".cell").first();
  await expect(first).toHaveValue("105x5");
  await exercise.locator(".wk-ex-name").tap();
  const history = page.getByRole("dialog", { name: /History for/ });
  await expect(history).toContainText("No history yet for this exercise.");
  await history.getByRole("button", { name: "Close history" }).tap();
  await expect(first).toHaveValue("105x5");
  const nextAction = page.getByRole("button", { name: /Log set 2 Squat/ });
  await expect(nextAction).toBeInViewport({ ratio: 1 });
  const bar = await nextAction.boundingBox();
  const nav = await tabs.boundingBox();
  expect(bar!.y + bar!.height).toBeLessThanOrEqual(nav!.y);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
