import { makeHistoryProjectionFixture } from "@/lib/workout/historyProjection.testFixtures";
import { buildTrainingRecap, recentTraining } from "./trainingRecap";

const { context, logWithHighAndLowBar: squat, logsWithDuplicateHighBarEntries } = makeHistoryProjectionFixture();
const now = new Date(2026, 4, 17, 0, 1);

test("only completed workouts within the local calendar window and routine are included", () => {
  const logs = [
    squat,
    { ...squat, id: "earlier", performedDate: "2026-05-03" },
    { ...squat, id: "unreadable", performedDate: "2026-05-08 private" },
    { ...squat, id: "other", programId: "p2" },
    { ...squat, id: "unfinished", completedAt: undefined },
    { ...squat, id: "invalid", completedAt: "no date" },
    { ...squat, id: "skip", skippedAt: squat.completedAt },
    { ...squat, id: "tomorrow", performedDate: "2026-05-18" },
  ];
  const training = recentTraining(logs, context, 2, "p1", now);
  expect(training.sessions.map(s => s.date)).toEqual(["2026-05-04"]);
  expect(recentTraining(logs, context, 4, "p1", now).sessions).toHaveLength(2);
  expect(recentTraining(logs, context, 4, "", now).sessions).toHaveLength(3);
});

test("separates variations, retaining repeated slots and their original order", () => {
  const training = recentTraining([...logsWithDuplicateHighBarEntries, squat], context, 2, "", now);
  expect(training.lifts.size).toBe(3);
  const highBar = new Set([squat.entries[0].canonicalExerciseId!]);
  const { workoutCount, text } = buildTrainingRecap(training, highBar);
  expect(workoutCount).toBe(2);
  expect(text).toMatch(/2026-05-04[\s\S]*225 lb × 5[\s\S]*2026-05-11[\s\S]*240 lb × 3[\s\S]*200 lb × 8/);
  expect(text).not.toMatch(/275 lb|185 lb/);
  expect(buildTrainingRecap(training, new Set())).toEqual({ workoutCount: 0, text: "" });
});

test("keeps recorded units and bodyweight, excluding private text and invalid sets", () => {
  const training = recentTraining([{
    ...squat,
    dayNote: "private",
    entries: [{
      ...squat.entries[0],
      notes: "private",
      sets: [
        { setNumber: 1, weight: 82.5, reps: 6, unit: "kg", notes: "private" },
        { setNumber: 2, weight: 180, reps: 4 },
        { setNumber: 3, reps: 12 },
        { setNumber: 4, rawCell: "private" },
        { setNumber: 5, rawCell: "missed", weight: 210, reps: 5 },
        { setNumber: 6, weight: 213, reps: 0 },
        { setNumber: 7, weight: Number.NaN, reps: 5 },
        { setNumber: 8, reps: 12 },
        { setNumber: 9, weight: 82.5, reps: 6, unit: "kg" },
      ],
    }],
  }], context, 2, "", now);
  const { text } = buildTrainingRecap(training, new Set(training.lifts.keys()));
  expect(text).toContain("82.5 kg × 6, 180 lb × 4, BW × 12 (2 sets), 82.5 kg × 6");
  expect(text).not.toMatch(/private|missed|210|213|NaN/);
});
