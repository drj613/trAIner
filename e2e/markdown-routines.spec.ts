import { expect, test } from "@playwright/test";

test.use({ isMobile: true, hasTouch: true, viewport: { width: 360, height: 740 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
});

test("imports the exact example from the mobile Studio and retains the deload on reload", async ({ page }) => {
  await page.goto("prompts");
  const dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Prompt details" }).tap();
  const markdown = dialog.getByRole("button", { name: "Markdown" });
  await expect(markdown).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "JSON", exact: true }).tap();
  await expect(dialog.getByText(/to get the JSON routine/)).toBeVisible();
  await markdown.tap();
  await dialog.getByRole("button", { name: "Done", exact: true }).tap();
  await page.getByRole("button", { name: "Preview", exact: true }).tap();
  const text = await dialog.getByLabel("Complete prompt").inputValue();
  const example = text.match(/```markdown[\s\S]+?```/)![0];
  await dialog.getByRole("button", { name: "Close preview" }).tap();
  await page.getByRole("button", { name: "Prompt details" }).tap();
  await dialog.getByRole("link", { name: "Go to Import" }).tap();

  await page.getByLabel("Routine text").fill(example);
  await expect(page.getByText(/Markdown · \d+ lines/)).toBeVisible();
  await page.getByRole("button", { name: /validate/i }).tap();
  await expect(page.getByRole("heading", { name: "Confirm import" })).toBeVisible();
  await expect(page.getByText("Original Markdown", { exact: true })).toBeVisible();
  await expect(page.getByText(/need.*a primary muscle/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  await page.getByLabel("Preview week").selectOption("4");
  await page.getByText("View exercises").tap();
  await expect(page.getByText("2 sets × 6 · 145 lb")).toBeVisible();
  await page.getByRole("button", { name: /save program/i }).tap();
  await page.waitForURL(/\/programs\/[^/]+$/);
  await page.reload();
  await page.getByRole("button", { name: "WK 4" }).tap();
  await page.getByText("Push and pull", { exact: true }).tap();
  await expect(page.getByText("1 training day", { exact: true })).toBeVisible();
  await expect(page.getByText(/2×\s*6\s*145 lb/)).toBeVisible();
  await page.getByRole("button", { name: "View workout" }).tap();
  await expect(page.locator(".wk-ex-rx").filter({ hasText: "145 lb" })).toBeVisible();
});

test("locates a bad line in a file and lets the athlete correct and review it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-write", "clipboard-read"]);
  await page.goto("import");
  const source = "# Monday\n## Day 1 — Upper\n- BB Curl | 3x8 15 kg";
  await page.getByLabel("Choose file").setInputFiles({
    name: "plan.md", mimeType: "text/markdown", buffer: Buffer.from(source),
  });
  const input = page.getByLabel("Routine text");
  await expect(input).toHaveValue(source);
  const validate = page.getByRole("button", { name: /validate/i });
  await validate.tap();
  await expect(page.getByRole("alert")).toContainText("Line 3");
  await page.getByRole("button", { name: "Copy recovery prompt" }).tap();
  await expect(page.getByText(/Copied. Paste the prompt/)).toBeVisible();
  const recovery = await page.evaluate(() => navigator.clipboard.readText());
  expect(recovery).toContain("Line 3");
  expect(recovery).not.toContain("JSON");
  expect(recovery).not.toContain("GENERATE IT");
  await page.getByRole("button", { name: "Edit line 3" }).tap();
  await expect(input).toBeFocused();
  expect(await input.evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd))).toBe("- BB Curl | 3x8 15 kg");
  const fixed = source.replace("3x8 15 kg", "3x8 | 15 kg | primary: unknown");
  await input.fill(fixed);
  await validate.tap();
  await expect(page.getByText(/1 lift needs a primary muscle/)).toBeVisible();
  await page.getByText("Original Markdown", { exact: true }).tap();
  await page.getByRole("button", { name: "Revise source Markdown" }).tap();
  await expect(input).toHaveValue(fixed);
  await input.fill(fixed.replace("unknown", "biceps"));
  await validate.tap();
  await expect(page.getByRole("heading", { name: "Confirm import" })).toBeVisible();
  await expect(page.getByText(/needs a primary muscle/)).toHaveCount(0);
});

test("Edit line scrolls wrapped routines to the selected prescription", async ({ page }) => {
  await page.goto("import");
  const input = page.getByLabel("Routine text");
  const line = "- Barbell Curl | 3x8 | 12 kg | notes: keep the reps consistent\n";
  const source = "# Block\n## Day 1 — Pull\n" + line.repeat(25) + "- Face Pull | 3\n" + line.repeat(25);
  await input.fill(source);
  await page.getByRole("button", { name: /validate/i }).tap();
  await page.getByRole("button", { name: "Edit line 28" }).tap();
  const selection = await input.evaluate((el: HTMLTextAreaElement) => ({
    text: el.value.slice(el.selectionStart, el.selectionEnd),
    distance: Math.abs(el.scrollTop + el.clientHeight / 2 - el.scrollHeight / 2),
  }));
  expect(selection.text).toBe("- Face Pull | 3");
  expect(selection.distance).toBeLessThan(65);
  await expect(input).toHaveValue(source);
});
