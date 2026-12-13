import { exerciseCatalog } from "./exercises";
import { makeIdentityContext } from "./identity.testFixtures";
import { matchExercise } from "./match";
import { oecForItem } from "./oec";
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
    ["Conventional Deadlift", "barbell-deadlift"],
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
    // Compound words, gym abbreviations, multi-equipment, lever->machine, and conditioning staples
    ["Lat Pulldown", "lat-pull-down"],
    ["Straight-Arm Cable Pull-Down", "straight-arm-pulldown-cable"],
    ["EZ-Bar Skull Crusher", "ez-bar-skullcrusher"],
    ["Dumbbell Skullcrushers", "dumbbell-skullcrusher"],
    ["GHR", "glute-ham-raise"],
    ["Hex Bar Deadlift", "trap-bar-deadlift"],
    ["Stiff-Leg Deadlift", "stiff-legged-deadlifts"],
    ["45-Degree Leg Press", "sled-45-leg-press"],
    ["Underhand Lat Pulldown", "supinated-grip-lat-pulldown"],
    ["Reverse-Grip Lat Pulldown", "supinated-grip-lat-pulldown"],
    ["Dumbbell Bulgarian Split Squat", "bulgarian-split-squat"],
    ["DB Bulgarian Split Squat", "bulgarian-split-squat"],
    ["Pec Deck Fly", "pec-deck"],
    ["Ab Wheel Rollout", "ab-wheel"],
    ["Machine Incline Chest Press", "lever-incline-chest-press"],
    ["Machine High Row", "lever-high-row"],
    ["Ski Erg", "ski-ergometer"],
    ["Concept2 SkiErg", "ski-ergometer"],
    ["Rower", "rowing-machine"],
    ["Concept2 Rower", "rowing-machine"],
    ["Assault Bike", "assault-bike-sprint"],
    ["Echo Bike", "assault-bike-sprint"],
    ["Med Ball Slam", "slam-medicine-ball"],
    ["Wall Ball", "wall-balls"],
    ["Broad Jump", "standing-long-jump"],
    ["Dead Hang", "deadhang"],
    ["Cat-Cow", "hands-and-knees-segmental-cat-cow"],
    ["Treadmill Incline Walk", "walking-on-incline-treadmill"],
    ["Two-Hand Kettlebell Swing", "2-handed-kettlebell-swing"],
    ["Preacher Curl with 2-Second Eccentric", "preacher-curl"],
    ["Flat Bench", "barbell-bench-press"],
    ["Chest-Supported Row", "chest-supported-dumbbell-row"],
    ["Cable Hammer Curl", "hammer-curl-cable-with-rope"],
  ])("semantically matches %s to %s", (name, expectedId) => {
    const result = matchExercise(name);
    expect(result).toMatchObject({
      kind: "matched",
      item: { id: expectedId },
    });
  });

  it("keeps Barbell Romanian Deadlift on the catalog record with glute/hamstring muscles and readable name", () => {
    const result = matchExercise("Barbell Romanian Deadlift");
    expect(result.kind).toBe("matched");
    if (result.kind !== "matched") return;
    expect(result.item.muscles.primary).toEqual(expect.arrayContaining(["glutes", "hamstrings"]));
    expect(oecForItem(result.item)?.canonicalName).toBe("Barbell Romanian Deadlift (RDL)");
    // Preserves the athlete's wording on Markdown import so re-import doesn't flip to lats.
    const { program, warnings } = parseRoutine("# T\n## Day 1 — Hinge\n### Strength\n- Barbell Romanian Deadlift | 3x8");
    expect(warnings).toEqual([]);
    const ex = program.days[0].sections[0].groups[0].exercises[0];
    expect(ex.name).toBe("Barbell Romanian Deadlift");
    expect(ex.canonicalExerciseId).toBe("romanian-deadlift-barbell");
    expect(ex.tags.primary).toEqual(expect.arrayContaining(["glutes", "hamstrings"]));
  });

  it.each([
    "Back Squat",
    "Barbell Back Squat",
    "Squat",
    "Squats",
    "squats",
    "Row",
    "row",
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
    "Paused Barbell Squat",
    "Pronated Dumbbell Curl",
    "Pronated Alternate Hammer Curl",
    "Standing Floor Press",
    "Standing Ball Leg Curl",
    "Machine Hip Thrust or Barbell Hip Thrust",
  ])("does not falsely auto-match distinct, conflicting, or absent lift %s", (name) => {
    expect(matchExercise(name).kind).toBe("unmatched");
  });

  it("deduplicates unmatched suggestions by OEC preferred group", () => {
    const result = matchExercise("Smith Machine Overhead Press");
    expect(result.kind).toBe("unmatched");
    if (result.kind !== "unmatched") return;
    const byId = new Map(exerciseCatalog.map((item) => [item.id, item]));
    const groups = result.suggestions.map((s) => {
      const item = byId.get(s.exerciseId)!;
      return oecForItem(item)?.preferredId ?? item.id;
    });
    expect(new Set(groups).size).toBe(groups.length);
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

  it("falls back to OEC sibling muscles when preferred catalog record has empty primary muscles", () => {
    const source = `# Upper — 4 weeks
## Day 1 — Press & Carry
### Strength
- Seated Shoulder Press – Barbell | 3x8
- Incline Dumbbell Row | 3x10
- Dumbbell Farmers Carry | 2x40m`;
    const { program, warnings } = parseRoutine(source);
    expect(warnings).toEqual([]);
    const exercises = program.days[0].sections[0].groups.map((g) => g.exercises[0]);
    expect(exercises[0].tags.primary.length).toBeGreaterThan(0);
    expect(exercises[1].tags.primary.length).toBeGreaterThan(0);
    expect(exercises[2].tags.primary.length).toBeGreaterThan(0);
  });

  it("title-cases lowercase OEC canonical display names on exact OEC matches", () => {
    const { program } = parseRoutine("# T\n## Day 1 — Push\n### Strength\n- Lever Seated Leg Curl | 3x10");
    expect(program.days[0].sections[0].groups[0].exercises[0].name).toBe("Lever Seated Leg Curl");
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
    // Semantic matches preserve the athlete's readable wording.
    expect(exercises[0].name).toBe("Machine Hip Thrust");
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
