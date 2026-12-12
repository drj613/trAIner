import { render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { TodayClient } from "./TodayClient";
import type { ProfileDocument } from "@/lib/programs/types";

const makeExercise = (id: string, name: string) => ({
  id, name, sets: 3, reps: "8-10",
  tags: { primary: [], secondary: [], incidental: [], modifiers: [] },
});

const program = {
  id: "p1", title: "Test", source: "import" as const, active: true,
  days: [{
    id: "day-1", dayNumber: 1, title: "Push",
    sections: [{
      id: "s1", name: "Main", type: "strength" as const,
      groups: [{ id: "g1", type: "single" as const, exercises: [makeExercise("e1", "Bench Press")] }]
    }]
  }],
  overrides: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

let mockProfile: ProfileDocument | undefined = undefined;
let mockPrograms: ProfileDocument[] = [];

jest.mock("@/components/app/LocalDataProvider", () => ({
  useLocalData: () => ({
    programs: mockPrograms,
    profile: mockProfile,
    loading: false,
    error: undefined,
    refresh: jest.fn().mockResolvedValue(undefined),
  }),
}));

jest.mock("@/lib/storage/logRepo", () => ({
  logRepo: {
    listForProgram: jest.fn().mockResolvedValue([]),
  },
}));

beforeEach(() => {
  mockProfile = undefined;
  mockPrograms = [];
  localStorage.clear();
});

describe("TodayClient", () => {
  it("offers profile setup when no profile exists", () => {
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    expect(screen.getByText(/set up your Profile/i)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /go to profile/i })).toHaveAttribute("href", "/profile");
  });

  it("shows saved details when a profile exists", () => {
    mockProfile = {
      id: "local-profile", name: "Alex", goals: [], equipment: [], constraints: [],
      trainingAge: "2 years", defaultDaysPerWeek: 4, updatedAt: "2026-01-01T00:00:00.000Z",
    };
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    expect(screen.getByText(/your training details are saved/i)).toBeInTheDocument();
  });

  it("shows 3-step onboarding when no program exists", () => {
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    expect(screen.getByText(/Set up your profile/i)).toBeInTheDocument();
    expect(screen.getByText(/Choose a coach in Prompt Studio/i)).toBeInTheDocument();
    expect(screen.getByText(/Import your routine/i)).toBeInTheDocument();
  });

  it("marks step 1 done when profile exists", () => {
    mockProfile = {
      id: "local-profile", name: "Alex", goals: [], equipment: [], constraints: [],
      trainingAge: "2 years", defaultDaysPerWeek: 4, updatedAt: "2026-01-01T00:00:00.000Z",
    };
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    const step1Link = screen.getByRole("link", { name: /Set up your profile/i });
    expect(step1Link.textContent).toMatch(/Done/);
  });

  it("marks step 2 done once a prompt has been copied", () => {
    localStorage.setItem("trainer-prompt-copied", "1");
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    const step2Link = screen.getByRole("link", { name: /Choose a coach in Prompt Studio/i });
    expect(step2Link.textContent).toMatch(/Done/);
    expect(screen.getByRole("link", { name: /Import your routine/i })).toHaveAttribute("aria-current", "step");
    localStorage.removeItem("trainer-prompt-copied");
  });

  it("leaves step 2 unchecked when no prompt has been copied", () => {
    render(<MemoryRouter><TodayClient /></MemoryRouter>);
    const step2Link = screen.getByRole("link", { name: /Choose a coach in Prompt Studio/i });
    expect(step2Link.textContent).not.toMatch(/Done/);
  });
});

describe("TodayClient redirector", () => {
  it("renders the day-route component when program exists", async () => {
    mockPrograms = [program as unknown as typeof mockPrograms[0]];
    render(
      <MemoryRouter initialEntries={["/today"]}>
        <Routes>
          <Route path="/today" element={<TodayClient />} />
          <Route path="/programs/:id/days/:dayId" element={<div data-testid="day-route" />} />
        </Routes>
      </MemoryRouter>
    );
    expect(await screen.findByTestId("day-route")).toBeInTheDocument();
  });
});

test("offers manual routine creation alongside the AI onboarding path", () => {
  render(<MemoryRouter><TodayClient /></MemoryRouter>);
  expect(screen.getByRole("link", { name: /build a routine manually/i })).toHaveAttribute("href", "/programs/new");
});
