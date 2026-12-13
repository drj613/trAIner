import { expect, test, type Locator, type Page } from "@playwright/test";
import type { ProgramDocument, WorkoutLogDocument } from "../src/lib/programs/types";
import { finishWorkout } from "./helpers";

test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

// Write the legacy records directly. Importing them through today's matcher would
// hide any regression that remaps a previously selected setup on read.
async function seedLegacyWorkout(page: Page) {
  const createdAt = "2026-05-01T15:00:00Z";
  const tags = { primary: [], secondary: [], incidental: [], modifiers: [] };
  const program: ProgramDocument = {
    id: "curls", title: "Upper body", active: true, source: "manual", createdAt, updatedAt: createdAt,
    overrides: [],
    days: [{
      id: "upper", dayNumber: 1, title: "Upper",
      sections: [{
        id: "strength", type: "strength", name: "Strength",
        groups: [
          { id: "first", type: "single", exercises: [{
            id: "curl-slot", canonicalExerciseId: "barbell-curl", name: "Barbell Curl", sets: 5, reps: "8", tags,
          }] },
          { id: "second", type: "single", exercises: [{
            id: "press-slot", canonicalExerciseId: "barbell-bench-press", name: "Barbell Bench Press",
            sets: 5, reps: "6", load: "100kg", unit: "kg", tags,
          }] },
        ],
      }],
    }],
  };
  const logs: WorkoutLogDocument[] = [
    {
      id: "earlier", programId: "past", dayId: "a", performedDate: "2026-06-01",
      performedAt: "2026-06-01T15:00:00Z", completedAt: "2026-06-01T15:30:00Z",
      entries: [{
        exerciseId: "old-a", canonicalExerciseId: "barbell-curl", exerciseName: "Barbell Curl",
        sets: [{ setNumber: 1, weight: 45, reps: 8 }], // An unstamped historical weight is in pounds.
      }],
    },
    {
      id: "newer", programId: "past", dayId: "b", performedDate: "2026-06-08",
      performedAt: "2026-06-08T15:00:00Z", completedAt: "2026-06-08T15:30:00Z",
      entries: [{
        exerciseId: "old-b", canonicalExerciseId: "curl-barbell", exerciseName: "Curl – Barbell",
        sets: [{ setNumber: 1, weight: 22, unit: "kg", reps: 6 }],
      }],
    },
    {
      id: "latest", programId: "past", dayId: "c", performedDate: "2026-06-12",
      performedAt: "2026-06-12T15:00:00Z", completedAt: "2026-06-12T15:30:00Z",
      entries: [{
        exerciseId: "old-c", canonicalExerciseId: "cable-curl", exerciseName: "Cable Curl",
        sets: [{ setNumber: 1, weight: 75, reps: 12 }],
      }],
    },
  ];
  await page.goto("import");
  await page.locator("textarea").waitFor();
  await page.evaluate(({ program, logs }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("trainer-local-first");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["programs", "logs"], "readwrite");
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
      tx.objectStore("programs").add(program);
      for (const log of logs) tx.objectStore("logs").add(log);
      db.close();
    };
  }), { program, logs });
  return logs;
}

async function openSubstitutes(lift: Locator) {
  await lift.getByRole("button", { name: /More actions for/ }).tap();
  await lift.getByRole("button", { name: /Replace .* from catalogue/ }).tap();
}

