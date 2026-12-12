import type { ProgramDay, ProgramExercise, ProgramGroup, WeightUnit, WorkoutSetLog } from "@/lib/programs/types";
import type { CellMap } from "./cellMap";
import { parseCellToSet } from "./sessionState";
import { parseDuration } from "./parseDuration";

export type SetDraft = { unit: WeightUnit | "BW"; weight: string; reps: string };

export function validNumber(value: string, reps: boolean): boolean {
  if (reps) return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
  return /^\d+(?:\.\d+)?$/.test(value) && Number(value) <= Number.MAX_SAFE_INTEGER;
}

export function draftForSet(set: WorkoutSetLog): SetDraft {
  return {
    unit: set.weight == null ? "BW" : set.unit === "kg" ? "kg" : "lb",
    weight: set.weight == null ? "" : String(set.weight),
    reps: set.reps == null ? "" : String(set.reps),
  };
}

export function cellForDraft(draft: SetDraft, unit: WeightUnit = "lb"): string | null {
  const reps = draft.reps.trim();
  if (!validNumber(reps, true)) return null;
  if (draft.unit === "BW") return `BWx${reps}`;
  const weight = draft.weight.trim().replace(",", ".");
  if (!validNumber(weight, false)) return null;
  const suffix = draft.unit === "kg" ? "kg" : unit === "kg" ? "lb" : "";
  return `${weight}${suffix}x${reps}`;
}

export function repeatableSet(cell: string, unit?: WeightUnit) {
  const set = parseCellToSet(cell, 1, unit);
  if (!set.reps || set.rawCell || !cellForDraft(draftForSet(set), unit)) return null;
  return set;
}

export function suggestedSet(exercise: Pick<ProgramExercise, "load" | "unit" | "reps">, previous: string): SetDraft | null {
  const load = exercise.load?.trim() ?? "";
  const reps = exercise.reps?.trim() ?? "";
  const bw = /^(bodyweight|bw)$/i.test(load);
  const last = parseCellToSet(previous, 1, exercise.unit);
  if (last.reps && last.weight === undefined && (bw || !load)) {
    return { unit: "BW", weight: "", reps: String(last.reps) };
  }
  if (!bw && last.weight !== undefined && last.reps) {
    const unit = last.unit ?? "lb";
    if (!exercise.unit || exercise.unit === unit) {
      return { unit, weight: String(last.weight), reps: String(last.reps) };
    }
  }

  // Leave timed work and complex prescriptions to the original free-text grid.
  const exact = /^\d+$/.test(reps);
  if (!exact && !/^\d+\s*[-–]\s*\d+$/.test(reps)) return null;
  if (bw) return { unit: "BW", weight: "", reps: exact ? reps : "" };
  const prescribed = /^(\d+(?:\.\d+)?)\s*(kg|lbs?)?$/i.exec(load);
  const suffix = prescribed?.[2]?.toLowerCase();
  const loadUnit = suffix ? (suffix === "kg" ? "kg" : "lb") : exercise.unit;
  const unit = exercise.unit ?? loadUnit ?? "lb";
  return {
    unit,
    weight: loadUnit && loadUnit !== unit ? "" : prescribed?.[1] ?? "",
    reps: exact ? reps : "",
  };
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
