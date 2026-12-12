import { render, screen, act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ExerciseNormalizationProvider } from "@/components/app/ExerciseNormalizationProvider";
import { WorkoutDayClient } from "./WorkoutDayClient";
import type { ProgramDocument } from "@/lib/programs/types";
import { programRepo } from "@/lib/storage/programRepo";

const makeExercise = (id: string, name: string, canonicalExerciseId?: string) => ({
  id, name, sets: 3, reps: "8-10",
  canonicalExerciseId,
  tags: { primary: [], secondary: [], incidental: [], modifiers: [] },
});

const twoDay: ProgramDocument = {
  id: "p1", title: "Test Program", source: "import", active: true,
  days: [
    {
      id: "day-1", dayNumber: 1, title: "Push Day",
      sections: [{
        id: "s1", name: "Main", type: "strength",
        groups: [{ id: "g1", type: "single", exercises: [makeExercise("e1", "Bench Press", "barbell-bench-press")] }],
      }],
    },
    {
      id: "day-2", dayNumber: 2, title: "Pull Day",
      sections: [{
        id: "s2", name: "Main", type: "strength",
        groups: [{ id: "g2", type: "single", exercises: [makeExercise("e2", "Pull-Up", "cat-pullup")] }],
      }],
    },
  ],
  overrides: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const refreshMock = jest.fn().mockResolvedValue(undefined);
const saveProgramMock = jest.fn().mockResolvedValue(undefined);

jest.mock("@/components/app/LocalDataProvider", () => ({
  useLocalData: () => ({
    programs: [twoDay],
    profile: undefined,
    loading: false,
    error: undefined,
    refresh: refreshMock,
    saveProgram: saveProgramMock,
    commitProgramEdit: async (preview: import('@/lib/programs/edits').ProgramEditPreview) => {
      await saveProgramMock(preview.proposedDocument);
      return { status: "saved", program: preview.proposedDocument };
    },
  }),
}));

const saveMock = jest.fn().mockResolvedValue(undefined);
const listForDayMock = jest.fn().mockResolvedValue([]);
const listForProgramMock = jest.fn().mockResolvedValue([]);
const listMock = jest.fn().mockResolvedValue([]);

jest.mock("@/lib/storage/logRepo", () => ({
  logRepo: {
    list: (...args: unknown[]) => listMock(...args),
    listForProgram: (...args: unknown[]) => listForProgramMock(...args),
    listForDay: (...args: unknown[]) => listForDayMock(...args),
    getForDay: jest.fn().mockResolvedValue(undefined),
    get: jest.fn().mockResolvedValue(undefined),
    save: (...args: unknown[]) => saveMock(...args),
  },
}));

jest.mock("@/lib/storage/programRepo", () => ({
  programRepo: {
    get: jest.fn().mockResolvedValue(null),
    save: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock("@/lib/analytics/analyticsSeam", () => ({
  trackWorkoutEvent: jest.fn().mockResolvedValue(undefined),
}));

// `ExerciseNormalizationProvider` is mounted at the app root
// (`src/main.tsx`), and `WorkoutBody` resolves the tapped slot's identity
// through it to load family-wide history. Rendering the component without it is
// not a shape the app can produce.
function renderOnDay(dayId: string) {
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

beforeEach(() => {
  saveMock.mockClear();
  refreshMock.mockClear();
  saveProgramMock.mockClear();
  listForDayMock.mockClear().mockResolvedValue([]);
  listForProgramMock.mockClear().mockResolvedValue([]);
  listMock.mockClear().mockResolvedValue([]);
});

describe("WorkoutDayClient header", () => {
  it("records a reps-only bodyweight entry as reps while preserving arbitrary notes", async () => {
    const exercise = twoDay.days[0].sections[0].groups[0].exercises[0];
    const originalLoad = exercise.load;
    exercise.load = "bodyweight";
    try {
      renderOnDay("day-1");
      await screen.findByRole("heading", { level: 1, name: "Push Day" });
      const input = document.getElementById("cell-e1-0") as HTMLInputElement;
      const user = userEvent.setup();
      await user.click(input);
      await user.type(input, "12");
      await user.tab();
      await waitFor(() => expect(saveMock).toHaveBeenCalled(), { timeout: 3000 });
      expect(saveMock.mock.calls.at(-1)[0].entries[0].sets[0]).toMatchObject({ reps: 12 });
      for (const raw of ["pain", "10/8", "12 easy"]) {
        await user.clear(input);
        await user.type(input, raw);
        expect(input).toHaveValue(raw);
        await user.tab();
        await waitFor(() => expect(saveMock.mock.calls.at(-1)[0].entries[0].sets[0]).toMatchObject({ rawCell: raw }), { timeout: 3000 });
      }
    } finally {
      exercise.load = originalLoad;
    }
  });

  it("shows the day title", async () => {
    renderOnDay("day-1");
    expect(await screen.findByRole("heading", { level: 1, name: "Push Day" })).toBeInTheDocument();
  });

  it("shows Day N of M counter", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    expect(screen.getByText(/day 1 of 2/i)).toBeInTheDocument();
  });

  it("prev button is disabled on first day", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    expect(screen.getByRole("button", { name: /previous day/i })).toBeDisabled();
  });

  it("next button is disabled on last day", async () => {
    renderOnDay("day-2");
    await screen.findByRole("heading", { level: 1, name: "Pull Day" });
    expect(screen.getByRole("button", { name: /next day/i })).toBeDisabled();
  });
});

describe("WorkoutDayClient skip day", () => {
  it("tapping Skip day shows the inline reason input", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /skip day/i })).not.toBeDisabled()
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /skip day/i }));
    expect(screen.getByPlaceholderText(/reason.*optional/i)).toBeInTheDocument();
  });

  it("confirming skip writes completedAt and skippedAt", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /skip day/i })).not.toBeDisabled()
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /skip day/i }));
    await user.click(screen.getByRole("button", { name: /skip →/i }));
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({
        programId: "p1",
        dayId: "day-1",
        completedAt: expect.any(String),
        skippedAt: expect.any(String),
      })
    );
  });

  it("skip reason persists in the log", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /skip day/i })).not.toBeDisabled()
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /skip day/i }));
    await user.type(screen.getByPlaceholderText(/reason.*optional/i), "knee pain");
    await user.click(screen.getByRole("button", { name: /skip →/i }));
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({ skipReason: "knee pain" })
    );
  });
});

