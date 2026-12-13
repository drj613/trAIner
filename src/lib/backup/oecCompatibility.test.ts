import { deleteDB } from "idb";
import { analyzeProgram } from "@/lib/analysis/analyze";
import { parseRoutine } from "@/lib/import/parser";
import { oecForId } from "@/lib/catalog/oec";
import type { BackupDocumentV2, ProgramDay, WorkoutLogEntry } from "@/lib/programs/types";
import { buildTrainingRecap, recentTraining } from "@/lib/prompts/trainingRecap";
import { DB_NAME, getDb, resetDbConnection } from "@/lib/storage/appDb";
import { createMigrationContext } from "@/lib/storage/migrations/v10Identity";
import { previousSessionForVersion, projectExerciseHistory } from "@/lib/workout/historyProjection";
import { repRecords } from "@/lib/workout/performance";
import { lastSetsForSubstitutes } from "@/lib/workout/substitutes";
import { exportBackup, restoreBackup } from "./backup";

const stamp = "2026-08-17T12:00:00.000Z";
const nextDay = "2026-08-18T12:00:00.000Z";

function preOecBackup(): BackupDocumentV2 {
  const entries: WorkoutLogEntry[] = [
    { exerciseId: "a", exerciseName: "Barbell Curl", canonicalExerciseId: "barbell-curl",
      sets: [{ setNumber: 1, weight: 41, unit: "kg", reps: 8 }] },
    { exerciseId: "b", exerciseName: "Curl – Barbell", canonicalExerciseId: "curl-barbell",
      sets: [{ setNumber: 1, weight: 65, reps: 8 }] },
    { exerciseId: "c", exerciseName: "Tuesday curls",
      sets: [{ setNumber: 1, weight: 35, unit: "lb", reps: 8 }] },
    { exerciseId: "d", exerciseName: "Barbell Curl", canonicalExerciseId: "my-curl",
      sets: [{ setNumber: 1, weight: 17, unit: "kg", reps: 8 }] },
  ];
  const day: ProgramDay = {
    id: "day", title: "Arms", dayNumber: 1, weekNumber: 1,
    sections: [{
      id: "section", name: "Main", type: "strength",
      groups: entries.map(({ exerciseId, exerciseName, canonicalExerciseId }) => ({
        id: `group-${exerciseId}`, type: "single",
        exercises: [{
          id: exerciseId, name: exerciseName!, canonicalExerciseId, sets: 1, reps: "8",
          countsTowardVolume: true,
          tags: { primary: ["biceps"], secondary: [], incidental: [], modifiers: [] },
        }],
      })),
    }],
  };
  return {
    version: 2, exportedAt: nextDay, bodyweight: [], promptPresets: [],
    programs: [{
      id: "plan", title: "Arms", createdAt: stamp, updatedAt: stamp, source: "import",
      active: true, days: [day], overrides: [],
    }],
    logs: [
      {
        id: "done", programId: "plan", dayId: day.id, performedAt: stamp, performedDate: "2026-08-17",
        completedAt: stamp, entries, prescriptionSnapshot: { ...structuredClone(day), title: "Original title" },
      },
      {
        id: "open", programId: "plan", dayId: day.id, performedAt: nextDay, performedDate: "2026-08-18",
        entries: [
          { exerciseId: "a", exerciseName: "Barbell Curl", sets: [{ setNumber: 1, weight: 9, reps: 8 }] },
          { exerciseId: "b", exerciseName: "Curl – Barbell", canonicalExerciseId: "retired-id",
            sets: [{ setNumber: 1, rawCell: "private draft" }] },
        ],
      },
    ],
    userExercises: [{ id: "my-curl", name: "Barbell Curl", createdAt: stamp }],
    aliases: [{
      id: "remembered", alias: "Tuesday curls", normalizedAlias: "tuesday curls",
      canonicalExerciseId: "biceps-curls-with-barbell", provenance: "remembered", createdAt: stamp,
    }],
    normalizationOverrides: [{
      id: "exercise-id:barbell-curl", targetKind: "exercise-id", targetValue: "barbell-curl",
      movementId: null, movementModifierIds: [], updatedAt: stamp,
    }],
  };
}

