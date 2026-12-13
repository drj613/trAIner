import { test, expect } from "@playwright/test";

test("prompt editor fits a narrow preview, including long edited text", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("prompts");
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  await expect.poll(fits).toBe(true);
  await page.getByText("Choose coaches", { exact: true }).click();
  await expect.poll(fits).toBe(true);
  await page.getByPlaceholder(/name this preset/i).fill("VeryLongPresetName".repeat(12));
  await page.getByPlaceholder(/temporary injury/i).fill("AnUnbrokenInjuryDescription".repeat(12));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByText("Coach: Hypertrophy Methodologist", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Programming principles", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Coaches", exact: true }).locator("textarea")).toHaveCount(0);
  await page.getByRole("button", { name: "Write custom instructions" }).click();
  await page.getByLabel("Hypertrophy Methodologist", { exact: true }).fill("AnUnbrokenCoachInstruction".repeat(20));
  await expect.poll(fits).toBe(true);
  const editor = page.getByLabel("Hypertrophy Methodologist", { exact: true });
  await expect.poll(() => editor.evaluate((element) => element.scrollHeight <= element.clientHeight + 2)).toBe(true);
  await page.getByLabel("Optional coaching").check();
  await page.getByText("Read the coaching instructions", { exact: true }).click();
  await page.getByText("Read the output requirements", { exact: true }).click();
  await expect(page.getByText(/# Upper body — 4 weeks/)).toBeVisible();
  await expect.poll(fits).toBe(true);
  await page.getByRole("button", { name: "JSON", exact: true }).click();
  await page.getByText("Example routine structure", { exact: true }).click();
  await expect.poll(fits).toBe(true);
  await page.setViewportSize({ width: 320, height: 640 });
  await expect.poll(fits).toBe(true);
  await expect.poll(() => editor.evaluate((element) => element.scrollHeight <= element.clientHeight + 2)).toBe(true);
});

test("field previews match the complete copied prompt", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("prompts");
  await expect(page.getByRole("alert")).toContainText("No profile found");
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("trainer-local-first");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tx = db.transaction("profile", "readwrite");
    tx.objectStore("profile").put({ id: "local-profile", name: "Alex", goals: ["Stronger squats"], equipment: ["Full gym"], constraints: [], injuries: ["Sore shoulder"], preferences: [], trainingAge: "5 years", defaultDaysPerWeek: 3, updatedAt: "now" });
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    db.close();
  });
  await page.reload();
  const goals = page.getByRole("region", { name: "Goals prompt section", exact: true });
  await expect(goals).toContainText("Stronger squats");
  await page.getByLabel("Goals", { exact: true }).uncheck();
  await expect(goals).toContainText("Excluded from the copied prompt");
  await page.getByText("Coach: Hypertrophy Methodologist", { exact: true }).click();
  await expect(page.getByRole("heading", { name: "Programming principles", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Coaches", exact: true }).locator("textarea")).toHaveCount(0);
  await page.getByRole("button", { name: "Write custom instructions" }).click();
  await page.getByLabel("Hypertrophy Methodologist", { exact: true }).fill("My own coach instructions.");
  await page.getByLabel("Optional coaching", { exact: true }).check();
  await page.getByRole("button", { name: /copy prompt/i }).click();
  await expect(page.getByRole("status")).toContainText("Copied the complete prompt");
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain("My own coach instructions.");
  expect(text).toContain("Equipment: Full gym");
  expect(text).toContain("- Sore shoulder");
  expect(text).toContain("## Routine Markdown");
  expect(text).toContain("Only when the athlete types `GENERATE IT`");
  expect(text).toContain("## Optional coaching");
  expect(text).not.toContain("Stronger squats");
  expect(text).not.toContain("Excluded from the copied prompt");
});

test("keeps the draft across profile setup and previews precisely what is copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("prompts");
  await page.getByLabel("Routine brief").fill("Weekday sessions only.");
  await page.getByLabel("Temporary injury").fill("Temporary wrist issue");
  await page.getByLabel("Temporary injury").press("Enter");
  await page.getByRole("link", { name: "Set up profile" }).click();
  await page.getByPlaceholder("Your name").fill("Taylor");
  await page.getByRole("button", { name: "Save profile" }).click();
  await page.getByRole("main").getByRole("link", { name: /prompt studio/i }).click();
  await expect(page.getByLabel("Routine brief")).toHaveValue("Weekday sessions only.");
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Prompt preview" });
  const preview = await dialog.getByLabel("Complete prompt").inputValue();
  expect(preview).toContain("Name: Taylor");
  expect(preview).toContain("Weekday sessions only.");
  expect(preview).toContain("- Temporary wrist issue");
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Preview", exact: true })).toBeFocused();
  await page.getByRole("button", { name: /copy prompt/i }).click();
  await expect(page.getByRole("status")).toContainText("Copied the complete prompt");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toEqual(preview);
  await page.getByRole("link", { name: "Go to Import" }).click();
  await expect(page.getByLabel("Routine text")).toBeVisible();
});

test("blocked clipboard opens a selected manual copy with the current draft", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("prompts");
  await page.getByLabel("Routine brief").fill("Four sessions.");
  await page.getByRole("button", { name: /copy prompt/i }).click();
  const dialog = page.getByRole("dialog", { name: "Prompt preview" });
  await expect(dialog.getByRole("alert")).toContainText("Clipboard access is unavailable");
  const prompt = dialog.getByLabel("Complete prompt");
  await expect(prompt).toHaveValue(/Four sessions/);
  expect(await prompt.evaluate((node: HTMLTextAreaElement) =>
    node.selectionStart === 0 && node.selectionEnd === node.value.length,
  )).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("trainer-prompt-copied"))).toBeNull();
  await dialog.getByRole("button", { name: "Close preview" }).click();
  await expect(dialog).not.toBeVisible();
});

test("mobile preset shortcut, reset and reload keep only the reusable choices", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("prompts");
  await page.getByLabel("Routine brief").fill("Temporary brief");
  await page.getByLabel("Temporary injury").fill("Temporary issue");
  await page.getByLabel("Temporary injury").press("Enter");
  await page.getByLabel("Optional coaching").check();
  await page.getByRole("button", { name: "Presets", exact: true }).click();
  const input = page.getByLabel("Preset name");
  await expect(input).toBeInViewport();
  await input.fill("Weekend");
  await input.press("Enter");
  const saved = page.getByRole("button", { name: "Weekend", exact: true });
  await expect(saved).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Reset prompt" }).click();
  await expect(page.getByLabel("Optional coaching")).not.toBeChecked();
  await expect(page.getByLabel("Routine brief")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Remove Temporary issue" })).toHaveCount(0);
  await page.reload();
  await saved.click();
  await expect(page.getByLabel("Optional coaching")).toBeChecked();
  await expect(page.getByLabel("Routine brief")).toHaveValue("");
  await expect(page.getByRole("button", { name: "Remove Temporary issue" })).toHaveCount(0);
});