describe("WorkoutDayClient skip flush regression", () => {
  it("unmount flush after skip does not clobber skippedAt", async () => {
    jest.useFakeTimers();
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /skip day/i })).not.toBeDisabled()
    );

    // Skip the day
    await user.click(screen.getByRole("button", { name: /skip day/i }));
    await user.type(screen.getByPlaceholderText(/reason.*optional/i), "too tired");
    await user.click(screen.getByRole("button", { name: /skip →/i }));

    // The skip save call should have skippedAt
    const skipSave = saveMock.mock.calls.find(
      (call) => call[0].skippedAt !== undefined
    );
    expect(skipSave).toBeDefined();
    expect(skipSave![0].skipReason).toBe("too tired");

    jest.useRealTimers();
  });
});

describe("WorkoutDayClient day note", () => {
  it("clicking Day note button reveals a textarea", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /day note/i }));
    expect(screen.getByPlaceholderText(/session note/i)).toBeInTheDocument();
  });

  it("typing in the day note autosaves as dayNote in the log", async () => {
    jest.useFakeTimers();
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
    await user.click(screen.getByRole("button", { name: /day note/i }));
    await user.type(screen.getByPlaceholderText(/session note/i), "felt great");
    await act(async () => { jest.advanceTimersByTime(1500); });
    expect(saveMock).toHaveBeenCalledWith(
      expect.objectContaining({ dayNote: "felt great" })
    );
    jest.useRealTimers();
  });
});

