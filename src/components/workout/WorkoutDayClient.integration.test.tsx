/**
 * Integration tests for session persistence on the workout day screen.
 *
 * Unlike WorkoutDayClient.test.tsx these do NOT mock logRepo — they run
 * against the real repository on fake-indexeddb, exercising the actual
 * read-modify-write save path. This is the layer where duplicate-session
 * and empty-historical-day bugs live.
 *
 * jest.config.js pins TZ=America/New_York so the local-vs-UTC calendar
 * boundary (~8pm–midnight local) is reproducible.
 */
import { render, screen, act, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { fireEvent } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ExerciseNormalizationProvider } from "@/components/app/ExerciseNormalizationProvider";
import { deleteDB } from "idb";
import { WorkoutDayClient } from "./WorkoutDayClient";
import { DB_NAME, resetDbConnection } from "@/lib/storage/appDb";
import { logRepo } from "@/lib/storage/logRepo";
import { aliasRepo } from "@/lib/storage/aliasRepo";
import { exportBackup, restoreBackup } from "@/lib/backup/backup";
import type { ProgramDocument } from "@/lib/programs/types";

const makeExercise = (id: string, name: string, canonicalExerciseId?: string) => ({
  id, name, sets: 2, reps: "5",
  ...(canonicalExerciseId ? { canonicalExerciseId } : {}),
  tags: { primary: [], secondary: [], incidental: [], modifiers: [] },
});

const program: ProgramDocument = {
  id: "p1", title: "Test Program", source: "import", active: true,
  days: [
    {
      id: "day-1", dayNumber: 1, title: "Push Day",
      sections: [{
        id: "s1", name: "Main", type: "strength",
        groups: [{ id: "g1", type: "single", exercises: [makeExercise("e1", "Bench Press", "canon-bench")] }],
      }],
    },
    {
      id: "day-2", dayNumber: 2, title: "Pull Day",
      sections: [{
        id: "s2", name: "Main", type: "strength",
        groups: [{ id: "g2", type: "single", exercises: [makeExercise("e2", "Pull-Up")] }],
      }],
    },
  ],
  overrides: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

jest.mock("@/components/app/LocalDataProvider", () => ({
  useLocalData: () => ({
    programs: [program],
    profile: undefined,
    loading: false,
    error: undefined,
    refresh: jest.fn().mockResolvedValue(undefined),
    saveProgram: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock("@/lib/analytics/analyticsSeam", () => ({
  trackWorkoutEvent: jest.fn().mockResolvedValue(undefined),
}));

// `ExerciseNormalizationProvider` is mounted at the app root
// (`src/main.tsx`), and `WorkoutBody` resolves the tapped slot's identity
// through it to load family-wide history. Rendering the component without it is
// not a shape the app can produce.
function renderDay(dayId = "day-1") {
  return render(
    <ExerciseNormalizationProvider>
      <MemoryRouter initialEntries={[`/programs/p1/days/${dayId}`]}>
        <Routes>
          <Route path="/programs/:id/days/:dayId" element={<WorkoutDayClient />} />
        </Routes>
      </MemoryRouter>
    </ExerciseNormalizationProvider>
  );
}

function cell(exId: string, i: number): HTMLInputElement {
  const el = document.getElementById(`cell-${exId}-${i}`);
  if (!el) throw new Error(`cell-${exId}-${i} not found`);
  return el as HTMLInputElement;
}

// Captured before fake timers install so we can yield to the real event
// loop (fake-indexeddb schedules its callbacks on the outer realm's timers).
const realSetTimeout = globalThis.setTimeout.bind(globalThis);

function realSleep(ms: number) {
  return new Promise<void>((r) => realSetTimeout(r, ms));
}

/** Let pending debounce timers fire and IndexedDB callbacks settle. */
async function drainSaves() {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2500);
  });
  await act(async () => {
    for (let i = 0; i < 25; i++) await realSleep(0);
  });
}

function useFakeClock(iso: string) {
  jest.useFakeTimers({
    doNotFake: ["setImmediate", "clearImmediate", "nextTick", "queueMicrotask"],
  });
  jest.setSystemTime(new Date(iso));
}

async function typeIntoCell(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLInputElement,
  value: string,
) {
  await user.clear(input);
  await user.type(input, value);
  fireEvent.blur(input); // commit (mirrors how sets are entered on device)
}

beforeEach(async () => {
  resetDbConnection();
  await deleteDB(DB_NAME);
  resetDbConnection();
});

afterEach(async () => {
  jest.useRealTimers();
  // Let any in-flight unmount-flush saves land before closing the
  // connection, so the next test's deleteDB isn't blocked.
  await realSleep(120);
  resetDbConnection();
});

describe("session persistence — no phantom or duplicate logs", () => {
  it("keeps a replaced empty exercise out of the live set count without losing its stored entry", async () => {
    const performedAt = "2026-06-11T15:00:00.000Z";
    useFakeClock(performedAt);
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const replaced = { exerciseId: "old-slot", exerciseName: "Old Press", sets: [] };
    await logRepo.save({
      id: "in-progress", programId: program.id, dayId: "day-1", performedAt,
      entries: [replaced, { exerciseId: "e1", sets: [{ setNumber: 1, weight: 80, reps: 5 }] }],
    });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("80x5"));
    expect(screen.getByText("1/2 sets")).toBeInTheDocument();
    await typeIntoCell(user, cell("e1", 1), "85x5");
    await drainSaves();
    expect(screen.getByText("2/2 sets")).toBeInTheDocument();
    expect((await logRepo.get("in-progress"))?.entries[0]).toEqual(replaced);
  });

  it("visiting a day and navigating away writes no log", async () => {
    const view = renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    view.unmount();
    // Allow the unmount flush + any in-flight IDB work to settle.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });

    expect(await logRepo.list()).toHaveLength(0);
  });

  it("an evening session survives leaving and returning without duplicating", async () => {
    // 2026-06-11T03:30Z == 2026-06-10 23:30 EDT: UTC date ≠ local date.
    useFakeClock("2026-06-11T03:30:00.000Z");
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });

    const first = renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "80x5");
    await drainSaves();
    expect(await logRepo.list()).toHaveLength(1);

    first.unmount();
    await drainSaves();

    // Coming back the same evening must show the logged set…
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("80x5"));

    // …and continuing to log must update the SAME session, not mint a new one.
    await typeIntoCell(user, cell("e1", 1), "85x5");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].entries[0].sets).toHaveLength(2);
  });
});

