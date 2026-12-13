import { MemoryRouter, Route, Routes } from "react-router-dom";
import { act, render, screen, waitFor, within, type RenderResult } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { deleteDB } from "idb";
import { ExerciseNormalizationProvider, useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import { LocalDataProvider } from "@/components/app/LocalDataProvider";
import { LibraryClient } from "@/components/catalog/LibraryClient";
import { HistoryClient } from "@/components/workout/HistoryClient";
import { WorkoutDayClient } from "@/components/workout/WorkoutDayClient";
import { lookupCatalogExercise } from "@/lib/analysis/muscles";
import { exportBackup, restoreBackup } from "@/lib/backup/backup";
import { emptyTags, type ProgramDocument, type WorkoutLogDocument } from "@/lib/programs/types";
import { DB_NAME, resetDbConnection } from "@/lib/storage/appDb";
import { logRepo } from "@/lib/storage/logRepo";
import {
  normalizationOverrideKey,
  normalizationOverrideRepo,
  type NormalizationOverrideSaveInput,
} from "@/lib/storage/normalizationOverrideRepo";
import { programRepo } from "@/lib/storage/programRepo";

jest.mock("@/lib/analytics/analyticsSeam", () => ({
  trackWorkoutEvent: jest.fn().mockResolvedValue(undefined),
}));

const LEG_EXT_ID = "SKA1.EQMC";
const HIGH_BAR_ID = "SQA1.EQBB.RKHB";

const legExtJoinsSquat: NormalizationOverrideSaveInput = {
  targetKind: "exercise-id",
  targetValue: LEG_EXT_ID,
  movementId: "SQA1",
  movementModifierIds: ["EQMC"],
};

const program: ProgramDocument = {
  id: "p1",
  title: "Integration block",
  source: "manual",
  active: true,
  days: [
    {
      id: "day-1",
      dayNumber: 1,
      title: "Lower",
      sections: [
        {
          id: "s1",
          name: "Main",
          type: "strength",
          groups: [
            {
              id: "g1",
              type: "single",
              exercises: [
                { id: "e1", name: "Machine leg extension", sets: 3, reps: "5", canonicalExerciseId: LEG_EXT_ID, tags: emptyTags() },
              ],
            },
          ],
        },
      ],
    },
  ],
  overrides: [],
  createdAt: "2026-08-01T00:00:00.000Z",
  updatedAt: "2026-08-01T00:00:00.000Z",
};

const logs: WorkoutLogDocument[] = [
  {
    id: "log-leg-ext",
    programId: "p1",
    dayId: "day-1",
    performedAt: "2026-08-10T12:00:00.000Z",
    performedDate: "2026-08-10",
    entries: [
      {
        exerciseId: "e1",
        exerciseName: "Machine leg extension",
        canonicalExerciseId: LEG_EXT_ID,
        sets: [{ setNumber: 1, weight: 315, reps: 5 }],
      },
    ],
  } as WorkoutLogDocument,
  {
    id: "log-high-bar",
    programId: "p1",
    dayId: "day-1",
    performedAt: "2026-08-12T12:00:00.000Z",
    performedDate: "2026-08-12",
    entries: [
      {
        exerciseId: "e-other-slot",
        exerciseName: "Barbell high-bar back squat",
        canonicalExerciseId: HIGH_BAR_ID,
        sets: [{ setNumber: 1, weight: 225, reps: 3 }],
      },
    ],
  } as WorkoutLogDocument,
];

function AnalysisProbe() {
  const item = lookupCatalogExercise(program.days[0].sections[0].groups[0].exercises[0]);
  return <span data-testid="analysis-metadata">{item ? item.muscles.primary.join(",") : "none"}</span>;
}

function IdentityVersionProbe() {
  const { version, loaded } = useExerciseNormalization();
  return (
    <>
      <span data-testid="identity-version">{version}</span>
      <span data-testid="identity-loaded">{String(loaded)}</span>
    </>
  );
}

function renderIdentityHarness(): RenderResult {
  return render(
    <MemoryRouter initialEntries={["/programs/p1/days/day-1"]}>
      <ExerciseNormalizationProvider>
        <LocalDataProvider>
          <IdentityVersionProbe />
          <AnalysisProbe />
          <div data-testid="all-time-surface">
            <HistoryClient />
          </div>
          <div data-testid="library-surface">
            <LibraryClient />
          </div>
          <div data-testid="today-surface">
            <Routes>
              <Route path="/programs/:id/days/:dayId" element={<WorkoutDayClient />} />
            </Routes>
          </div>
        </LocalDataProvider>
      </ExerciseNormalizationProvider>
    </MemoryRouter>,
  );
}

/**
 * Task 14's live-invalidation evidence. Four consumers, one provider, one
 * committed correction, real `fake-indexeddb` underneath all of it.
 *
 * The three claims it exists to settle, and how each is made falsifiable:
 *
 * 1. **One correction reaches every surface.** Not "the provider republished" —
 *    the all-time index goes from two movements to one, the library shows a
 *    `Squat` family it did not have, and the Today drawer gains a set it was
 *    not showing. Three independently-computed observations of one write.
 * 2. **Exactly one refresh.** The provider's generation counter is read from
 *    the DOM before and after, and the number of stored reads is counted. One
 *    is 1→2 and two reads; three would be 1→4 and six. The assertion is on the
 *    exact numbers, so it cannot be satisfied by "something happened".
 * 3. **Logs do not reload.** `logRepo.list` is spied and its count frozen
 *    across the correction. The count is also asserted non-zero, because a
 *    frozen count of zero would mean the surfaces never read logs at all and
 *    the whole test would be measuring an empty page.
 */
describe("exercise identity — one correction across every consumer", () => {
  beforeEach(async () => {
    resetDbConnection();
    await deleteDB(DB_NAME);
    resetDbConnection();
    await programRepo.save(program);
    for (const log of logs) await logRepo.save(log);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    resetDbConnection();
  });

  async function waitForHarness() {
    renderIdentityHarness();
    await waitFor(() => expect(screen.getByTestId("identity-loaded")).toHaveTextContent("true"));
    await screen.findByText(/movements ·/);
    await screen.findByRole("heading", { level: 1, name: "Lower" });
  }

  function allTime() {
    return within(screen.getByTestId("all-time-surface"));
  }

  function library() {
    return within(screen.getByTestId("library-surface"));
  }

  it("regroups analysis, library, all-time history and the Today drawer without reloading logs", async () => {
    const listSpy = jest.spyOn(logRepo, "list");
    const overrideReads = jest.spyOn(normalizationOverrideRepo, "list");
    const user = userEvent.setup();

    await waitForHarness();

    // ── before ───────────────────────────────────────────────────────────────
    // Two movements: Machine leg extension belongs to Knee extension (`SKA1`),
    // and the high-bar log belongs to Squat (`SQA1`).
    expect(allTime().getByText(/^2 movements · 2 workouts$/)).toBeInTheDocument();

    // The library finds Machine Leg Extension under its own movement, and
    // there is no Squat family in the narrowed results. Muscle sections mount
    // collapsed, so the section is opened the way a user opens it; it keeps
    // that state across the correction below.
    await user.type(library().getByPlaceholderText(/search exercises/i), "machine leg extension");
    const catalogue = within(library().getByRole("region", { name: "Catalogue" }));
    await user.click(catalogue.getByRole("button", { name: /^quads/ }));
    expect(await catalogue.findByRole("button", { name: /Machine Leg Extension/ })).toBeInTheDocument();
    expect(catalogue.queryByRole("button", { name: /^Squat movement, \d+ versions?$/ })).toBeNull();

    // The Today drawer shows the slot's own history and nothing else.
    await user.click(screen.getByRole("button", { name: /history for machine leg extension/i }));
    const drawer = await screen.findByRole("dialog", { name: /history for machine leg extension/i });
    expect(drawer).toHaveTextContent("315x5");
    expect(drawer).not.toHaveTextContent("225x3");

    expect(screen.getByTestId("analysis-metadata")).toHaveTextContent("quads");

    const versionBefore = Number(screen.getByTestId("identity-version").textContent);
    const logReadsBefore = listSpy.mock.calls.length;
    const overrideReadsBefore = overrideReads.mock.calls.length;
    expect(logReadsBefore).toBeGreaterThan(0);

    // ── the one write ────────────────────────────────────────────────────────
    await act(async () => {
      await normalizationOverrideRepo.save(legExtJoinsSquat);
    });

    // ── after ────────────────────────────────────────────────────────────────
    // All-time collapses to one movement. This is the assertion that cannot be
    // passed by a re-render: the number is recomputed from the same logs.
    await waitFor(() =>
      expect(allTime().getByText(/^1 movement · 2 workouts$/)).toBeInTheDocument(),
    );

    // The library now nests Machine Leg Extension under the Squat family row it
    // did not have in the same open section.
    await waitFor(() =>
      expect(catalogue.getByRole("button", { name: /^Squat movement, \d+ versions?$/ })).toBeInTheDocument(),
    );

    // The drawer, still open, gains the high-bar session — same logs, new family.
    await waitFor(() => expect(drawer).toHaveTextContent("225x3"));
    expect(drawer).toHaveTextContent("315x5");

    // Analysis deliberately does NOT move: a correction changes grouping, never
    // what an exercise trains.
    expect(screen.getByTestId("analysis-metadata")).toHaveTextContent("quads");

    // ── exactly one refresh, and no log reload ───────────────────────────────
    expect(Number(screen.getByTestId("identity-version").textContent)).toBe(versionBefore + 1);
    expect(overrideReads.mock.calls.length).toBe(overrideReadsBefore + 1);
    expect(listSpy.mock.calls.length).toBe(logReadsBefore);
  }, 30_000);

  it("refreshes the identity context exactly once after a backup restore", async () => {
    // Export a workspace that already contains the correction, then take the
    // correction back out. The file is the only place it now exists, so any
    // regrouping after the restore can only have come from reading the
    // restored store — not from something left behind in memory.
    await normalizationOverrideRepo.save(legExtJoinsSquat, { dispatch: false });
    const file = await exportBackup();
    expect(file.normalizationOverrides).toHaveLength(1);
    await normalizationOverrideRepo.remove(
      normalizationOverrideKey("exercise-id", LEG_EXT_ID),
      { dispatch: false },
    );

    const listSpy = jest.spyOn(logRepo, "list");
    const overrideReads = jest.spyOn(normalizationOverrideRepo, "list");

    await waitForHarness();
    expect(allTime().getByText(/^2 movements · 2 workouts$/)).toBeInTheDocument();

    const versionBefore = Number(screen.getByTestId("identity-version").textContent);
    const logReadsBefore = listSpy.mock.calls.length;
    const overrideReadsBefore = overrideReads.mock.calls.length;
    expect(logReadsBefore).toBeGreaterThan(0);

    await act(async () => {
      await restoreBackup(file);
    });

    // The restored correction reaches the consumers…
    await waitFor(() =>
      expect(allTime().getByText(/^1 movement · 2 workouts$/)).toBeInTheDocument(),
    );
    // …through exactly one refresh. A restore that published per-store, or
    // published before the commit and again after, would land here as +2 or
    // more; a restore that published nothing would leave it at +0.
    expect(Number(screen.getByTestId("identity-version").textContent)).toBe(versionBefore + 1);
    expect(overrideReads.mock.calls.length).toBe(overrideReadsBefore + 1);
    expect(listSpy.mock.calls.length).toBe(logReadsBefore);
  }, 30_000);
});
