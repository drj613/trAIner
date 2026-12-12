import type { ProgramDay, ProgramExercise } from "@/lib/programs/types";

export type DiffType = "added" | "removed" | "modified";

export type ExerciseDiff = {
  exerciseId: string;
  exerciseName: string;
  type: DiffType;
  before?: ProgramExercise;
  after?: ProgramExercise;
  structure?: { before: string; after: string };
};

function flatExercises(day: ProgramDay): Map<string, ProgramExercise> {
  const map = new Map<string, ProgramExercise>();
  for (const section of day.sections) {
    for (const group of section.groups) {
      for (const ex of group.exercises) {
        map.set(ex.id, ex);
      }
    }
  }
  return map;
}

function tagsEqual(a: ProgramExercise["tags"], b: ProgramExercise["tags"]): boolean {
  const sortedJoin = (arr: string[]) => [...arr].sort().join(",");
  return (
    sortedJoin(a.primary) === sortedJoin(b.primary) &&
    sortedJoin(a.secondary) === sortedJoin(b.secondary) &&
    sortedJoin(a.incidental) === sortedJoin(b.incidental) &&
    sortedJoin(a.modifiers) === sortedJoin(b.modifiers)
  );
}

function exercisesEqual(a: ProgramExercise, b: ProgramExercise): boolean {
  return (
    a.canonicalExerciseId === b.canonicalExerciseId &&
    a.unit === b.unit &&
    a.countsTowardVolume === b.countsTowardVolume &&
    a.name === b.name &&
    a.sets === b.sets &&
    a.reps === b.reps &&
    a.load === b.load &&
    a.rest === b.rest &&
    a.notes === b.notes &&
    a.tempo === b.tempo &&
    tagsEqual(a.tags, b.tags)
  );
}

export function diffDays(before: ProgramDay, after: ProgramDay): ExerciseDiff[] {
  const beforeMap = flatExercises(before);
  const afterMap = flatExercises(after);
  const result: ExerciseDiff[] = [];

  for (const [id, beforeEx] of beforeMap) {
    const afterEx = afterMap.get(id);
    if (!afterEx) {
      result.push({ exerciseId: id, exerciseName: beforeEx.name, type: "removed", before: beforeEx });
    } else if (!exercisesEqual(beforeEx, afterEx)) {
      result.push({ exerciseId: id, exerciseName: beforeEx.name, type: "modified", before: beforeEx, after: afterEx });
    }
  }

  for (const [id, afterEx] of afterMap) {
    if (!beforeMap.has(id)) {
      result.push({ exerciseId: id, exerciseName: afterEx.name, type: "added", after: afterEx });
    }
  }

  const structure = (day: ProgramDay) => JSON.stringify(day.sections.map(s => ({
    type: s.type, name: s.name, groups: s.groups.map(g => ({
      type: g.type, notes: g.notes, exercises: g.exercises.map(e => e.id),
    })),
  })));
  if (structure(before) !== structure(after)) {
    result.push({ exerciseId: `structure:${before.id}`, exerciseName: "Sections, grouping and exercise order", type: "modified", structure: { before: structure(before), after: structure(after) } });
  }
  return result;
}

// Use the concrete setup to distinguish repeated display names. Match a
// position only when the key is unique on both sides, even after a reorder.
function slotKeys(sectionId: string, exercise: ProgramExercise): string[] {
  const name = exercise.name.toLowerCase().trim();
  const id = exercise.canonicalExerciseId;
  return [
    ...(id ? [JSON.stringify([sectionId, name, id]), JSON.stringify([null, name, id])] : []),
    JSON.stringify([sectionId, name]), JSON.stringify([null, name]),
  ];
}

function uniqueSlots(day: ProgramDay) {
  const slots = new Map<string, ProgramExercise | null>();
  for (const section of day.sections) {
    for (const group of section.groups) {
      for (const exercise of group.exercises) {
        for (const key of slotKeys(section.id, exercise)) {
          slots.set(key, slots.has(key) ? null : exercise);
        }
      }
    }
  }
  return slots;
}

/** Preserve the slot ID for an unambiguous edit. A changed setup stays a
 * removal plus an addition, even if the preferred name did not change. */
export function remapExerciseIds(original: ProgramDay, parsed: ProgramDay): ProgramDay {
  const before = uniqueSlots(original);
  const after = uniqueSlots(parsed);
  const claimed = new Set<string>();
  function remap(sectionId: string, exercise: ProgramExercise) {
    for (const key of slotKeys(sectionId, exercise)) {
      const previous = before.get(key);
      if (!previous || after.get(key) !== exercise || claimed.has(previous.id)) continue;
      if (previous.canonicalExerciseId && exercise.canonicalExerciseId &&
          previous.canonicalExerciseId !== exercise.canonicalExerciseId) continue;
      claimed.add(previous.id);
      return { ...exercise, id: previous.id };
    }
    return exercise;
  }
  return {
    ...parsed,
    sections: parsed.sections.map(section => ({
      ...section,
      groups: section.groups.map(group => ({
        ...group,
        exercises: group.exercises.map(exercise => remap(section.id, exercise)),
      })),
    })),
  };
}
