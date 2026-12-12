import { expect, test } from "@playwright/test";
import type { ProgramDocument } from "../src/lib/programs/types";

test("pasted OEC aliases keep their setup IDs and an ambiguous code needs a choice", async ({ page }) => {
  const input = [
    { name: "BB Curl" }, { name: "Curl – Barbell" }, { name: "CCA1" }, { name: "SHA1.EQBB.EXCN" },
    { name: "Barbell Curl", canonicalExerciseId: "biceps-curls-with-barbell" },
  ];
  const routine = {
    title: "Mixed OEC input",
    days: [{ title: "Upper", sections: [{
      type: "strength", name: "Strength",
      groups: input.map(exercise => ({ type: "single", exercises: [{ ...exercise, sets: 2, reps: "8" }] })),
    }] }],
  };
  await page.addInitScript(() => localStorage.setItem("trainer-theme", "iris"));
  await page.goto("import");
  await page.locator("textarea").fill(JSON.stringify(routine));
  await page.getByRole("button", { name: /validate/i }).click();

  const choice = page.getByLabel("Choose version for CCA1", { exact: true });
  const review = page.getByRole("button", { name: /review import/i });
  await expect(choice).toHaveValue("");
  await expect(choice.getByRole("option", { name: /4-count burpees/i })).toHaveCount(1);
  await expect(review).toBeDisabled();
  await choice.selectOption({ label: "Burpee" });
  await expect(choice).toHaveValue("burpee");
  await review.click();
  await expect(page.getByText(/5 exercises mapped to catalog/i)).toBeVisible();
  await page.getByRole("button", { name: "Save program" }).click();
  await expect(page).toHaveURL(/\/programs\/[^/]+$/);

  const program = await page.evaluate(() => new Promise<ProgramDocument>((resolve, reject) => {
    const request = indexedDB.open("trainer-local-first");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const id = location.pathname.split("/").pop()!;
      const read = db.transaction("programs").objectStore("programs").get(id);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      db.close();
    };
  }));
  expect(program.import?.rawJson).toEqual(routine);
  const labels = ["Barbell Curl", "Barbell Curl", "Burpee", "Clean Deadlift", "Barbell Curl"];
  const ids = ["barbell-curl", "curl-barbell", "burpee", "clean-deadlift", "biceps-curls-with-barbell"];
  for (const day of [program.days[0], program.editing?.templateDays[0]]) {
    const exercises = day?.sections[0].groups.flatMap(group => group.exercises);
    expect(exercises?.map(ex => ex.canonicalExerciseId)).toEqual(ids);
    expect(exercises?.map(ex => ex.name)).toEqual(labels);
  }
  await page.goto(`programs/${program.id}/days/${program.days[0].id}`);
  await expect(page.locator(".wk-ex-name")).toHaveText(labels);
});