function trainingResults(backup: BackupDocumentV2) {
  const { logs, aliases, userExercises, normalizationOverrides } = backup;
  const context = createMigrationContext(aliases, userExercises ?? [], normalizationOverrides);
  const history = projectExerciseHistory(logs, context);
  const byId = new Map(logs.map(log => [log.id, log]));
  const recent = recentTraining(logs, context, 4, "plan", new Date(nextDay));
  const substitutes = lastSetsForSubstitutes(logs, context, "open");
  const versions = [
    ["barbell-curl", "41 kg"], ["curl-barbell", "65 lb"],
    ["biceps-curls-with-barbell", "35 lb"], ["my-curl", "17 kg"],
  ];
  expect(history.rowsByVersionKey.size).toBe(versions.length);
  expect(history.rowsByFamilyKey.has("exercise:barbell-curl")).toBe(true);
  expect(history.rows.filter(row => row.logId === "open").map(row => row.versionKey))
    .toEqual(["barbell-curl", "curl-barbell"]);
  const completed = logs.find(log => log.id === "done")!;
  const results = versions.map(([id, load], index) => {
    const rows = history.rowsByVersionKey.get(id)!;
    const previous = previousSessionForVersion(rows, logs, "open");
    const record = repRecords(rows, byId).byReps.get(8);
    const recap = buildTrainingRecap(recent, new Set([id]));
    expect(previous?.sets).toEqual(completed.entries[index].sets);
    expect(record?.set).toEqual(completed.entries[index].sets[0]);
    expect(substitutes.get(id)).toBe(`${load} × 8`);
    expect(recap.text.split("\n").filter(line => line.startsWith("- ")))
      .toEqual([expect.stringContaining(`${load} × 8`)]);
    return { id, previous, record, recap };
  });
  return { results, analysis: analyzeProgram(backup.programs[0]) };
}

afterEach(async () => {
  resetDbConnection();
  await deleteDB(DB_NAME);
});

it("keeps legacy versions and training results separate through two v2 restores", async () => {
  for (const id of ["barbell-curl", "curl-barbell", "biceps-curls-with-barbell"]) {
    expect(oecForId(id)).toMatchObject({ preferredId: "barbell-curl", codes: ["SFA1.EQBB"] });
  }
  const source = preOecBackup();
  const baseline = trainingResults(source);
  // Only the existing v10 backfill of exact names and remembered aliases is expected.
  // Frozen prescriptions and retired explicit IDs must remain intact.
  const expected = preOecBackup();
  expected.programs[0].days[0].sections[0].groups[2].exercises[0].canonicalExerciseId = "biceps-curls-with-barbell";
  expected.logs[0].entries[2].canonicalExerciseId = "biceps-curls-with-barbell";
  expected.logs[1].entries[0].canonicalExerciseId = "barbell-curl";

  let backup = source;
  for (let pass = 0; pass < 2; pass++) {
    resetDbConnection();
    await deleteDB(DB_NAME);
    await restoreBackup(JSON.parse(JSON.stringify(backup)));
    expect((await getDb()).version).toBe(10);
    backup = await exportBackup();
    expect({ ...backup, exportedAt: expected.exportedAt }).toEqual(expected);
    expect(trainingResults(backup)).toEqual(baseline);
  }
});

it("keeps Markdown source and the Studio format preference across export and restore", async () => {
  const source = "# Arms — 2 weeks\n## Day 1 — Pull\n- BB Curl | 3x10 | 20 kg\n  - Week 2 | 2x8";
  const { program } = parseRoutine(source);
  const db = await getDb();
  await db.put("programs", program);
  await db.put("promptPresets", {
    id: "classic", name: "Classic", personaIds: [], editedBlocks: {}, fieldOn: {},
    schemaOn: true, routineFormat: "json", createdAt: stamp, updatedAt: stamp,
  });
  const backup = await exportBackup();
  resetDbConnection();
  await deleteDB(DB_NAME);
  await restoreBackup(JSON.parse(JSON.stringify(backup)));
  const restored = await exportBackup();
  expect(restored.promptPresets).toEqual([expect.objectContaining({ id: "classic", routineFormat: "json" })]);
  expect(restored.programs[0].import?.rawMarkdown).toBe(source);
  expect(restored.programs[0].days[1].sections[0].groups[0].exercises[0]).toMatchObject({
    canonicalExerciseId: "barbell-curl", sets: 2, reps: "8", load: "20", unit: "kg",
  });
});
