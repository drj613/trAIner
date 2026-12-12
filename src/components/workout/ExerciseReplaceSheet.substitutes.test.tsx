import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { deleteDB } from "idb";
import { ExerciseNormalizationProvider } from "@/components/app/ExerciseNormalizationProvider";
import type { ProgramDay, ProgramExercise, WorkoutLogDocument } from "@/lib/programs/types";
import { DB_NAME, resetDbConnection } from "@/lib/storage/appDb";
import { logRepo } from "@/lib/storage/logRepo";
import { swapExercise } from "@/lib/workout/exerciseSwap";
import { ExerciseReplaceSheet } from "./ExerciseReplaceSheet";

const bench: ProgramExercise = {
  id: "bench-slot", name: "Barbell Bench Press", canonicalExerciseId: "barbell-bench-press",
  load: "135 lb", sets: 3, reps: "8",
  tags: { primary: ["chest"], secondary: [], incidental: [], modifiers: [] },
};
const day: ProgramDay = {
  id: "day", title: "Upper", dayNumber: 1,
  sections: [{ id: "main", type: "strength", name: "Main", groups: [
    { id: "group", type: "single", exercises: [bench] },
  ] }],
};

const lastWorkout: WorkoutLogDocument = {
  id: "previous", programId: "my-plan", dayId: "day",
  performedAt: "2026-11-01T12:00:00Z", completedAt: "2026-11-01T13:00:00Z",
  entries: [
    { exerciseId: "other-slot", canonicalExerciseId: "incline-dumbbell-bench-press", sets: [
      { setNumber: 1, weight: 15, unit: "kg", reps: 8 },
      { setNumber: 2, weight: 17.5, unit: "kg", reps: 7 },
      { setNumber: 3, rawCell: "skip" },
    ] },
    { exerciseId: "some-slot", canonicalExerciseId: "machine-bench-press", sets: [
      { setNumber: 1, weight: 80, reps: 10 },
    ] },
  ],
};

function setup(hasLoggedWork = false) {
  const user = userEvent.setup();
  const onSelect = jest.fn();
  const onClose = jest.fn();
  render(
    <ExerciseNormalizationProvider>
      <ExerciseReplaceSheet exercise={bench} currentLogId="current" hasLoggedWork={hasLoggedWork}
        onSelect={onSelect} onClose={onClose} />
    </ExerciseNormalizationProvider>,
  );
  const sheet = screen.getByRole("dialog", { name: "Find a substitute" });
  return { user, onSelect, onClose, ui: within(sheet) };
}

beforeEach(async () => {
  resetDbConnection();
  await deleteDB(DB_NAME);
  await logRepo.save(lastWorkout);
  await logRepo.save({
    ...lastWorkout, id: "current", performedAt: "2026-11-03T12:00:00Z", completedAt: undefined,
    entries: [{ ...lastWorkout.entries[0], sets: [{ setNumber: 1, weight: 42, reps: 8 }] }],
  });
  await logRepo.save({
    ...lastWorkout, id: "skipped", performedAt: "2026-11-02T12:00:00Z", skippedAt: "2026-11-02T12:05:00Z",
    entries: [{ ...lastWorkout.entries[0], sets: [{ setNumber: 1, weight: 999, reps: 1 }] }],
  });
});
afterEach(resetDbConnection);

test("same movement opens with familiar versions first and the last actual set for each", async () => {
  const { ui, user } = setup();
  await ui.findByText("Last set · 17.5 kg × 7");
  const incline = ui.getByRole("button", { name: /Incline Dumbbell Bench Press.*17.5 kg × 7/ });
  expect(ui.getByRole("button", { name: /Machine Bench Press.*80 lb × 10/ })).toBeInTheDocument();
  expect(ui.getAllByText("Barbell Bench Press")).toHaveLength(1);
  await user.selectOptions(ui.getByLabelText("Available equipment"), "dumbbell");
  const candidates = ui.getAllByRole("button", { pressed: false });
  expect(candidates[0]).toHaveTextContent("Incline Dumbbell Bench Press");
  expect(candidates[0]).toHaveTextContent(incline.textContent!);
  expect(candidates[1]).not.toHaveTextContent("Last set");
  expect(ui.queryByRole("button", { name: /Machine Bench Press/ })).toBeNull();
  await user.selectOptions(ui.getByLabelText("Primary muscle"), "quads");
  expect(ui.queryByRole("button", { name: /Incline Dumbbell Bench Press/ })).toBeNull();
});

test("does not carry the old prescription unless explicitly checked and resets that choice on a new pick", async () => {
  const { user, ui, onSelect } = setup();
  await user.click(await ui.findByRole("button", { name: /Incline Dumbbell Bench Press/, pressed: false }));
  const keep = ui.getByRole("checkbox", { name: /Keep the original load \(135 lb\)/ });
  expect(keep).not.toBeChecked();
  await user.click(keep);
  await user.click(ui.getByRole("button", { name: /Machine Bench Press/, pressed: false }));
  expect(keep).not.toBeChecked();
  await user.click(ui.getByRole("button", { name: "Replace exercise" }));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "machine-bench-press" }), false);
  const [item, carry] = onSelect.mock.calls[0];
  const updated = swapExercise(day, bench.id, item, carry).sections[0].groups[0].exercises[0];
  expect(updated).toMatchObject({ id: bench.id, canonicalExerciseId: "machine-bench-press", reps: "8", sets: 3 });
  expect(updated.load).toBeUndefined();
  expect(bench.load).toBe("135 lb");
  await user.click(keep);
  await user.click(ui.getByRole("button", { name: "Replace exercise" }));
  expect(onSelect).toHaveBeenLastCalledWith(expect.objectContaining({ id: "machine-bench-press" }), true);
});

test("can look up alternatives but cannot relabel logged work", async () => {
  const { user, ui, onSelect, onClose } = setup(true);
  await ui.findByText("Last set · 80 lb × 10");
  await user.click(ui.getByRole("button", { name: /Machine Bench Press.*80 lb × 10/ }));
  expect(ui.getByRole("status")).toHaveTextContent(/already has sets or notes/);
  expect(ui.queryByRole("button", { name: "Replace exercise" })).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
  await user.keyboard("{Escape}");
  expect(onClose).toHaveBeenCalled();
});

test("each alternate setup shows and selects only its own previous weight", async () => {
  await logRepo.save({
    ...lastWorkout, id: "another-setup", entries: [{
      exerciseId: "other-incline", canonicalExerciseId: "incline-dumbbell-press",
      sets: [{ setNumber: 1, weight: 60, reps: 5 }],
    }],
  });
  const { ui, user, onSelect } = setup();
  await ui.findByText("Last set · 17.5 kg × 7");
  expect(ui.queryByText("Last set · 60 lb × 5")).toBeNull();
  const setups = ui.getByRole("button", { name: "Other setups for Incline Dumbbell Bench Press" });
  expect(setups).toHaveTextContent("1 logged");
  await user.click(setups);
  const alternate = ui.getByRole("button", { name: /^Incline Dumbbell Press .*60 lb × 5/ });
  expect(alternate).not.toHaveTextContent("17.5 kg");
  await user.click(alternate);
  await user.click(ui.getByRole("button", { name: "Replace exercise" }));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "incline-dumbbell-press" }), false);
});
