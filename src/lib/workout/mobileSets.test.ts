import type { ProgramDay, ProgramExercise, ProgramGroup } from "@/lib/programs/types";
import { afterSet, cellForSet, completedRound, nextExercise, repeatableSet, reuseCellForSet, roundRestSeconds } from "./mobileSets";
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
  const cell = reuseCellForSet(set, "kg");
  expect(cell).toBe("142.5lbx6");
  const sets = serialiseSets([cell!, "62.5kgx5"], "kg");
  const restored = hydrateFromLog({ exerciseId: "r", sets }, 2, "kg");
  expect(restored).toEqual(["142.5lbx6", "62.5kgx5"]);
  expect(serialiseSets(restored, "kg")).toEqual([set, { setNumber: 2, weight: 62.5, unit: "kg", reps: 5 }]);
});

it("formats weight-only history sets for reuse while refusing to repeat incomplete sets", () => {
  expect(reuseCellForSet({ setNumber: 1, weight: 55 })).toBe("55");
  expect(reuseCellForSet({ setNumber: 1, weight: 55 }, "kg")).toBe("55lb");
  expect(reuseCellForSet({ setNumber: 1, weight: 62.5, unit: "kg" }, "lb")).toBe("62.5kg");
  expect(cellForSet({ setNumber: 1, weight: 55 })).toBeNull();
});

it("skips unavailable members and uses a group rest time even if only the first lift has one", () => {
  expect(completedRound(group, { row: [""] }, "row", 0)).toBe(true);
  const [row, press] = group.exercises;
  const pair = { ...group, exercises: [{ ...row, rest: "75s" }, press] };
  expect(roundRestSeconds(pair, press, {})).toBe(75);
  expect(roundRestSeconds(pair, press, { row: 45 })).toBe(45);
  expect(roundRestSeconds(pair, press, { row: 45, press: 0 })).toBe(0);
});

it("copies only measured performance without copying a PR flag or filling in missing reps", () => {
  expect(cellForSet(repeatableSet("+140x7")!)).toBe("140x7");
  expect(cellForSet(repeatableSet("BWx8")!)).toBe("BWx8");
  expect(cellForSet({ setNumber: 1, weight: 55 })).toBeNull();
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
