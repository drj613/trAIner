import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ExerciseNormalizationProvider } from "@/components/app/ExerciseNormalizationProvider";
import { logRepo } from "@/lib/storage/logRepo";
import { makeHistoryProjectionFixture } from "@/lib/workout/historyProjection.testFixtures";
import { SessionSummary, computeSessionSummary } from "./SessionSummary";

describe("computeSessionSummary", () => {
  it("counts done/total, exercises with work, PRs and misses", () => {
    const stats = computeSessionSummary({
      e1: ["70x8", "+80x5", ""],
      e2: ["skip", "60x10!"],
      e3: ["", ""],
    });
    expect(stats).toEqual({
      exercises: 2, // e1 and e2 have logged work; e3 is empty
      setsDone: 4, // 70x8, +80x5, skip, 60x10!
      setsTotal: 7,
      prs: 1, // +80x5
      misses: 1, // 60x10!
    });
  });

  it("returns zeroes for an all-empty session", () => {
    expect(computeSessionSummary({ e1: ["", ""] })).toEqual({
      exercises: 0,
      setsDone: 0,
      setsTotal: 2,
      prs: 0,
      misses: 0,
    });
  });
});

describe("SessionSummary", () => {
  const stats = { exercises: 2, setsDone: 4, setsTotal: 5, prs: 1, misses: 1 };

  it("shows the day title, counts, PRs and misses", () => {
    render(<SessionSummary dayTitle="Push Day" stats={stats} onNext={jest.fn()} onReview={jest.fn()} />);
    expect(screen.getByText(/push day done/i)).toBeInTheDocument();
    expect(screen.getByText(/4 of 5 sets logged/i)).toBeInTheDocument();
    expect(screen.getByText("PR")).toBeInTheDocument();
    expect(screen.getByText("Miss")).toBeInTheDocument();
  });

  it("hides PR/Miss tiles when there are none", () => {
    render(
      <SessionSummary
        dayTitle="Push Day"
        stats={{ exercises: 1, setsDone: 3, setsTotal: 3, prs: 0, misses: 0 }}
        onNext={jest.fn()}
        onReview={jest.fn()}
      />,
    );
    expect(screen.queryByText(/^PRs?$/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Miss(es)?$/)).not.toBeInTheDocument();
  });

  it("keeps keyboard focus in the finish sheet and returns to review on Escape", async () => {
    const onReview = jest.fn();
    const user = userEvent.setup();
    render(<SessionSummary dayTitle="Push Day" stats={stats} onNext={jest.fn()} onReview={onReview} />);
    expect(screen.getByRole("button", { name: /continue to next day/i })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: /review session/i })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it("fires onNext and onReview", async () => {
    const onNext = jest.fn();
    const onReview = jest.fn();
    const user = userEvent.setup();
    render(<SessionSummary dayTitle="Push Day" stats={stats} onNext={onNext} onReview={onReview} />);
    await user.click(screen.getByRole("button", { name: /continue to next day/i }));
    await user.click(screen.getByRole("button", { name: /review session/i }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(onReview).toHaveBeenCalledTimes(1);
  });
});

it("explains a change from the last comparable workout in the finish sheet", async () => {
  const { logWithHighAndLowBar: current } = makeHistoryProjectionFixture();
  const prior = {
    ...current, id: "prior", performedAt: "2026-04-28T13:00:00Z", performedDate: "2026-04-28",
    completedAt: "2026-04-28T14:00:00Z",
    entries: [{ ...current.entries[0], sets: [{ setNumber: 1, weight: 215, reps: 5 }] }],
  };
  const list = jest.spyOn(logRepo, "list").mockResolvedValue([current, prior]);
  try {
    render(
      <ExerciseNormalizationProvider>
        <SessionSummary logId={current.id} dayTitle="Lower A"
          stats={{ exercises: 2, setsDone: 2, setsTotal: 2, prs: 0, misses: 0 }}
          onNext={jest.fn()} onReview={jest.fn()} />
      </ExerciseNormalizationProvider>,
    );
    const comparison = await screen.findByText("+10 lb at 5 reps");
    await userEvent.click(comparison);
    expect(screen.getByText("Apr 28, 2026")).toBeVisible();
    expect(screen.getByText("215 lb × 5")).toBeVisible();
    expect(screen.getByText("225 lb × 5")).toBeVisible();
    expect(screen.queryByText(/Low Bar Back Squat/)).not.toBeInTheDocument();
  } finally {
    list.mockRestore();
  }
});
