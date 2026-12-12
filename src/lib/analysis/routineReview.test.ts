import { analyzeProgram } from "./analyze";
import { multiWeekProgram } from "./fixtures";
import { mapMuscle, mapMuscleExpanded } from "./muscles";
import { buildRoutineReview } from "./routineReview";
import { toDisplayAnalysis } from "./toDisplayAnalysis";
import { weeklyContributions } from "./volume";
import type { ProgramDocument } from "@/lib/programs/types";

function review(program: ProgramDocument) {
  return buildRoutineReview(toDisplayAnalysis(analyzeProgram(program), 0));
}

function singleExercise(tags: string[], sets = 4) {
  const program = structuredClone(multiWeekProgram);
  const day = program.days[0];
  const section = day.sections[0];
  const group = section.groups[0];
  const exercise = group.exercises[0];
  program.days = [day];
  day.sections = [section];
  section.groups = [group];
  group.exercises = [exercise];
  exercise.tags = { primary: tags, secondary: ["biceps"], incidental: ["core"], modifiers: [] };
  exercise.sets = sets;
  return { program, exercise };
}

it("explains a muscle total using the same weighted sets and aliases as the grade", () => {
  const { program } = singleExercise(["UPPER_BACK / traps", "side-delts", "side_delts"]);
  const result = analyzeProgram(program);
  const credit = weeklyContributions(program.days, 1)[0].credit;
  expect(Object.fromEntries(credit)).toEqual({ upper_back: 4, side_delts: 4, biceps: 2, core: 1 });
  expect(result.sessions[0].muscleSetCounts).toEqual({ upper_back: 4, side_delts: 4 });
  expect(result.sessions[0].unmappedExercises).toEqual([]);
  expect(result.balance.movementPatternsCovered).toContain("horizontal_pull");
  expect(review(program).trained.map(m => m.sets)).toEqual([4, 4, 2, 1]);
  expect(mapMuscle("  spinal_erectors ")).toBe("lower_back");
  expect(mapMuscleExpanded("constructor")).toEqual([]);
});

it("flags ambiguous working tags without assigning them to a specific muscle", () => {
  const { program, exercise } = singleExercise(["delts"]);
  const result = review(program);
  expect(result.unmapped).toEqual([exercise.name]);
  expect(result.takeaway.title).toMatch(/incomplete/);
  expect(result.trained.some(m => m.muscle === "side_delts")).toBe(false);
  expect(result.weeks[0].sets).toBe(4);
  expect(review({ ...program, goal: "endurance" }).takeaway.title).not.toMatch(/incomplete/);
});

it("keeps excluded work out of both the weekly contribution list and the takeaway", () => {
  const { program, exercise } = singleExercise(["quads"], 32);
  exercise.countsTowardVolume = false;
  expect(weeklyContributions(program.days, 1)).toEqual([]);
  expect(review(program).takeaway.title).toMatch(/No working sets/);
  expect(review(program).perWorkout).toBe("0");
});

it("counts repeated day names once per workout, keeps the correct destination and orders sparse weeks", () => {
  const { program } = singleExercise(["glutes"], 29);
  const peak = structuredClone(program.days[0]);
  peak.id = "peak";
  peak.weekNumber = 5;
  peak.sections[0].groups[0].exercises[0].sets = 31;
  program.days.unshift(peak);
  const result = review(program);
  expect(result.weeks.map(w => [w.number, w.sets])).toEqual([[1, 29], [5, 31]]);
  expect(result.takeaway.title).toBe("2 of 2 workouts over 25 working sets");
  expect(result.takeaway.session?.dayId).toBe("peak");
  expect(result.perWeek).toBe("29–31");
});

it("preserves a weekly median while showing the sets that actually contribute in a selected week", () => {
  const program = multiWeekProgram;
  const result = review(program);
  expect(result.trained.find(m => m.muscle === "chest")?.sets).toBe(3.5);
  expect(weeklyContributions(program.days, 4)[0].credit.get("chest")).toBe(2);
});

it("points to the upcoming peak when the heaviest day repeats and compares adjacent weeks", () => {
  const { program } = singleExercise(["quads"], 32);
  const first = program.days[0];
  const light = structuredClone(first);
  light.sections[0].groups[0].exercises[0].sets = 15;
  program.days = [first, { ...light, id: "lighter", weekNumber: 2 }, { ...first, id: "later", weekNumber: 3 }];
  const result = buildRoutineReview(toDisplayAnalysis(analyzeProgram(program), 0), 2);
  expect(result.takeaway.session?.dayId).toBe("later");
  expect(result.weeklyNote).toBe("Week 2 · 15 sets (-17 vs W1)");
});