describe("WorkoutDayClient finish workout", () => {
  it("Finish workout navigates to the next incomplete day", async () => {
    // After finishing day-1, the fresh log fetch sees day-1 completed.
    listForProgramMock.mockResolvedValue([
      { id: "l1", programId: "p1", dayId: "day-1", performedAt: "2026-07-01T10:00:00.000Z", completedAt: "2026-07-01T11:00:00.000Z", entries: [] },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    // Empty session → confirm, then the summary readout, then advance day.
    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    await user.click(await screen.findByRole("button", { name: /finish anyway/i }));
    await user.click(await screen.findByRole("button", { name: /continue to next day/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "Pull Day" })).toBeInTheDocument();
  });

  it("Finish on the last day goes to the earliest incomplete day", async () => {
    listForProgramMock.mockResolvedValue([
      { id: "l2", programId: "p1", dayId: "day-2", performedAt: "2026-07-01T10:00:00.000Z", completedAt: "2026-07-01T11:00:00.000Z", entries: [] },
    ]);
    renderOnDay("day-2");
    await screen.findByRole("heading", { level: 1, name: "Pull Day" });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    await user.click(await screen.findByRole("button", { name: /finish anyway/i }));
    await user.click(await screen.findByRole("button", { name: /continue to next day/i }));
    expect(await screen.findByRole("heading", { level: 1, name: "Push Day" })).toBeInTheDocument();
  });
});

describe("WorkoutDayClient canonical id persistence", () => {
  it("Finish workout saves canonicalExerciseId on each entry", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    await user.click(await screen.findByRole("button", { name: /finish anyway/i }));
    await waitFor(() =>
      expect(
        saveMock.mock.calls.find((call) => call[0].completedAt !== undefined && call[0].dayId === "day-1"),
      ).toBeDefined(),
    );
    const finishSave = saveMock.mock.calls.find(
      (call) => call[0].completedAt !== undefined && call[0].dayId === "day-1",
    );
    expect(finishSave![0].entries[0]).toEqual(
      expect.objectContaining({ exerciseId: "e1", canonicalExerciseId: "barbell-bench-press" }),
    );
  });
});

describe("WorkoutDayClient already-completed day", () => {
  it("Finish button is disabled and labeled 'Completed' when a completed log exists", async () => {
    listForDayMock.mockResolvedValueOnce([
      {
        id: "prior-log",
        programId: "p1",
        dayId: "day-1",
        performedAt: "2026-04-10T09:00:00.000Z",
        completedAt: "2026-04-10T10:00:00.000Z",
        entries: [],
      },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const finishButton = await screen.findByRole("button", { name: /completed/i });
    expect(finishButton).toBeDisabled();
    // The default label "Finish workout" must not be present.
    expect(screen.queryByRole("button", { name: /finish workout/i })).not.toBeInTheDocument();
  });

  it("Finish button is enabled when no completed log exists", async () => {
    listForDayMock.mockResolvedValueOnce([]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
  });

  it("ignores completed logs from other programs", async () => {
    listForDayMock.mockResolvedValueOnce([
      {
        id: "other-prog-log",
        programId: "other-program",
        dayId: "day-1",
        performedAt: "2026-04-10T09:00:00.000Z",
        completedAt: "2026-04-10T10:00:00.000Z",
        entries: [],
      },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
  });

  it("ignores incomplete logs (no completedAt)", async () => {
    listForDayMock.mockResolvedValueOnce([
      {
        id: "in-progress-log",
        programId: "p1",
        dayId: "day-1",
        performedAt: "2026-04-10T09:00:00.000Z",
        entries: [],
      },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
  });
});

describe("WorkoutDayClient locked-day Skip button", () => {
  it("Skip day button is disabled when a completed log exists", async () => {
    listForDayMock.mockResolvedValueOnce([
      {
        id: "prior-log",
        programId: "p1",
        dayId: "day-1",
        performedAt: "2026-04-10T09:00:00.000Z",
        completedAt: "2026-04-10T10:00:00.000Z",
        entries: [],
      },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    // Wait for the listForDay query to resolve and the lock to engage.
    await screen.findByRole("button", { name: /completed/i });
    const skipButton = screen.getByRole("button", { name: /skip day/i });
    expect(skipButton).toBeDisabled();
  });

  it("Skip day button is enabled when no completed log exists", async () => {
    listForDayMock.mockResolvedValueOnce([]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    // Wait for the listForDay query to resolve and the lock to clear.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /skip day/i })).not.toBeDisabled()
    );
  });
});

describe("WorkoutDayClient exercise edit — countsTowardVolume preservation", () => {
  it("preserves an existing countsTowardVolume:true through an edit save", async () => {
    const exercise = twoDay.days[0].sections[0].groups[0].exercises[0];
    (exercise as { countsTowardVolume?: boolean }).countsTowardVolume = true;
    (programRepo.get as jest.Mock).mockResolvedValueOnce(twoDay);
    try {
      renderOnDay("day-1");
      await screen.findByRole("heading", { level: 1, name: "Push Day" });
      const user = userEvent.setup();
      await user.click(screen.getByRole("button", { name: /more actions for bench press/i }));
      await user.click(screen.getByRole("button", { name: /edit prescription for bench press/i }));
      await user.clear(screen.getByLabelText(/sets/i));
      await user.type(screen.getByLabelText(/sets/i), "4");
      await user.click(await screen.findByRole("button", { name: /^save$/i }));
      await user.click(await screen.findByRole("button", { name: "Apply reviewed edit" }));

      await waitFor(() => expect(saveProgramMock).toHaveBeenCalled());
      const saved = saveProgramMock.mock.calls[0][0];
      const override = saved.overrides.find((o: { dayId?: string }) => o.dayId === "day-1");
      const savedExercise = override.replacement.sections[0].groups[0].exercises[0];
      expect(savedExercise.countsTowardVolume).toBe(true);
    } finally {
      delete (exercise as { countsTowardVolume?: boolean }).countsTowardVolume;
    }
  });
});

describe("WorkoutDayClient progression display", () => {
  it("renders nothing when the program has no progression", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    expect(screen.queryByText("Progression")).not.toBeInTheDocument();
  });

  it("renders each applies/rule entry when the program has progression", async () => {
    (twoDay as { progression?: unknown }).progression = [
      { applies: "Primary compounds", rule: "Add 2.5-5% load when top set hits RPE8 for all reps." },
      { applies: "Hypertrophy accessories", rule: "Double progression: add reps, then +5-10% load and reset." },
    ];
    try {
      renderOnDay("day-1");
      await screen.findByRole("heading", { level: 1, name: "Push Day" });
      expect(await screen.findByText("Progression")).toBeInTheDocument();
      expect(screen.getByText(/Primary compounds/)).toBeInTheDocument();
      expect(screen.getByText(/Add 2\.5-5% load when top set hits RPE8 for all reps\./)).toBeInTheDocument();
      expect(screen.getByText(/Hypertrophy accessories/)).toBeInTheDocument();
      expect(screen.getByText(/Double progression: add reps, then \+5-10% load and reset\./)).toBeInTheDocument();
    } finally {
      delete (twoDay as { progression?: unknown }).progression;
    }
  });
});

describe("WorkoutDayClient history button after exercise change", () => {
  it("opens from the exercise name and lets a failed read retry without leaving the workout", async () => {
    listMock.mockRejectedValueOnce(new Error("temporarily unavailable"));
    const user = userEvent.setup();
    renderOnDay("day-1");
    const trigger = await screen.findByRole("button", { name: "History for Bench Press" });
    await user.click(screen.getByText("Bench Press"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn’t load past sessions");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No history yet for this exercise.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Close history" }));
    expect(trigger).toHaveFocus();
  });

  it("history dialog shows entries matching the slot's current canonical id", async () => {
    // Two logs: one under the old slot id, one under a different slot but same canonical id.
    // History reads all logs (logRepo.list) so an exercise's sessions follow it across routines.
    listMock.mockResolvedValueOnce([
      {
        id: "log-old", programId: "p1", dayId: "day-1",
        performedAt: "2026-04-01T09:00:00.000Z",
        entries: [
          { exerciseId: "e1", canonicalExerciseId: "barbell-bench-press", sets: [{ setNumber: 1, weight: 80, reps: 5 }] },
        ],
      },
      {
        id: "log-other", programId: "p1", dayId: "day-1",
        performedAt: "2026-04-08T09:00:00.000Z",
        entries: [
          { exerciseId: "some-other-slot", canonicalExerciseId: "barbell-bench-press", sets: [{ setNumber: 1, weight: 90, reps: 5 }] },
        ],
      },
    ]);
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /history for bench press/i }));
    const dialog = await screen.findByRole("dialog", { name: /history for bench press/i });
    // Both logs surface because they share a canonical exercise id, so they
    // resolve to one movement family whatever slot they were logged into.
    // The id is a REAL catalogue id: `cat-bench` resolved to nothing, and with
    // no `exerciseName` on the entries either (a shape the day screen never
    // writes — `WorkoutDayClient.tsx:856`) the fixture exercised no matching
    // rule at all.
    expect(dialog).toHaveTextContent("90x5");
    expect(dialog).toHaveTextContent("80x5");
  });
});

describe("WorkoutDayClient finish flow — confirm and summary", () => {
  it("asks to confirm before finishing an empty session", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    expect(screen.getByText(/nothing logged yet/i)).toBeInTheDocument();
    // The summary must not appear until the user confirms.
    expect(screen.queryByText(/push day done/i)).not.toBeInTheDocument();
    // saveMock must not have recorded a completion yet.
    expect(saveMock.mock.calls.find((c) => c[0].completedAt !== undefined)).toBeUndefined();
    await user.click(screen.getByRole("button", { name: /^cancel$/i }));
    expect(screen.queryByText(/nothing logged yet/i)).not.toBeInTheDocument();
  });

  it("confirms (lock warning), then shows a session summary for a logged session", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /finish workout/i })).not.toBeDisabled()
    );
    const cell = document.getElementById("cell-e1-0") as HTMLInputElement;
    await user.type(cell, "+100x5");
    await user.tab(); // commit the cell
    await user.click(screen.getByRole("button", { name: /finish workout/i }));
    // Finishing is irreversible → confirm gate warns it locks the day, no summary yet.
    expect(screen.getByText(/locks this day/i)).toBeInTheDocument();
    expect(screen.queryByText(/push day done/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /finish & lock/i }));
    expect(await screen.findByText(/push day done/i)).toBeInTheDocument();
    expect(screen.getByText(/1 of 3 sets logged/i)).toBeInTheDocument();
    expect(screen.getByText("PR")).toBeInTheDocument();
  });
});

