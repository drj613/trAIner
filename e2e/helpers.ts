import type { Page } from "@playwright/test";

/**
 * Answer every "Choose version for X" selector on the import resolve step by
 * taking the first concrete version offered.
 *
 * A name covered by the reviewed import-disambiguation table (e.g. plain
 * `Squat`) is deliberately underspecified: the importer refuses to guess which
 * concrete version is meant, so "Review import →" stays disabled until the
 * choice is made. Tests that only care about getting a program in have to make
 * one, and any version will do for them.
 */
export async function chooseImportVersions(page: Page) {
  // Group-level selectors only: the per-occurrence ones ("... at days.1...")
  // appear behind "Resolve occurrences separately".
  const selects = page.locator(
    'select[aria-label^="Choose version for"]:not([aria-label*=" at "])',
  );
  try {
    await selects.first().waitFor({ state: "visible", timeout: 5000 });
  } catch {
    return; // nothing underspecified in this program
  }
  for (let i = 0; i < (await selects.count()); i += 1) {
    // index 0 is the "Choose version…" placeholder.
    await selects.nth(i).selectOption({ index: 1 });
  }
}

/**
 * Import a program via the /import UI if no program is loaded yet.
 * Returns when the Today screen shows workout content.
 */
export async function seedDemoIfNeeded(page: Page, routine = IMPORT_PROGRAM_JSON) {
  // Always import — tests use fresh browser contexts, so DB is empty
  await page.goto("import", { waitUntil: "networkidle" });
  // Wait for textarea to be ready
  const textarea = page.locator("textarea");
  await textarea.waitFor({ state: "visible", timeout: 10000 });
  await textarea.fill(routine);
  const validate = page.getByRole("button", { name: /validate/i });
  await validate.waitFor({ state: "visible", timeout: 10000 });
  if (await validate.isDisabled()) {
    await textarea.fill(routine);
  }
  await validate.click();
  // Handle "Resolve exercises" step — exercises may need attention
  await chooseImportVersions(page);
  const reviewBtn = page.getByRole("button", { name: /review import/i });
  if (await reviewBtn.isVisible({ timeout: 8000 }).catch(() => false)) {
    await reviewBtn.click();
  }
  await page.getByRole("heading", { name: "Confirm import" }).waitFor({ state: "visible", timeout: 10000 });
  await page.getByRole("button", { name: /save program/i }).click({ timeout: 10000 });
  await page.waitForTimeout(500);
  // Honour the documented contract: end on the Today screen with workout
  // content visible (saving an import lands on the program detail page).
  await page.goto("today");
  await page.locator('input[id^="cell-"]').first().waitFor({ state: "visible", timeout: 10000 });
}

/**
 * Clear all IndexedDB databases so each test starts fresh.
 */
export async function clearDb(page: Page) {
  // indexedDB.databases() throws a SecurityError on about:blank; navigate first.
  if (page.url() === "about:blank") {
    await page.goto("");
  }
  await page.evaluate(async () => {
    const dbs = await indexedDB.databases?.();
    if (dbs) {
      await Promise.all(dbs.map((db) => new Promise<void>((res, rej) => {
        const req = indexedDB.deleteDatabase(db.name!);
        req.onsuccess = () => res();
        req.onerror = () => rej(req.error);
        req.onblocked = () => res();
      })));
    }
  });
}

/**
 * Click "Finish workout" and confirm the lock — finishing now requires a
 * two-step confirm ("Finish & lock" / "Finish anyway") before it saves.
 */
export async function finishWorkout(page: Page, { review = true } = {}) {
  const finish = page.getByRole("button", { name: /finish workout/i });
  const menu = page.getByRole("button", { name: "Workout actions" });
  if (!await finish.isVisible() && await menu.isVisible()) await menu.click();
  await finish.click();
  await page.getByRole("button", { name: /finish & lock|finish anyway/i }).click();
  // Finishing opens a "<Day> complete" summary dialog — dismiss it so it
  // doesn't intercept clicks on whatever the test does next.
  if (review) await page.getByRole("button", { name: /review session/i }).click();
}

/** Wait for IndexedDB to flush by yielding to the event loop */
export async function waitForIdb(page: Page) {
  await page.evaluate(() => new Promise(r => setTimeout(r, 50)));
}

/** Minimal valid import JSON for program tests */
export const IMPORT_PROGRAM_JSON = JSON.stringify({
  program_name: "E2E Test Program",
  days: [{
    title: "Day 1",
    sections: [{
      type: "strength", name: "Strength",
      groups: [{ type: "single", exercises: [
        { name: "Squat", sets: 3, reps: "5", load: "RPE 8" }
      ]}]
    }]
  }]
});

/** Read a data-attribute from documentElement */
export async function getDocAttr(page: Page, attr: string): Promise<string | null> {
  return page.evaluate((a) => document.documentElement.getAttribute(a), attr);
}

/** Valid AI-modified workout JSON for use in tests */
export const AI_WORKOUT_JSON = JSON.stringify({
  days: [{
    title: "Upper Pull And Press",
    sections: [
      {
        type: "warmup",
        name: "Warm-Up Circuit",
        groups: [{
          type: "circuit",
          exercises: [
            { name: "Banded Face Pulls", sets: 1, reps: "20", load: "light band", rest: "0s" },
            { name: "Scapular Pull-Ups", sets: 1, reps: "8-10", load: "bodyweight", rest: "0s" },
            { name: "Band Pull-Aparts", sets: 1, reps: "20", load: "light band", rest: "60s" },
          ],
        }],
      },
      {
        type: "strength",
        name: "Strength",
        groups: [
          { type: "single", exercises: [{ name: "Pull-Up", sets: 4, reps: "5-8", load: "bodyweight or weighted", rest: "2:00" }] },
          { type: "single", exercises: [{ name: "Dumbbell Incline Press", sets: 4, reps: "8-10", load: "moderate", rest: "90s" }] },
        ],
      },
      {
        type: "hypertrophy",
        name: "Aesthetic Volume",
        groups: [
          {
            type: "superset",
            exercises: [
              { name: "Chest-Supported Dumbbell Row", sets: 3, reps: "10-12", load: "moderate", rest: "0s" },
              { name: "Dumbbell Lateral Raise", sets: 3, reps: "15-20", load: "light-moderate", rest: "75s" },
            ],
          },
        ],
      },
    ],
  }],
});