describe("historical sessions", () => {
  it("labels stored pounds explicitly when the completed snapshot used kg and the live routine uses lb", async () => {
    const snapshot = structuredClone(program.days[0]);
    snapshot.sections[0].groups[0].exercises[0].unit = "kg";
    await logRepo.save({
      id: "snapshot", programId: "p1", dayId: "day-1", prescriptionSnapshot: snapshot,
      performedAt: "2026-06-08T22:00:00.000Z", completedAt: "2026-06-08T23:00:00.000Z",
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 135, reps: 5 }] }],
    });
    useFakeClock("2026-06-10T16:00:00.000Z");
    renderDay();
    await screen.findByText(/Viewing completed session/);
    expect(cell("e1", 0)).toHaveValue("135lbx5");
    await drainSaves();
    expect((await logRepo.get("snapshot"))?.entries[0].sets).toEqual([{ setNumber: 1, weight: 135, reps: 5 }]);
  });

  it("a day completed on an earlier date shows that session's lifts read-only", async () => {
    await logRepo.save({
      id: "old-session",
      programId: "p1",
      dayId: "day-1",
      performedAt: "2026-06-08T22:00:00.000Z",
      completedAt: "2026-06-08T23:00:00.000Z",
      entries: [
        {
          exerciseId: "e1",
          exerciseName: "Bench Press",
          sets: [
            { setNumber: 1, weight: 100, reps: 5 },
            { setNumber: 2, weight: 100, reps: 4 },
          ],
        },
      ],
    });

    useFakeClock("2026-06-10T16:00:00.000Z"); // June 10, noon EDT
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });

    // The historical session's lifts are visible…
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("100x5"));
    expect(cell("e1", 1)).toHaveValue("100x4");
    // …read-only, with the session date surfaced…
    expect(cell("e1", 0)).toHaveAttribute("readonly");
    expect(screen.getByText(/2026-06-08/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /more actions for bench press/i }));
    expect(screen.getByRole("button", { name: /edit prescription for bench press/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /replace bench press from catalogue/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /history for bench press/i })).toBeEnabled();
    // …and the Finish button reflects the completed state.
    expect(screen.getByRole("button", { name: /completed/i })).toBeDisabled();

    // Merely viewing the historical session must not write anything.
    await drainSaves();
    expect(await logRepo.list()).toHaveLength(1);
  });

  it("an in-progress session from an earlier date is resumed, not duplicated", async () => {
    await logRepo.save({
      id: "in-progress",
      programId: "p1",
      dayId: "day-1",
      performedAt: "2026-06-10T01:00:00.000Z", // June 9, 9pm EDT — yesterday local
      entries: [
        {
          exerciseId: "e1",
          exerciseName: "Bench Press",
          sets: [{ setNumber: 1, weight: 60, reps: 10 }],
        },
      ],
    });

    useFakeClock("2026-06-10T16:00:00.000Z");
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });

    await waitFor(() => expect(cell("e1", 0)).toHaveValue("60x10"));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 1), "65x10");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].id).toBe("in-progress");
    expect(logs[0].entries[0].sets).toHaveLength(2);
  });

  it("history follows the exercise across routines (matched by canonical id)", async () => {
    // A completed session under a DIFFERENT program ("p0", an earlier routine)
    // for an exercise whose canonical id matches the current routine's slot.
    // A new routine has a new program.id, so scoping history to program.id
    // would hide this prior session.
    await logRepo.save({
      id: "prior-routine-session",
      programId: "p0", // different program / earlier routine
      dayId: "old-day",
      performedAt: "2026-05-01T22:00:00.000Z",
      completedAt: "2026-05-01T23:00:00.000Z",
      entries: [
        {
          exerciseId: "old-slot-id", // legacy slot id, won't collide
          exerciseName: "Bench Press",
          canonicalExerciseId: "canon-bench", // matches p1/day-1/e1
          sets: [
            { setNumber: 1, weight: 120, reps: 5 },
            { setNumber: 2, weight: 110, reps: 4 },
          ],
        },
      ],
    });

    useFakeClock("2026-06-10T16:00:00.000Z");
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay(); // renders program p1, day-1 (slot e1 → canon-bench)
    await screen.findByRole("heading", { level: 1, name: "Push Day" });

    await user.click(
      screen.getByRole("button", { name: /history for bench press/i }),
    );

    const dialog = await screen.findByRole("dialog");
    // The prior routine's session must appear in this routine's history.
    // The drawer formats the local session date (2026-05-01 → "May 1 (Fri)").
    await waitFor(() => expect(within(dialog).getByText("May 1 (Fri)")).toBeInTheDocument());
    expect(within(dialog).getByText("120x5")).toBeInTheDocument();
  });

  it("Start new session on a previously-completed day begins a fresh editable session", async () => {
    await logRepo.save({
      id: "old-session",
      programId: "p1",
      dayId: "day-1",
      performedAt: "2026-06-08T22:00:00.000Z",
      completedAt: "2026-06-08T23:00:00.000Z",
      entries: [
        {
          exerciseId: "e1",
          exerciseName: "Bench Press",
          sets: [{ setNumber: 1, weight: 100, reps: 5 }],
        },
      ],
    });

    useFakeClock("2026-06-10T16:00:00.000Z");
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("100x5"));

    await user.click(screen.getByRole("button", { name: /start new session/i }));

    // Fresh, editable session.
    await waitFor(() => expect(cell("e1", 0)).toHaveValue(""));
    expect(cell("e1", 0)).not.toHaveAttribute("readonly");
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "105x5");
    await drainSaves();

    const logs = (await logRepo.list()).sort((a, b) =>
      a.performedAt.localeCompare(b.performedAt)
    );
    expect(logs).toHaveLength(2);
    expect(logs[0].id).toBe("old-session");
    expect(logs[0].entries[0].sets).toEqual([{ setNumber: 1, weight: 100, reps: 5 }]);
    expect(logs[1].performedDate).toBe("2026-06-10");
    expect(logs[1].entries[0].sets).toEqual([{ setNumber: 1, weight: 105, reps: 5 }]);
  });
});

