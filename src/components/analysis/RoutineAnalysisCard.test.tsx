import { render, screen, fireEvent, within } from "@testing-library/react";
import { RoutineAnalysisCard } from "./RoutineAnalysisCard";
import { analyzeProgram } from "@/lib/analysis/analyze";
import { toDisplayAnalysis } from "@/lib/analysis/toDisplayAnalysis";
import { balancedProgram, startingStrengthProgram } from "@/lib/analysis/fixtures";

const mockAnalysis = {
  durationMs: 184,
  overall: { score: 82, grade: "B" },
  goalScope: {
    goal: "general" as const,
    partial: false,
    gradedDimensions: ["volume", "session", "balance", "periodization"] as ("volume" | "session" | "balance" | "periodization")[],
  },
  fingerprint: { primary: "Hypertrophy", secondary: "Strength", label: "Hypertrophy-focused upper/lower split" },
  dimensions: [
    { id: "volume", label: "Volume", score: 91, grade: "A" as const, status: "good" as const, note: "8/10 in MAV", graded: true },
    { id: "balance", label: "Balance", score: 78, grade: "B" as const, status: "warn" as const, note: "Push-dominant", graded: true },
    { id: "structure", label: "Structure", score: 88, grade: "A" as const, status: "good" as const, note: "38-62 min", graded: true },
    { id: "periodization", label: "Periodization", score: 65, grade: "C" as const, status: "warn" as const, note: "No deload", graded: true },
  ],
  muscles: [
    { muscle: "chest" as const, group: "Chest", sets: 6.5, mev: 6, mavLo: 6, mavHi: 16, mrv: 24, status: "green" as const },
    { muscle: "rear_delts" as const, group: "Rear delts", sets: 3, mev: 4, mavLo: 4, mavHi: 12, mrv: 20, status: "yellow" as const, flag: "below_mev" },
  ],
  ratios: [
    { id: "push_pull", label: "Push : Pull", value: "1.18 : 1", verdict: "warn" as const, target: "0.67–1.0" },
  ],
  patterns: { covered: ["horizontal_push", "squat"], missing: ["hip_hinge"] },
  sessions: [
    { dayId: "d1", weekNumber: 1, unmappedExercises: [], directSets: [], day: "Mon · Upper A", exercises: 7, sets: 22, workingSets: 18, durationMin: 56, status: "good" as const },
  ],
  warnings: [
    { severity: "warn" as const, area: "Volume", msg: "Rear delts below MEV" },
  ],
  strengths: ["Excellent compound ordering"],
};

