import { expect, test } from "@playwright/test";

test.use({ hasTouch: true, viewport: { width: 360, height: 740 } });

test("copying from an open preview falls back to selected text when clipboard access is denied", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("trainer-theme", "iris");
    Object.defineProperty(navigator, "clipboard", { value: {
      writeText: async () => { throw new DOMException("Blocked", "NotAllowedError"); },
    } });
  });
  await page.goto("prompts");
  await page.getByRole("button", { name: "Preview", exact: true }).tap();
  const preview = page.getByRole("dialog", { name: "Prompt preview" });
  await preview.getByRole("button", { name: "Copy prompt" }).tap();
  await expect(preview.getByRole("alert")).toContainText("Clipboard access is unavailable");
  const selected = await preview.locator("textarea").evaluate(input =>
    input.value.length > 0 && input.selectionStart === 0 && input.selectionEnd === input.value.length);
  expect(selected).toBe(true);
  await preview.getByRole("button", { name: "Close preview" }).tap();
  await expect(preview).toHaveCount(0);
});

test("Iris keeps the prompt and copy actions in reach while editing from mobile sheets", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await page.goto("prompts");
  const brief = page.getByLabel("Routine brief", { exact: true });
  const dialog = page.getByRole("dialog");
  const done = dialog.getByRole("button", { name: "Done", exact: true });
  await brief.fill("Train on Mondays.");
  await page.getByRole("button", { name: /Choose coaches/ }).tap();
  await dialog.getByLabel("Search coaches").fill("Powerlifting");
  await dialog.getByRole("button", { name: /Powerlifting Specialist/ }).tap();
  await dialog.getByRole("button", { name: "Instructions" }).tap();
  await dialog.getByText("Coach: Powerlifting Specialist", { exact: true }).tap();
  await expect(dialog.getByRole("button", { name: "Edit coach details" })).toBeVisible();
  await done.tap();
  await expect(page.getByRole("button", { name: /Choose coaches.*Powerlifting Specialist/ })).toBeVisible();

  await page.getByRole("button", { name: /Profile details/ }).tap();
  await dialog.getByLabel("Temporary injury").fill("Sore shoulder");
  await dialog.getByRole("button", { name: "Add", exact: true }).tap();
  await done.tap();
  await page.getByLabel("Extra coaching", { exact: true }).check();
  await page.getByRole("banner").getByRole("button", { name: "Presets" }).tap();
  await dialog.getByLabel("Preset name").fill("Mondays");
  await dialog.getByRole("button", { name: "Save" }).tap();
  await expect(dialog.getByRole("button", { name: "Mondays", exact: true })).toBeVisible();
  await done.tap();

  await page.getByRole("button", { name: "Prompt details" }).tap();
  await expect(dialog.getByRole("heading", { name: "Routine JSON contract" })).toBeVisible();
  await done.tap();
  await page.getByRole("button", { name: "Preview", exact: true }).tap();
  const text = await dialog.getByLabel("Complete prompt").inputValue();
  expect(text).toContain("Train on Mondays.");
  expect(text).toContain("Powerlifting Specialist");
  expect(text).toContain("- Sore shoulder");
  expect(text).toContain("## Optional coaching");
  await dialog.getByRole("button", { name: "Close preview" }).tap();
  await expect(brief).toHaveValue("Train on Mondays.");

  const copy = page.getByRole("button", { name: /Copy prompt/i });
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(copy).toBeInViewport({ ratio: 1 });
  await expect(nav).toBeInViewport({ ratio: 1 });
  expect(await copy.evaluate((el) => el.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(await nav.evaluate((el) => el.getBoundingClientRect().top));
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