/**
 * Reading a stored log must never take a surface down.
 *
 * `src/lib/storage/appDb.ts:186-195` deliberately preserves a log whose content
 * it cannot read, and the plan's v7 ruling deliberately preserves a log whose
 * only entry is `null`, because the unreadable value "may be standing in for
 * real sets we have no way to recover". Those logs therefore exist in real
 * storage, and one of them must never remove another workout from view — nor,
 * worse, silently discard work the user is entering right now.
 */
describe("a log we cannot read must not disable the day screen", () => {
  it("opens the history drawer when one stored log's performedDate is not a string", async () => {
    for (const [i, performedDate] of [
      "2026-06-05", 7, "2026-06-07",
    ].entries()) {
      await logRepo.save({
        id: `h-${i}`,
        programId: "p1",
        dayId: "day-1",
        performedAt: `2026-06-0${5 + i}T22:00:00.000Z`,
        performedDate,
        completedAt: `2026-06-0${5 + i}T23:00:00.000Z`,
        entries: [{
          exerciseId: "e1",
          exerciseName: "Bench Press",
          sets: [{ setNumber: 1, weight: 100 + i, reps: 5 }],
        }],
      } as unknown as Parameters<typeof logRepo.save>[0]);
    }

    const user = userEvent.setup();
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });

    await user.click(screen.getByRole("button", { name: "History for Bench Press" }));

    const drawer = await screen.findByRole("dialog", { name: "History for Bench Press" });
    // All three workouts, not just the readable ones.
    expect(within(drawer).getByText("100x5")).toBeInTheDocument();
    expect(within(drawer).getByText("101x5")).toBeInTheDocument();
    expect(within(drawer).getByText("102x5")).toBeInTheDocument();
  });

  it("records the set being typed when another log's performedAt is not a string", async () => {
    await logRepo.save({
      id: "d-1", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-08T22:00:00.000Z",
      completedAt: "2026-06-08T23:00:00.000Z",
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 100, reps: 5 }] }],
    });
    await logRepo.save({
      id: "d-2", programId: "p1", dayId: "day-1",
      performedAt: 7,
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 110, reps: 5 }] }],
    } as unknown as Parameters<typeof logRepo.save>[0]);
    await logRepo.save({
      id: "d-3", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-09T22:00:00.000Z",
      completedAt: "2026-06-09T23:00:00.000Z",
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 120, reps: 5 }] }],
    });

    useFakeClock("2026-06-10T16:00:00.000Z");
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    // The most recent readable session was completed on an earlier date, so the
    // screen offers a fresh one — the ordinary healthy-data path.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /start new session/i })).toBeInTheDocument()
    );
    await user.click(screen.getByRole("button", { name: /start new session/i }));

    await typeIntoCell(user, cell("e1", 0), "225x5");
    await drainSaves();

    const logs = await logRepo.list();
    const typed = logs.filter((l) => !["d-1", "d-2", "d-3"].includes(l.id));
    expect(typed).toHaveLength(1);
    expect(typed[0].entries[0].sets).toEqual([{ setNumber: 1, weight: 225, reps: 5 }]);
    // …and the log we could not read is still there, untouched.
    expect(logs.find((l) => l.id === "d-2")).toMatchObject({ performedAt: 7 });
  });

  it("records the set being typed when today's log holds a null entry", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "e-1", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: [null],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].entries.some(
      (e) => e && e.exerciseId === "e1"
        && JSON.stringify(e.sets) === JSON.stringify([{ setNumber: 1, weight: 315, reps: 3 }]),
    )).toBe(true);
    // …and the entry we could not read is still there, at the index it was
    // stored at. The grid rebuilds `entries` wholesale, so without this the
    // rewrite would delete a value the v7 ruling keeps on purpose.
    expect(logs[0].entries[0]).toBeNull();
  });

  it("keeps an entry whose sets carry an unplaceable setNumber through a rewrite", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "s-1", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: [
        { exerciseId: "gone", exerciseName: "Old Lift", sets: [{ setNumber: {}, weight: 95, reps: 5 }] },
      ],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "225x5");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].entries[0]).toMatchObject({
      exerciseId: "gone",
      sets: [{ setNumber: {}, weight: 95, reps: 5 }],
    });
    expect(logs[0].entries.some((e) => e.exerciseId === "e1")).toBe(true);
  });

  it("writes no phantom entry when today's log has a non-array entries", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-1", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: "corrupt",
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();

    const logs = await logRepo.list();
    for (const log of logs) {
      for (const entry of Array.isArray(log.entries) ? log.entries : []) {
        expect(entry.exerciseId).not.toBe("undefined");
      }
    }
    // The set the user just typed is recorded.
    expect(logs.some((l) => JSON.stringify(l.entries).includes('"weight":315'))).toBe(true);
  });

  // A non-array `entries` is the one shape preserve-by-index cannot cover:
  // there is no index to merge into, so the autosave rewrite replaced the value
  // with a proper array and the original was gone. The standing rule is that
  // unreadable content is never grounds for deletion — a corrupt `entries`
  // string may literally hold the user's sets as text, and normalising it away
  // removes the last chance of manual recovery, permanently and silently.
  it("parks an unreadable entries value on the log instead of overwriting it", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-2", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: "bench 225x5, 235x5, 245x3",
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    // The user kept logging…
    expect(logs[0].entries.some(
      (e) => e && e.exerciseId === "e1"
        && JSON.stringify(e.sets) === JSON.stringify([{ setNumber: 1, weight: 315, reps: 3 }]),
    )).toBe(true);
    // …and the only copy of whatever that string held is still on the record.
    expect(logs[0].unreadableEntries).toBe("bench 225x5, 235x5, 245x3");
  });

  it("parks the unreadable value once and carries it through later rewrites", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-3", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: { note: "hand-edited" },
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();
    // A second write over the now-normalised record must not lose the park, and
    // must not re-park the array it just wrote over the original.
    await typeIntoCell(user, cell("e1", 1), "325x2");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].unreadableEntries).toEqual({ note: "hand-edited" });
    expect(Array.isArray(logs[0].entries)).toBe(true);
  });

  it("does not park an absent entries — absent is not unreadable", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-4", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect("unreadableEntries" in logs[0]).toBe(false);
  });

  it("does not park a healthy entries array — the ordinary log is untouched", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-6", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 225, reps: 5 }] }],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("225x5"));

    await typeIntoCell(user, cell("e1", 1), "235x5");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    // Parking a readable array would copy every healthy log's entries into a
    // second field that nothing ever clears — silent duplication of the whole
    // history, not preservation.
    expect("unreadableEntries" in logs[0]).toBe(false);
  });

  it("does not park a null entries — null holds nothing to recover", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-7", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: null,
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect("unreadableEntries" in logs[0]).toBe(false);
  });

  // Parking is only worth anything if the key survives the user's backup.
  // If export/restore dropped it, the value would *look* preserved and vanish
  // on the next restore — worse than the loss it prevents.
  it("carries the parked value through a backup export and restore", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "c-5", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      entries: "bench 225x5",
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    const view = renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    await typeIntoCell(user, cell("e1", 0), "315x3");
    await drainSaves();
    view.unmount();
    await drainSaves();

    // Through the file, not through the object: JSON is what the user's backup
    // actually is.
    const file = JSON.parse(JSON.stringify(await exportBackup()));
    expect(file.logs[0].unreadableEntries).toBe("bench 225x5");
    await restoreBackup(file);

    const restored = await logRepo.list();
    expect(restored).toHaveLength(1);
    expect(restored[0].unreadableEntries).toBe("bench 225x5");
    expect(restored[0].entries.some((e) => e.exerciseId === "e1")).toBe(true);
  });

  it("records the set being typed when today's log has an unreadable day note", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "n-1", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      dayNote: {},
      entries: [],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await typeIntoCell(user, cell("e1", 0), "225x5");
    await drainSaves();

    // Pulling an unreadable dayNote into state made `dn.trim()` throw inside
    // `saveCells`, which discarded the set with nothing on screen to say so.
    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    expect(logs[0].entries[0].sets).toEqual([{ setNumber: 1, weight: 225, reps: 5 }]);
    // The note we could not read is left exactly as it was.
    expect(logs[0].dayNote).toEqual({});
  });

  it("finishes a day whose stored day note is unreadable", async () => {
    // `saveCells` short-circuits `dn.trim()` whenever any entry has sets, so the
    // shape that reaches it is a session with nothing logged — finishing or
    // skipping an empty day. Pulling the unreadable note into state made that
    // throw, and the day could never be marked complete.
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "n-2", programId: "p1", dayId: "day-1",
      performedAt: "2026-06-10T15:00:00.000Z",
      performedDate: "2026-06-10",
      dayNote: {},
      entries: [],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );

    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    await user.click(await screen.findByRole("button", { name: /finish anyway/i }));
    await drainSaves();

    expect(screen.queryByText(/trim is not a function/i)).not.toBeInTheDocument();
    const logs = await logRepo.list();
    expect(logs[0].completedAt).toEqual(expect.any(String));
    expect(logs[0].dayNote).toEqual({});
  });

  it("dates the rewrite by today when the resumed log's own date is unreadable", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "u-1", programId: "p1", dayId: "day-1",
      performedAt: 7,
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 95, reps: 5 }] }],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() => expect(cell("e1", 0)).toHaveValue("95x5"));

    await typeIntoCell(user, cell("e1", 1), "100x5");
    await drainSaves();

    const logs = await logRepo.list();
    expect(logs).toHaveLength(1);
    // An empty performedDate would stop `getForDay` ever matching this session
    // again, minting a duplicate log on the very next visit.
    expect(logs[0].performedDate).toBe("2026-06-10");
    // The value we could not read is still stored verbatim.
    expect(logs[0].performedAt).toBe(7);
  });

  it("names the session in the read-only banner even when its date is unreadable", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    await logRepo.save({
      id: "v-1", programId: "p1", dayId: "day-1",
      performedAt: 7,
      completedAt: "2026-06-09T23:00:00.000Z",
      entries: [{ exerciseId: "e1", exerciseName: "Bench Press", sets: [{ setNumber: 1, weight: 95, reps: 5 }] }],
    } as unknown as Parameters<typeof logRepo.save>[0]);

    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    // The banner is the only thing explaining a read-only grid, so it must say
    // something rather than not render at all.
    expect(await screen.findByText(/Viewing completed session from \S/)).toBeInTheDocument();
    expect(cell("e1", 0)).toHaveAttribute("readonly");
  });

  it("tells the user and refuses input when the day's sessions cannot be loaded at all", async () => {
    useFakeClock("2026-06-10T16:00:00.000Z");
    const listForDay = jest
      .spyOn(logRepo, "listForDay")
      .mockRejectedValue(new Error("IndexedDB unavailable"));
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    try {
      renderDay();
      await screen.findByRole("heading", { level: 1, name: "Push Day" });

      // The user is told, rather than shown a live-looking grid.
      await screen.findByRole("alert");
      expect(screen.getByRole("alert")).toHaveTextContent(/could not be loaded/i);
      // …and the grid does not accept input it would silently discard.
      await waitFor(() => expect(cell("e1", 0)).toHaveAttribute("readonly"));

      // A real user's keystrokes do not land on a read-only input…
      await user.type(cell("e1", 0), "225x5");
      await drainSaves();
      expect(cell("e1", 0)).toHaveValue("");
      // …so there is no work to be silently discarded.
      expect(await logRepo.list()).toHaveLength(0);
    } finally {
      listForDay.mockRestore();
    }
  });
});