describe("RoutineAnalysisCard", () => {
  it("shows score badge with grade", () => {
    render(<RoutineAnalysisCard analysis={mockAnalysis} goal="general" onGoalChange={() => {}} onOpenPrompt={jest.fn()} />);
    expect(screen.getByText("B")).toBeInTheDocument();
    expect(screen.getByText("82/100")).toBeInTheDocument();
  });

  it("leads with the top two muscle totals and keeps details collapsed", () => {
    render(<RoutineAnalysisCard analysis={mockAnalysis} goal="general" onGoalChange={() => {}} onOpenPrompt={jest.fn()} />);
    const header = screen.getByRole("button", { name: "View analysis" });
    expect(header).toHaveTextContent("Chest 6.5");
    expect(header).toHaveTextContent("Rear delts 3");
    expect(screen.queryByText("Muscle volume")).not.toBeInTheDocument();
    fireEvent.click(header);
    expect(screen.getByRole("button", { name: /Muscle volume.*91/i })).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/Median weighted/)).not.toBeInTheDocument();
  });

  it("keeps per-week workouts separate from the weekly totals and opens the chosen workout", () => {
    const onViewWorkout = jest.fn();
    const analysis = { ...mockAnalysis, sessions: [
      ...mockAnalysis.sessions,
      { ...mockAnalysis.sessions[0], weekNumber: 3, dayId: "d3", day: "Upper B", workingSets: 31, sets: 35 },
    ] };
    render(<RoutineAnalysisCard analysis={analysis} goal="general" currentWeek={3} onViewWorkout={onViewWorkout} onGoalChange={jest.fn()} onOpenPrompt={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "View analysis" }));
    expect(screen.getByText(/1 of 2 workouts over 25/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /Week 3 · Upper B/ }));
    expect(onViewWorkout).toHaveBeenCalledWith("d3");
    fireEvent.click(screen.getByText("Workouts"));
    expect(screen.getByText("31 working sets")).toBeVisible();
    fireEvent.change(screen.getByLabelText("Workout week"), { target: { value: "1" } });
    expect(screen.getByText("18 working sets")).toBeVisible();
    expect(screen.queryByText("31 working sets")).not.toBeInTheDocument();
    fireEvent.click(screen.getByText("Week by week"));
    expect(screen.getByText("Planned working sets")).toBeVisible();
    expect(screen.queryByLabelText("Workout week")).not.toBeInTheDocument();
    expect(screen.queryByText(/below MEV/)).not.toBeInTheDocument();
  });

  it("switches to balance tab", () => {
    render(<RoutineAnalysisCard analysis={mockAnalysis} goal="general" onGoalChange={() => {}} onOpenPrompt={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /view analysis/i }));
    fireEvent.click(screen.getByText("Balance"));
    expect(screen.getByText("Push : Pull")).toBeInTheDocument();
  });

  it("calls onOpenPrompt when AI prompt button clicked", () => {
    const onOpenPrompt = jest.fn();
    render(<RoutineAnalysisCard analysis={mockAnalysis} goal="general" onGoalChange={() => {}} onOpenPrompt={onOpenPrompt} />);
    fireEvent.click(screen.getByRole("button", { name: "View analysis" }));
    fireEvent.click(screen.getByRole("button", { name: /AI prompt/ }));
    expect(onOpenPrompt).toHaveBeenCalled();
  });

  it("states the grade is calibrated for general/hypertrophy training", () => {
    const analysis = toDisplayAnalysis(analyzeProgram(balancedProgram), 0);
    render(<RoutineAnalysisCard analysis={analysis} goal="general" onGoalChange={() => {}} onOpenPrompt={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /view analysis/i }));
    expect(
      screen.getByText(/calibrated for general .* hypertrophy training/i),
    ).toBeInTheDocument();
  });

  it.each([undefined, 999])("shows contributions from an available week when the requested week is %s", currentWeek => {
    const analysis = toDisplayAnalysis(analyzeProgram(balancedProgram), 0);
    render(<RoutineAnalysisCard analysis={analysis} days={balancedProgram.days} currentWeek={currentWeek} goal="general" onGoalChange={jest.fn()} onOpenPrompt={jest.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "View analysis" }));
    fireEvent.click(screen.getByText("Muscle volume"));
    expect(screen.getByText(/warmups and practice/i)).toBeVisible();
    const muscle = screen.getAllByText("Chest").find(el => el.closest("summary"))!;
    fireEvent.click(muscle);
    const chest = within(muscle.closest("details")!);
    expect(chest.getByLabelText("Counted exercises")).toBeVisible();
    expect(chest.getByText("Week 1 total")).toBeVisible();
    expect(chest.getByText("Bench Press")).toBeVisible();
  });
});

const strengthAnalysis = () =>
  toDisplayAnalysis(analyzeProgram({ ...startingStrengthProgram, goal: "strength" as const }), 0);

const generalAnalysis = () =>
  toDisplayAnalysis(analyzeProgram(startingStrengthProgram), 0);

describe("RoutineAnalysisCard goal gate", () => {
  it("shows a partial tag when dimensions are gated out", () => {
    render(<RoutineAnalysisCard analysis={strengthAnalysis()} goal="strength" onGoalChange={() => {}} onOpenPrompt={() => {}} />);
    expect(screen.getByText(/partial/i)).toBeTruthy();
  });

  it("no partial tag for full-scope goals", () => {
    render(<RoutineAnalysisCard analysis={generalAnalysis()} goal="general" onGoalChange={() => {}} onOpenPrompt={() => {}} />);
    expect(screen.queryByText(/·\s*partial/i)).toBeNull();
  });

  it("goal select fires onGoalChange", () => {
    const onGoalChange = jest.fn();
    render(<RoutineAnalysisCard analysis={generalAnalysis()} goal="general" onGoalChange={onGoalChange} onOpenPrompt={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /view analysis/i }));
    fireEvent.change(screen.getByLabelText(/routine goal/i), { target: { value: "strength" } });
    expect(onGoalChange).toHaveBeenCalledWith("strength");
  });

  it("goal-scoped footnote names what was graded", () => {
    render(<RoutineAnalysisCard analysis={strengthAnalysis()} goal="strength" onGoalChange={() => {}} onOpenPrompt={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /view analysis/i }));
    expect(screen.getByText(/graded on/i).textContent).toMatch(/Workouts/);
  });
});

it("keeps analysis controls behind a named disclosure", () => {
  render(<RoutineAnalysisCard analysis={mockAnalysis} goal="general" onGoalChange={() => {}} onOpenPrompt={() => {}} />);
  const toggle = screen.getByRole("button", { name: /view analysis/i });
  expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(screen.queryByLabelText("Routine goal")).not.toBeInTheDocument();
  expect(screen.queryByText(/184ms|offline/i)).not.toBeInTheDocument();
  fireEvent.click(toggle);
  expect(screen.getByLabelText("Routine goal")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /hide analysis/i }));
  expect(screen.queryByLabelText("Routine goal")).not.toBeInTheDocument();
});