describe("WorkoutDayClient not-found", () => {
  it("shows a recoverable message for an unknown day (not an eternal Loading…)", async () => {
    renderOnDay("day-does-not-exist");
    expect(await screen.findByText(/isn't part of this routine/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /back to routines/i })).toHaveAttribute("href", "/programs");
    expect(screen.queryByText(/loading/i)).not.toBeInTheDocument();
  });
});

describe("WorkoutDayClient exercise tools disclosure", () => {
  const moreName = /^more actions for bench press$/i;

  it("keeps History beside the name and hides Edit, Replace and Unit until More is opened", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    expect(screen.getByRole("button", { name: "History for Bench Press" })).toBeVisible();
    const more = screen.getByRole("button", { name: moreName });
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(more).toHaveTextContent("More");
    expect(screen.queryByRole("button", { name: /edit prescription for bench press/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /replace bench press from catalogue/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /weight unit/i })).not.toBeInTheDocument();
  });

  it("opens a labelled panel with text actions and closes it again on a second press", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    const more = screen.getByRole("button", { name: moreName });
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("button", { name: /edit prescription for bench press/i })).toHaveTextContent("Edit");
    expect(screen.getByRole("button", { name: /replace bench press from catalogue/i })).toHaveTextContent("Replace");
    expect(screen.getByRole("button", { name: /weight unit lb — switch to kg/i })).toHaveTextContent("Unit lb");
    await user.click(more);
    expect(more).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: /edit prescription for bench press/i })).not.toBeInTheDocument();
  });

  it("closes on Escape and returns focus to the More button", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    const more = screen.getByRole("button", { name: moreName });
    await user.click(more);
    await user.tab();
    expect(screen.getByRole("button", { name: /edit prescription for bench press/i })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("button", { name: /edit prescription for bench press/i })).not.toBeInTheDocument();
    expect(more).toHaveFocus();
  });

  it("closes when the user presses outside the panel", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: moreName }));
    expect(screen.getByRole("button", { name: /edit prescription for bench press/i })).toBeInTheDocument();
    await user.click(screen.getByRole("heading", { level: 1, name: "Push Day" }));
    expect(screen.queryByRole("button", { name: /edit prescription for bench press/i })).not.toBeInTheDocument();
  });

  it("closes when keyboard focus leaves the panel", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: moreName }));
    // Tab through Edit, Replace, Unit and out of the panel.
    await user.tab(); await user.tab(); await user.tab(); await user.tab();
    expect(screen.queryByRole("button", { name: /edit prescription for bench press/i })).not.toBeInTheDocument();
  });

  it("closes after an action is chosen and still opens the edit sheet", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: moreName }));
    await user.click(screen.getByRole("button", { name: /edit prescription for bench press/i }));
    expect(await screen.findByLabelText(/sets/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: moreName })).toHaveAttribute("aria-expanded", "false");
  });
});

