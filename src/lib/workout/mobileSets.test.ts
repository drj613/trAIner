import type { ProgramDay, ProgramExercise, ProgramGroup } from "@/lib/programs/types";
import { afterSet, cellForDraft, completedRound, draftForSet, nextExercise, repeatableSet } from "./mobileSets";
import { hydrateFromLog, serialiseSets } from "./sessionState";

const lift = (id: string): ProgramExercise => ({
  id, name: id, tags: { primary: [], secondary: [], incidental: [], modifiers: [] },
});
const group: ProgramGroup = { id: "g", type: "superset", exercises: [lift("row"), lift("press")] };
const day: ProgramDay = {
  id: "d", dayNumber: 1, title: "Test",
  sections: [{ id: "s", name: "Strength", type: "strength", groups: [group] }],
};

it("keeps explicit units across a history pick, save, reload and autosave in a kg row", () => {
  const set = { setNumber: 1, weight: 142.5, reps: 6 };
  const draft = draftForSet(set);
  const cell = cellForDraft(draft, "kg");
  expect(cell).toBe("142.5lbx6");
  const sets = serialiseSets([cell!, "62.5kgx5"], "kg");
  const restored = hydrateFromLog({ exerciseId: "r", sets }, 2, "kg");
  expect(restored).toEqual(["142.5lbx6", "62.5kgx5"]);
  expect(serialiseSets(restored, "kg")).toEqual([set, { setNumber: 2, weight: 62.5, unit: "kg", reps: 5 }]);
});

it("copies only measured performance without copying a PR flag or filling in missing reps", () => {
  expect(cellForDraft(draftForSet(repeatableSet("+140x7")!))).toBe("140x7");
  expect(cellForDraft(draftForSet(repeatableSet("BWx8")!))).toBe("BWx8");
  expect(cellForDraft(draftForSet({ setNumber: 1, weight: 55 }))).toBeNull();
  for (const value of ["", "skip", "pain", "0x0", "100x3!", "1:30", "felt good"]) {
    expect(repeatableSet(value)).toBeNull();
  }
});

it("waits for a full round and moves to the next member even when performed out of order", () => {
  const cells = { row: ["", ""], press: ["", ""] };
  expect(afterSet(group, cells, "press", 0)).toBe("row");
  expect(completedRound(group, cells, "press", 0)).toBe(false);
  cells.press[0] = "90x5";
  expect(completedRound(group, cells, "row", 0)).toBe(true);
  expect(afterSet(group, cells, "row", 0)).toBe("row");
  cells.row[0] = "90x5";
  expect(afterSet(group, cells, "row", 1)).toBe("press");
  cells.press.splice(1);
  expect(completedRound(group, cells, "row", 1)).toBe(true);
});

it("prioritizes the tapped lift and offers finish only after every exercise has no empty cells", () => {
  const cells = { row: [""], press: [""] };
  expect(nextExercise(day, cells)?.id).toBe("row");
  expect(nextExercise(day, cells, "press")?.id).toBe("press");
  cells.press[0] = "skip";
  expect(nextExercise(day, cells, "press")?.id).toBe("row");
  cells.row[0] = "90x5";
  expect(nextExercise(day, cells)).toBeUndefined();
});
