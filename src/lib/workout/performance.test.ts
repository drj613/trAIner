import type { WorkoutLogDocument, WorkoutSetLog } from "@/lib/programs/types";
import { projectExerciseHistory } from "./historyProjection";
import { makeHistoryProjectionContext } from "./historyProjection.testFixtures";
import { repRecords, sessionChanges } from "./performance";

const context = makeHistoryProjectionContext();
const squat = "barbell-high-bar-squat";
function entry(sets: Partial<WorkoutSetLog>[], exerciseId = squat) {
  return {
    exerciseId, canonicalExerciseId: exerciseId, exerciseName: exerciseId,
    sets: sets.map((s, i) => ({ setNumber: i + 1, ...s })),
  };
}

function log(day: number, ...entries: WorkoutLogDocument["entries"]): WorkoutLogDocument {
  const date = `2026-02-0${day}`;
  return {
    id: `l${day}`, programId: "p", dayId: "d", performedAt: date + "T12:00:00Z", performedDate: date,
    completedAt: date + "T13:00:00Z", entries,
  };
}

function changes(...logs: WorkoutLogDocument[]) {
  return sessionChanges(projectExerciseHistory(logs, context), logs, "l5");
}

describe("rep records", () => {
  it("ranks loads in common units per variation, with a separate bodyweight record", () => {
    const logs = [
      log(1, entry([{ weight: 70, unit: "kg", reps: 8 }, { reps: 9 }])),
      log(2, entry([{ weight: 150, reps: 8 }, { weight: 185, reps: 5 }, { reps: 12 }])),
      log(3, entry([{ weight: 250, reps: 8 }], "barbell-low-bar-squat")),
      log(4, entry([{ weight: 999, reps: 8, rawCell: "miss" }, { weight: NaN, reps: 5 }])),
      { ...log(5, entry([{ weight: 225, reps: 8 }])), skippedAt: "2026-02-05T13:00:00Z" },
    ];
    const projection = projectExerciseHistory(logs, context);
    const records = repRecords(projection.rowsByVersionKey.get(squat)!, new Map(logs.map(item => [item.id, item])));
    expect(records.byReps.get(8)).toMatchObject({ set: { weight: 70, unit: "kg" }, date: "2026-02-01" });
    expect(records.byReps.get(5)?.set.weight).toBe(185);
    expect(records.byReps.has(9)).toBe(false);
    expect(records.bodyweight?.set.reps).toBe(12);
  });
});

describe("session changes", () => {
  it("selects the previous completed workout for this version and combines repeated slots", () => {
    const result = changes(
      log(1, entry([{ weight: 185, reps: 5 }])),
      log(2, entry([{ weight: 185, reps: 8 }]), entry([{ weight: 185, reps: 9 }])),
      { ...log(3, entry([{ weight: 185, reps: 12 }])), completedAt: undefined },
      log(4, entry([{ weight: 185, reps: 3 }], "barbell-low-bar-squat"), entry([{ rawCell: "skip" }])),
      log(5, entry([{ weight: 185, reps: 6 }]), entry([{ weight: 185, reps: 10 }])),
      log(6, entry([{ weight: 185, reps: 11 }])),
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      change: "+1 rep at 185 lb", before: "185 lb × 9", after: "185 lb × 10", previousDate: "2026-02-02",
    });
  });

  it("compares heaviest at shared reps with original units preserved and a converted delta", () => {
    const result = changes(
      log(2, entry([{ weight: 80, reps: 8 }, { weight: 150, reps: 8 }])),
      log(5, entry([{ weight: 70, reps: 8, unit: "kg" }])),
    );
    expect(result[0]).toMatchObject({ change: "≈+1.96 kg at 8 reps", before: "150 lb × 8", after: "70 kg × 8" });
  });

  it("never compares unrelated loads and reps or selects an older, more favorable session", () => {
    expect(changes(
      log(1, entry([{ weight: 135, reps: 8 }])),
      log(2, entry([{ weight: 175, reps: 6 }])),
      log(5, entry([{ weight: 145, reps: 8 }])),
    )).toEqual([]);
    expect(changes(log(2, entry([{ reps: 8 }])), log(5, entry([{ weight: 80, reps: 8 }])))).toEqual([]);
  });

  it("reports declines, handles bodyweight and limits the recap to three variations", () => {
    const entries = (reps: number) => ["a", "b", "c", "d"].map(id => entry([{ reps }], id));
    const result = changes(log(1, ...entries(10)), log(5, ...entries(8)));
    expect(result).toHaveLength(3);
    expect(result[0].change).toBe("−2 reps at bodyweight");
  });
});
