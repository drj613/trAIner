import { test, expect, type Page } from "@playwright/test";
import { clearDb, IMPORT_PROGRAM_JSON, seedDemoIfNeeded } from "./helpers";

// ---------------------------------------------------------------------------
// Analysis card suite — serial so tests chain (card stays expanded after test 2)
// ---------------------------------------------------------------------------

test.describe("RoutineAnalysisCard", () => {
  test.describe.configure({ mode: "serial" });

  let sharedPage: Page;

  test.beforeAll(async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 320, height: 720 }, isMobile: true, hasTouch: true });
    sharedPage = await ctx.newPage();

    // 1. Navigate first so IDB is accessible, then clear + hard reload
    await sharedPage.goto("today");
    await clearDb(sharedPage);
    await sharedPage.reload();
    await sharedPage.waitForLoadState("load");
    await sharedPage.waitForTimeout(500);

    // 2. Import a program via UI
    const fixture = JSON.parse(IMPORT_PROGRAM_JSON);
    fixture.weeks = 8;
    fixture.progression = [{ applies: "Squat", rule: "Build reps first." }];
    fixture.days[0].sections[0].groups[0].exercises[0].tags = {
      primary: ["quads"], secondary: ["glutes"], incidental: [], modifiers: [],
    };
    await seedDemoIfNeeded(sharedPage, JSON.stringify(fixture));
    await expect(sharedPage.getByText("Progression", { exact: true })).toHaveCount(0);

    // 3. Navigate to the programs list and open the first program.
    await sharedPage.goto("programs");
    // Program rows are <button> elements with the program title as text
    const firstProgramBtn = sharedPage.getByRole("button", { name: /e2e test program/i }).first();
    await firstProgramBtn.click();
    // Wait for the program detail page to load (it renders the title as a
    // styled div, not a heading element).
    await sharedPage.waitForURL(/\/programs\/[^/]+$/);
    await expect(sharedPage.getByText("E2E Test Program")).toBeVisible({
      timeout: 10000,
    });
  });

  test.afterAll(async () => {
    await sharedPage.context().close();
  });

  // -------------------------------------------------------------------------
  // Test 1: Analysis card renders collapsed with score badge
  // -------------------------------------------------------------------------

  test("analysis card renders collapsed with score badge", async () => {
    // The badge states both the grade and its numerical scale.
    const gradeLetter = sharedPage.getByText(/^[A-F]$/);
    await expect(gradeLetter).toBeVisible({ timeout: 8000 });

    const scoreText = sharedPage.getByRole("button", { name: "View analysis" }).getByText(/^\d{1,3}\/100$/);
    await expect(scoreText).toBeVisible();

    await expect(sharedPage.getByRole("button", { name: "View analysis" })).toHaveAttribute("aria-expanded", "false");
    await expect(sharedPage.getByLabel("Routine goal")).not.toBeVisible();

    await expect(sharedPage.getByText("Muscle volume")).not.toBeVisible();
  });

  test("shows one takeaway first, with muscle detail one tap away", async () => {
    await sharedPage.getByRole("button", { name: "View analysis" }).click();
    const card = sharedPage.locator(".routine-analysis");
    await expect(card.locator(".ra-takeaway")).toBeVisible();
    await expect(card.getByText(/Median weighted/)).not.toBeVisible();
    await card.getByRole("button", { name: /Muscle volume/ }).click();
    await expect(card.getByText(/Median weighted/)).toBeVisible();
    await card.locator(".ra-muscle summary").first().click();
    await expect(card.getByText("Week 1 total").first()).toBeVisible();
    await card.getByRole("combobox", { name: "Counted exercises" }).selectOption("8");
    await expect(card.getByText("Week 8 total").first()).toBeVisible();
    await expect(sharedPage.getByText("Build reps first.")).not.toBeVisible();
    expect(await sharedPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test("expanding balance closes the previous breakdown", async () => {
    await sharedPage.getByRole("button", { name: /^Balance/i }).click();
    await expect(sharedPage.getByText("Push : Pull", { exact: true })).toBeVisible();
    await expect(sharedPage.getByText(/Median weighted/)).not.toBeVisible();
  });

  test('clicking "AI prompt" opens the LLM sheet', async () => {
    const aiPromptBtn = sharedPage.getByRole("button", { name: /ai prompt/i });
    await aiPromptBtn.click();

    // LlmAnalysisSheet: outer div has data-testid="llm-sheet-backdrop"
    const backdrop = sharedPage.getByTestId("llm-sheet-backdrop");
    await expect(backdrop).toBeVisible({ timeout: 5000 });

    // "Copy prompt" button is always rendered inside the sheet footer (line 199)
    await expect(sharedPage.getByRole("button", { name: /copy prompt/i })).toBeVisible();
  });

  // -------------------------------------------------------------------------
  // Test 5: Clicking the backdrop closes the LLM sheet
  // -------------------------------------------------------------------------

  test("clicking the backdrop closes the LLM sheet", async () => {
    // Backdrop fills the full viewport; the inner sheet slides up from the bottom.
    // Click the top-left corner of the backdrop to avoid landing on the sheet content
    // (inner div has e.stopPropagation so clicking there would NOT close).
    const backdrop = sharedPage.getByTestId("llm-sheet-backdrop");
    await backdrop.click({ position: { x: 10, y: 10 } });

    // LlmAnalysisSheet returns null when open=false, so the backdrop disappears
    await expect(backdrop).not.toBeVisible({ timeout: 5000 });
  });

  // -------------------------------------------------------------------------
  // Test 6: Clicking the coverage chip shows the coverage panel
  // -------------------------------------------------------------------------

  test("expanding coverage shows patterns and muscles", async () => {
    const coverageChip = sharedPage.getByRole("button", { name: /coverage/i });
    await coverageChip.click();

    // CoveragePanel renders a "Movement patterns" section header and a "Trained —" section.
    await expect(sharedPage.getByText("Movement patterns", { exact: true })).toBeVisible({ timeout: 5000 });
    await expect(sharedPage.getByText(/Trained — \d+ muscle groups?/)).toBeVisible({ timeout: 3000 });
  });
  test("starts a workout directly from the overview", async () => {
    await sharedPage.getByRole("button", { name: /^Next: .+ · Week \d+$/ }).click();
    await expect(sharedPage).toHaveURL(/\/programs\/[^/]+\/days\/[^/]+$/);
  });

});