/**
 * The invariant the whole normalization plan turns on.
 *
 * A correction changes how history is GROUPED and what the CURRENT badge says.
 * It never rewrites the label the user logged: `exerciseName` is what happened,
 * and the catalogue's opinion of it can change afterwards without editing the
 * past. These run through the rendered component against fake-indexeddb because
 * the failure is a wiring failure — a projection unit test cannot tell whether
 * the drawer recomputes when the identity context changes.
 */
describe("a correction regroups history without rewriting what was logged", () => {
  const misspelled = "Bench Pressss";

  async function seedTwoNamings() {
    await logRepo.save({
      id: "l-typo", programId: "p0", dayId: "old-day",
      performedAt: "2026-05-01T22:00:00.000Z",
      completedAt: "2026-05-01T23:00:00.000Z",
      entries: [{
        exerciseId: "old-slot",
        exerciseName: misspelled,
        sets: [{ setNumber: 1, weight: 135, reps: 5 }],
      }],
    });
    await logRepo.save({
      id: "l-named", programId: "p0", dayId: "old-day",
      performedAt: "2026-05-08T22:00:00.000Z",
      completedAt: "2026-05-08T23:00:00.000Z",
      entries: [{
        exerciseId: "old-slot",
        exerciseName: "Bench Press",
        sets: [{ setNumber: 1, weight: 145, reps: 5 }],
      }],
    });
  }

  async function openDrawer() {
    const user = userEvent.setup();
    renderDay();
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await user.click(screen.getByRole("button", { name: "History for Bench Press" }));
    return { user, drawer: await screen.findByRole("dialog", { name: "History for Bench Press" }) };
  }

  it("leaves an unrecognised name out of the family until it is corrected", async () => {
    await seedTwoNamings();
    const { drawer } = await openDrawer();

    await waitFor(() => expect(within(drawer).getByText("145x5")).toBeInTheDocument());
    // The misspelling resolves to nothing, so it is its own history, not this one.
    expect(within(drawer).queryByText("135x5")).not.toBeInTheDocument();
  });

  it("pulls the corrected name into the family and keeps its performed label", async () => {
    await seedTwoNamings();
    const { drawer } = await openDrawer();
    await waitFor(() => expect(within(drawer).getByText("145x5")).toBeInTheDocument());

    // The correction. `aliasRepo.save` publishes the identity-changed event, so
    // the provider reloads and the open drawer recomputes from the logs it
    // already holds — no second read of IndexedDB, no reopening.
    await act(async () => {
      await aliasRepo.save({
        alias: misspelled,
        // The catalogue version the slot itself resolves to, so the corrected
        // row joins the very family the drawer is showing.
        canonicalExerciseId: "bench-press",
        provenance: "remembered",
      });
    });

    await waitFor(() => expect(within(drawer).getByText("135x5")).toBeInTheDocument());
    // Still both workouts, and the misspelling is still exactly what it was.
    expect(within(drawer).getByText("145x5")).toBeInTheDocument();
    expect(within(drawer).getByText(misspelled)).toBeInTheDocument();
    // The stored log is untouched — a correction is not an edit of history.
    const stored = await logRepo.list();
    expect(stored.find((log) => log.id === "l-typo")?.entries[0].exerciseName).toBe(misspelled);
    // And the badge is where the current catalogue name shows up instead.
    const correctedRow = within(drawer).getByText(misspelled).closest("[data-testid='history-row']");
    expect(correctedRow).not.toBeNull();
    expect(within(correctedRow as HTMLElement).getByTestId("history-row-current-version"))
      .toHaveTextContent("Bench Press");
  });
});
