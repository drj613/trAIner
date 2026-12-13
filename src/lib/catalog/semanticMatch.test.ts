import { exerciseCatalog } from "./exercises";
import { makeIdentityContext } from "./identity.testFixtures";
import { matchExercise } from "./match";
import { parseRoutine } from "@/lib/import/parser";

describe("semantic exercise matching", () => {
  it.each([
    ["Machine Hip Thrust", "hip-thrust-machine"],
    ["Barbell Romanian Deadlift", "romanian-deadlift-barbell"],
    ["Barbell RDL", "romanian-deadlift-barbell"],
    ["Dumbbell RDL", "dumbbell-romanian-deadlift"],
    ["Dumbbell Lateral Raise", "lateral-raise-dumbbell"],
    ["Overhead Rope Cable Triceps Extension", "cable-rope-overhead-triceps-extension"],
    ["Machine Hack Squat", "hack-squat-machine"],
    ["Machine Dip", "machine-dips"],
    ["Barbell Row", "row-barbell"],
    ["Resistance Band Lateral Walk", "banded-lateral-walk"],
    ["Band External Rotation", "external-rotation-with-band"],
    ["Resistance Band External Rotation", "external-rotation-with-band"],
    ["Conventional Barbell Deadlift", "barbell-deadlift"],
    ["Seated Machine Leg Curl", "seated-leg-curl"],
    ["Seated Machine Hip Abduction", "seated-hip-abduction"],
    ["Seated Hip Abduction Machine", "seated-hip-abduction"],
    ["Machine Preacher Curl", "machine-preacher-curls"],
    ["Standing Cable Hip Abduction", "cable-hip-abduction"],
    ["Weighted Dip", "weighted-tricep-dips"],
    ["Weighted Paused Push-Up", "weighted-push-ups"],
    ["Lean-Away Dumbbell Lateral Raise", "lateral-raise-dumbbell"],
    ["Paused Barbell Bench Press", "barbell-bench-press"],
    ["Bodyweight 90/90 Hip Switch", "90-90-hip-switch"],
    ["Bodyweight Single-Leg Glute Bridge", "single-leg-glute-bridge"],
    ["Bodyweight Bird Dog", "bird-dog"],
    ["Dumbbell Suitcase Carry", "suitcase-carry"],
  ])("semantically matches %s to %s", (name, expectedId) => {
    const result = matchExercise(name);
    expect(result).toMatchObject({
      kind: "matched",
      item: { id: expectedId },
    });
  });

  it("keeps Barbell Romanian Deadlift on the catalog record with glute/hamstring muscles", () => {
    const result = matchExercise("Barbell Romanian Deadlift");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.item.muscles.primary).toEqual(expect.arrayContaining(["glutes", "hamstrings"]));
    expect(result.oec?.canonicalName).toBe("Barbell Romanian Deadlift (RDL)");
  });

  it.each([
    "Back Squat",
    "Barbell Back Squat",
    "Squat",
    "Squats",
    "Row",
    "Lateral Raise",
    "Lateral Raises",
    "Split Squat",
    "Split Squats",
    "Shoulder Press",
  ])("preserves curated underspecified disambiguation for %s", (name) => {
    expect(matchExercise(name).kind).toBe("underspecified");
  });

  it.each([
    "Back Squats",
    "Barbell Back Squats",
    "Rows",
    "Shoulder Presses",
  ])("never bypasses curated underspecified disambiguation for pluralized %s", (name) => {
    expect(matchExercise(name).kind).not.toBe("matched");
  });

  it.each([
    "Backward Sled Drag",
    "Bodyweight Bulgarian Split Squat",
    "Barbell Bulgarian Split Squat",
    "Standing Lateral Raise",
    "Paused Back Squat",
    "Machine Hip Thrust or Barbell Hip Thrust",
  ])("does not falsely auto-match distinct or absent lift %s", (name) => {
    expect(matchExercise(name).kind).toBe("unmatched");
  });

  it("still lets saved user aliases, custom exercises, and overrides win over semantic matches", () => {
    const custom = { id: "my-hip-thrust", name: "Machine Hip Thrust", createdAt: "2026-01-01" };
    expect(matchExercise("Machine Hip Thrust", [], [custom])).toMatchObject({
      kind: "matched",
      via: "user-exercise",
      item: { id: custom.id },
    });

    const alias = {
      id: "a1",
      alias: "Machine Hip Thrust",
      normalizedAlias: "machine hip thrust",
      canonicalExerciseId: "barbell-hip-thrust",
      createdAt: "2026-01-01",
    };
    expect(matchExercise("Machine Hip Thrust", [alias])).toMatchObject({
      kind: "matched",
      via: "user-alias",
      item: { id: "barbell-hip-thrust" },
    });

    const context = makeIdentityContext({
      catalogById: new Map(exerciseCatalog.map((e) => [e.id, e])),
      normalizationOverrides: [{
        id: "override-1",
        targetKind: "exercise-id",
        targetValue: "hip-thrust-machine",
        movementId: null,
        movementModifierIds: [],
        updatedAt: "2026-01-01",
      }],
    });
    const overridden = matchExercise("Machine Hip Thrust", [], [], context);
    expect(overridden).toMatchObject({ kind: "matched", item: { id: "hip-thrust-machine" } });
    expect(overridden).not.toHaveProperty("oec");
  });

  it("imports natural Equipment + Movement Markdown lifts without warnings and inherits catalog muscles", () => {
    const source = `# Lower & Arms — 4 weeks
## Day 1 — Glutes & Delts
### Strength
- Machine Hip Thrust | 4x8-10 | 2 RIR | 2-3 min
- Barbell Romanian Deadlift | 3x8-10 | 2 RIR | 2-3 min
- Weighted Dip | 3x8-12 | 2 RIR
- Weighted Paused Push-Up | 3x8-12
### Hypertrophy
- Seated Machine Leg Curl | 3x10-15 | 90s
- Seated Hip Abduction Machine | 2x15-25
- Standing Cable Hip Abduction | 2x15-20
- Machine Preacher Curl | 4x10-15
- Lean-Away Dumbbell Lateral Raise | 3x12-18`;
    const { program, warnings } = parseRoutine(source);
    expect(warnings).toEqual([]);
    const exercises = program.days[0].sections.flatMap((s) => s.groups.flatMap((g) => g.exercises));
    expect(exercises.map((e) => e.canonicalExerciseId)).toEqual([
      "hip-thrust-machine",
      "romanian-deadlift-barbell",
      "weighted-tricep-dips",
      "weighted-push-ups",
      "seated-leg-curl",
      "seated-hip-abduction",
      "cable-hip-abduction",
      "machine-preacher-curls",
      "lateral-raise-dumbbell",
    ]);
    // Relaxed modifier matches keep the athlete's descriptive variation wording.
    expect(exercises[2].name).toBe("Weighted Dip");
    expect(exercises[3].name).toBe("Weighted Paused Push-Up");
    expect(exercises[6].name).toBe("Standing Cable Hip Abduction");
    expect(exercises[8].name).toBe("Lean-Away Dumbbell Lateral Raise");
    expect(exercises[0].tags.primary).toEqual(expect.arrayContaining(["glutes"]));
    expect(exercises[1].tags.primary).toEqual(expect.arrayContaining(["glutes", "hamstrings"]));
    expect(exercises[2].tags.primary).toEqual(expect.arrayContaining(["triceps"]));
    expect(exercises[3].tags.primary).toEqual(expect.arrayContaining(["chest"]));
    expect(exercises[7].tags.primary).toEqual(expect.arrayContaining(["biceps"]));
    expect(exercises[8].tags.primary.length).toBeGreaterThan(0);
  });
});