test("OEC curl aliases keep separate previous sets through a mobile swap, reload and finish", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await page.clock.setFixedTime(new Date("2026-06-15T15:00:00-04:00"));
  const previousLogs = await seedLegacyWorkout(page);
  // No second online visit to warm the cache. The first reopen, including
  // the catalogue, must work offline as soon as installation completes.
  const production = await page.locator('script[src*="/assets/"]').count() > 0;
  if (production) {
    await page.waitForFunction(() => navigator.serviceWorker.controller?.state === "activated");
    // Do not let Chromium's in-memory HTTP cache mask a missing shell asset.
    const missing = await page.evaluate(async () => {
      const assets = Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
        'script[src*="/assets/"],link[href*="/assets/"]',
      ), element => element instanceof HTMLScriptElement ? element.src : element.href);
      return (await Promise.all(assets.map(async url => (await caches.match(url)) ? null : url))).filter(Boolean);
    });
    expect(missing).toEqual([]);
    const network = await context.newCDPSession(page);
    await network.send("Network.clearBrowserCache");
    await network.detach();
    await context.setOffline(true);
  }
  await page.goto("programs/curls/days/upper");

  const preferred = page.locator(".wk-ex").first();
  const alternate = page.locator(".wk-ex").nth(1);
  const history = page.getByRole("dialog", { name: /history for/i });
  const previous = history.getByRole("region", { name: "Previous session" });
  const saved = page.getByRole("status").filter({ hasText: /saved/i });
  const sheet = page.getByRole("dialog", { name: "Find a substitute" });

  await preferred.locator(".wk-ex-name").tap();
  await expect(previous).toContainText("45 lb × 8");
  await expect(previous).not.toContainText(/22 kg|75 lb/);
  await history.getByRole("button", { name: "Close history" }).tap();
  await preferred.locator(".cell").first().fill("50x8");
  await preferred.locator(".cell").first().blur();
  await expect(saved).toBeVisible();
  await openSubstitutes(preferred);
  await expect(sheet).toContainText("already has sets or notes");
  await expect(sheet.getByRole("button", { name: "Replace exercise" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Close substitutes" }).tap();

  await openSubstitutes(alternate);
  const search = sheet.getByLabel("Search exercises");
  const currentSetup = sheet.getByRole("button", { name: /^Barbell Curl\b/ });
  await search.fill("BB Curl");
  await expect(currentSetup).toContainText("45 lb × 8");
  await expect(sheet.getByRole("button", { name: /^Curl – Barbell\b/ })).toHaveCount(0);
  await search.fill("SFA1.EQBB");
  await expect(currentSetup).toContainText("45 lb × 8");
  await sheet.getByRole("button", { name: "Other setups for Barbell Curl" }).tap();
  const oldSetup = sheet.getByRole("button", { name: /^Curl – Barbell\b/ });
  await expect(oldSetup).toContainText("22 kg × 6");
  await oldSetup.tap();
  await expect(sheet.getByRole("checkbox", { name: /Keep the original load/ })).not.toBeChecked();
  await sheet.getByRole("button", { name: "Replace exercise" }).tap();
  await expect(page.getByText("Cleared", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Apply changes" }).tap();
  await expect(alternate.locator(".wk-ex-name")).toHaveText("Curl – Barbell");
  await expect(alternate.locator(".wk-ex-rx")).not.toContainText("100kg");
  await expect(preferred.locator(".cell").first()).toHaveValue("50x8");

  await alternate.locator(".wk-ex-name").tap();
  await expect(previous).toContainText("22 kg × 6");
  await expect(previous).not.toContainText(/45 lb|75 lb/);
  await previous.getByRole("button", { name: "22 kg × 6" }).tap();
  await expect(alternate.locator(".cell").first()).toHaveValue("");
  await page.getByRole("button", { name: /Save set 1/ }).tap();
  for (let i = 1; i < 5; i++) {
    await preferred.locator(".cell").nth(i).fill("50x8");
    await alternate.locator(".cell").nth(i).fill("23kgx6");
  }
  await alternate.locator(".cell").last().blur();
  await expect(saved).toBeVisible();
  await page.reload();
  await expect(preferred.locator(".wk-ex-name")).toHaveText("Barbell Curl");
  await expect(preferred.locator(".cell").first()).toHaveValue("50x8");
  await expect(alternate.locator(".wk-ex-name")).toHaveText("Curl – Barbell");
  await expect(alternate.locator(".cell").last()).toHaveValue("23kgx6");
  await alternate.locator(".wk-ex-name").tap();
  await expect(previous).toContainText("22 kg × 6");
  await expect(previous).not.toContainText(/23 kg|45 lb|50 lb|75 lb/);
  await history.getByRole("button", { name: "Close history" }).tap();
  await finishWorkout(page, { review: false });
  await expect(page.getByText(/10 of 10 sets logged/)).toBeVisible();

  const rows = await page.evaluate(() => new Promise<WorkoutLogDocument[]>((resolve, reject) => {
    const request = indexedDB.open("trainer-local-first");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const logs = db.transaction("logs").objectStore("logs").getAll();
      logs.onsuccess = () => resolve(logs.result);
      logs.onerror = () => reject(logs.error);
      db.close();
    };
  }));
  expect(rows).toEqual(expect.arrayContaining(previousLogs));
  const finished = rows.find(row => row.programId === "curls");
  expect(finished?.completedAt).toBeTruthy();
  // A scoped swap can allocate a fresh slot and retain the empty press entry.
  // Compare performed sets against the locked prescription, never against OEC.
  const snapshot = finished?.prescriptionSnapshot?.sections[0].groups;
  expect(snapshot?.[1].exercises[0]).toMatchObject({ canonicalExerciseId: "curl-barbell" });
  const performed = finished?.entries.filter(entry => entry.sets.length);
  expect(performed).toMatchObject([
    { exerciseId: "curl-slot", canonicalExerciseId: "barbell-curl", exerciseName: "Barbell Curl" },
    { exerciseId: snapshot?.[1].exercises[0].id, canonicalExerciseId: "curl-barbell", exerciseName: "Curl – Barbell" },
  ]);
  expect(performed?.[0].sets[0]).toMatchObject({ weight: 50, reps: 8 });
  expect(performed?.[0].sets[0].unit ?? "lb").toBe("lb");
  expect(performed?.[1].sets[0]).toMatchObject({ weight: 22, unit: "kg", reps: 6 });
});
