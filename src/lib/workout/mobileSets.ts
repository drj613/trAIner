import type { ProgramDay, ProgramExercise, ProgramGroup, WeightUnit, WorkoutSetLog } from "@/lib/programs/types";
import type { CellMap } from "./cellMap";
import { parseCellToSet } from "./sessionState";
import { parseDuration } from "./parseDuration";

function validReps(reps: unknown): reps is number {
  return typeof reps === "number" && Number.isSafeInteger(reps) && reps > 0;
}

function validWeight(weight: unknown): weight is number {
  return typeof weight === "number" && Number.isFinite(weight) && weight >= 0 && weight <= Number.MAX_SAFE_INTEGER;
}

export function cellForSet(set: WorkoutSetLog, unit: WeightUnit = "lb"): string | null {
  if (!validReps(set.reps)) return null;
  if (set.weight == null) return `BWx${set.reps}`;
  if (!validWeight(set.weight)) return null;
  const suffix = set.unit === "kg" ? "kg" : unit === "kg" ? "lb" : "";
  return `${set.weight}${suffix}x${set.reps}`;
}

export function reuseCellForSet(set: WorkoutSetLog, unit: WeightUnit = "lb"): string | null {
  const complete = cellForSet(set, unit);
  if (complete) return complete;
  if (!validWeight(set.weight)) return null;
  const suffix = set.unit === "kg" ? "kg" : unit === "kg" ? "lb" : "";
  return `${set.weight}${suffix}`;
}

export function repeatableSet(cell: string, unit?: WeightUnit) {
  const set = parseCellToSet(cell, 1, unit);
  if (!set.reps || set.rawCell || !cellForSet(set, unit)) return null;
  return set;
}

export function restSeconds(ex: ProgramExercise): number | undefined {
  return parseDuration(ex.rest ?? "") ?? parseDuration(ex.notes ?? "");
}

export function roundRestSeconds(group: ProgramGroup, current: ProgramExercise, durations: Record<string, number>) {
  // The last member usually carries the round interval. An explicit zero
  // means no rest, even when a different member lists a positive duration.
  const interval = (ex: ProgramExercise) => durations[ex.id] ?? restSeconds(ex);
  if (group.type === "single") return interval(current) ?? 90;
  const last = group.exercises.at(-1) ?? current;
  return interval(last) ?? interval(current) ?? group.exercises.map(interval).find(s => s != null) ?? 90;
}

export function groupFor(day: ProgramDay, exerciseId: string) {
  return day.sections.flatMap(section => section.groups)
    .find(group => group.exercises.some(ex => ex.id === exerciseId));
}

// In a circuit, each member gets a turn before the next round. Exercises
// with fewer prescribed sets stop participating once their cells run out.
export function completedRound(group: ProgramGroup, cells: CellMap, id: string, index: number) {
  return group.type === "single" || group.exercises.every(ex =>
    ex.id === id || index >= (cells[ex.id]?.length ?? 0) || Boolean(cells[ex.id]?.[index]?.trim()));
}

export function nextExercise(day: ProgramDay, cells: CellMap, preferred?: string) {
  const exercises = day.sections.flatMap(section => section.groups.flatMap(g => g.exercises));
  const hasRoom = (ex: ProgramExercise) => cells[ex.id]?.includes("");
  const current = exercises.find(ex => ex.id === preferred);
  return current && hasRoom(current) ? current : exercises.find(hasRoom);
}

export function afterSet(group: ProgramGroup, cells: CellMap, id: string, index: number) {
  if (group.type === "single") return id;
  const round = completedRound(group, cells, id, index) ? index + 1 : index;
  return group.exercises.find(ex => (ex.id !== id || round !== index) && cells[ex.id]?.[round] === "")?.id;
}