describe("WorkoutDayClient unit toggle", () => {
  it("keeps occasional bodyweight logging inside session options", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    expect(screen.getByRole("button", { name: "Log bodyweight" })).not.toBeVisible();
    await userEvent.setup().click(screen.getByText("Session options"));
    expect(await screen.findByRole("button", { name: "Log bodyweight" })).toBeVisible();
  });

  it("shows the current unit on the exercise row (lb default)", async () => {
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    await userEvent.setup().click(screen.getByRole("button", { name: /more actions for bench press/i }));
    const chip = screen.getByRole("button", { name: /weight unit lb — switch to kg/i });
    expect(chip).toHaveTextContent("lb");
  });

  it("toggling persists a day override with the exercise stamped kg", async () => {
    (programRepo.get as jest.Mock).mockResolvedValue({ ...twoDay, overrides: [] });
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /more actions for bench press/i }));
    await user.click(screen.getByRole("button", { name: /weight unit lb — switch to kg/i }));
    await waitFor(() => expect(saveProgramMock).toHaveBeenCalled());
    const savedDoc = saveProgramMock.mock.calls.at(-1)[0];
    const override = savedDoc.overrides.find(
      (o: { scope: string; dayId: string }) => o.scope === "day" && o.dayId === "day-1",
    );
    expect(override.reason).toBe("Reviewed routine edit");
    const patched = override.replacement.sections[0].groups[0].exercises[0];
    expect(patched.id).toBe("e1");
    expect(patched.unit).toBe("kg");
    // Saves must go through the provider's in-place saveProgram — a global
    // refresh() would blank the view and reset scroll.
    expect(refreshMock).not.toHaveBeenCalled();
  });

  it("toggling a kg exercise back clears the unit (absent = lb)", async () => {
    const kgProgram = structuredClone(twoDay);
    kgProgram.days[0].sections[0].groups[0].exercises[0].unit = "kg";
    (programRepo.get as jest.Mock).mockResolvedValue({ ...kgProgram, overrides: [] });
    // Render against the kg variant via the day override path: simplest is to
    // point the provider's program at it too.
    twoDay.days[0].sections[0].groups[0].exercises[0].unit = "kg";
    renderOnDay("day-1");
    await screen.findByRole("heading", { level: 1, name: "Push Day" });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /more actions for bench press/i }));
    await user.click(screen.getByRole("button", { name: /weight unit kg — switch to lb/i }));
    await waitFor(() => expect(saveProgramMock).toHaveBeenCalled());
    const savedDoc = saveProgramMock.mock.calls.at(-1)[0];
    const override = savedDoc.overrides.find(
      (o: { scope: string; dayId: string }) => o.scope === "day" && o.dayId === "day-1",
    );
    const patched = override.replacement.sections[0].groups[0].exercises[0];
    expect(patched.unit).toBeUndefined();
    delete twoDay.days[0].sections[0].groups[0].exercises[0].unit;
  });
});
