import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ProfileClient } from "./ProfileClient";
import type { ProfileDocument } from "@/lib/programs/types";

jest.mock("@/lib/storage/logRepo", () => ({
  logRepo: { list: jest.fn().mockResolvedValue([]) },
}));

const mockSaveProfile = jest.fn().mockResolvedValue(undefined);
let mockProfile: ProfileDocument | undefined;

jest.mock("@/components/app/LocalDataProvider", () => ({
  useLocalData: () => ({
    profile: mockProfile,
    loading: false,
    error: null,
    saveProfile: mockSaveProfile,
  }),
}));

beforeEach(() => {
  jest.clearAllMocks();
  mockProfile = undefined;
});

describe("ProfileClient — no profile", () => {
  it("renders a creation form, not the dead-end message", () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    expect(screen.queryByText(/import a program/i)).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText(/your name/i)).toBeInTheDocument();
  });

  it("saves when the Save profile button is clicked", async () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText(/your name/i), {
      target: { value: "Alex" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "Alex",
          id: "local-profile",
          defaultDaysPerWeek: 4,
        })
      );
    });
  });

  it("offers a focused next step in Prompt Studio after saving the new profile", async () => {
    mockSaveProfile.mockImplementationOnce(async (profile: ProfileDocument) => { mockProfile = profile; });
    render(<MemoryRouter basename="/trAIner" initialEntries={["/trAIner/profile"]}><ProfileClient /></MemoryRouter>);
    expect(screen.queryByRole("link", { name: /prompt studio/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Training days per week"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    const link = await screen.findByRole("link", { name: /prompt studio/i });
    expect(link).toHaveAttribute("href", "/trAIner/prompts");
    await waitFor(() => expect(link).toHaveFocus());
    expect(screen.getByRole("status")).toHaveTextContent(/profile saved/i);
    expect(mockProfile?.defaultDaysPerWeek).toBe(3);
  });

  it("keeps the draft on a failed save and offers a retry without leaving the form", async () => {
    mockSaveProfile.mockRejectedValueOnce(new Error("write failed"));
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Alex" } });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/try again/i);
    expect(screen.getByLabelText("Name")).toHaveValue("Alex");
    expect(screen.getByRole("button", { name: /save profile/i })).toBeEnabled();
    expect(screen.queryByRole("link", { name: /prompt studio/i })).not.toBeInTheDocument();
  });

  it("saves the selected primary training goal", async () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText(/your name/i), {
      target: { value: "Alex" },
    });
    fireEvent.change(screen.getByLabelText(/primary training goal/i), {
      target: { value: "strength" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ primaryGoal: "strength" })
      );
    });
  });

  it("keeps pending entries when saving the profile directly", async () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText(/add goal/i), { target: { value: "Stronger squats" } });
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "Bands" } });
    fireEvent.click(screen.getByRole("button", { name: "Add equipment" }));
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: " Dumbbells " } });
    fireEvent.change(screen.getByLabelText("Injury or limitation"), { target: { value: "Wrist" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    await waitFor(() => expect(mockSaveProfile).toHaveBeenCalledWith(expect.objectContaining({
      goals: ["Stronger squats"], equipment: ["Bands", "Dumbbells"], injuries: ["Wrist"],
    })));
  });

  it("adds liked exercises while creating a profile", async () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    const exerciseInput = screen.getByRole("textbox", { name: /liked exercise/i });
    fireEvent.change(exerciseInput, { target: { value: "Front squat" } });
    fireEvent.click(screen.getByRole("button", { name: /add liked exercise/i }));
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));

    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ preferences: ["Front squat"] })
      );
    });
  });
});

describe("ProfileClient — ranked goals (creation form)", () => {
  it("adds a goal via the ranked editor and saves it in array order", async () => {
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.change(screen.getByPlaceholderText(/your name/i), {
      target: { value: "Alex" },
    });
    fireEvent.change(screen.getByPlaceholderText(/add goal/i), {
      target: { value: "Fix shoulder pain" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText(/add goal/i), { key: "Enter" });
    fireEvent.change(screen.getByPlaceholderText(/add goal/i), {
      target: { value: "Compete again" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText(/add goal/i), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /save profile/i }));
    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ goals: ["Fix shoulder pain", "Compete again"] })
      );
    });
  });
});

function existingProfile(overrides: Partial<ProfileDocument> = {}): ProfileDocument {
  return {
    id: "local-profile",
    name: "Alex",
    goals: ["Fix shoulder pain", "Compete again"],
    equipment: [],
    constraints: [],
    injuries: [],
    preferences: [],
    trainingAge: "5 years",
    defaultDaysPerWeek: 4,
    updatedAt: "2026-01-01",
    ...overrides,
  };
}

describe("ProfileClient — ranked goals (existing profile)", () => {
  it("lets users see and remove legacy limitations that would otherwise reappear in prompts", async () => {
    mockProfile = existingProfile({ constraints: ["Legacy limitation"] });
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    expect(screen.getByText("Legacy limitation")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /edit injuries/i }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Legacy limitation" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockSaveProfile).toHaveBeenCalledWith(expect.objectContaining({
      injuries: [], constraints: [],
    })));
  });

  it("keeps typed entries when saving an individual section and never duplicates them", async () => {
    mockProfile = existingProfile({ equipment: ["Barbell"] });
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "Edit Equipment access" }));
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "Bench" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockSaveProfile).toHaveBeenCalledWith(expect.objectContaining({
      equipment: ["Barbell", "Bench"],
    })));
    fireEvent.click(screen.getByRole("button", { name: "Edit Equipment access" }));
    fireEvent.change(screen.getByLabelText("Equipment"), { target: { value: "Barbell" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(mockSaveProfile).toHaveBeenLastCalledWith(expect.objectContaining({
      equipment: ["Barbell"],
    })));
  });

  it("shows the studio shortcut only outside of edits, with a visible name edit action", () => {
    mockProfile = existingProfile();
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);
    expect(screen.getByRole("link", { name: /prompt studio/i })).toHaveAttribute("href", "/prompts");
    const edit = screen.getByRole("button", { name: "Edit name" });
    expect(edit).toHaveTextContent("Edit");
    fireEvent.click(edit);
    expect(screen.getByLabelText("Name")).toHaveValue("Alex");
    expect(screen.queryByRole("link", { name: /prompt studio/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("link", { name: /prompt studio/i })).toBeInTheDocument();
  });

  it("renders goals in stored rank order in the read-only view, with the primary goal badge above them", () => {
    mockProfile = existingProfile({ primaryGoal: "strength" });
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);

    const items = screen.getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("1");
    expect(items[0]).toHaveTextContent("Fix shoulder pain");
    expect(items[1]).toHaveTextContent("2");
    expect(items[1]).toHaveTextContent("Compete again");
    expect(screen.getByText(/Primary goal:.*strength/i)).toBeInTheDocument();
  });

  it("shows and edits liked exercises when the list is initially empty", async () => {
    mockProfile = existingProfile({ preferences: [] });
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);

    expect(screen.getByRole("button", { name: /edit exercises i like/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /edit exercises i like/i }));
    const exerciseInput = screen.getByRole("textbox", { name: /liked exercise/i });
    fireEvent.change(exerciseInput, { target: { value: "Romanian deadlift" } });
    fireEvent.click(screen.getByRole("button", { name: /add liked exercise/i }));
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ preferences: ["Romanian deadlift"] })
      );
    });
  });

  it("saves a reordered goals array (as produced by the ranked editor's onChange) in the new order", async () => {
    mockProfile = existingProfile();
    render(<MemoryRouter><ProfileClient /></MemoryRouter>);

    fireEvent.click(screen.getByRole("button", { name: /edit goals/i }));
    // Simulate the outcome of a completed drag: remove-and-append is the only
    // pointer-free interaction RankedGoalsEditor exposes, and it goes through
    // the exact same onChange(goals) contract handleDragEnd/resolveDragReorder
    // use (see RankedGoalsEditor.test.tsx for direct coverage of the drag math).
    fireEvent.click(screen.getByRole("button", { name: /remove fix shoulder pain/i }));
    fireEvent.change(screen.getByPlaceholderText(/add goal/i), {
      target: { value: "Fix shoulder pain" },
    });
    fireEvent.keyDown(screen.getByPlaceholderText(/add goal/i), { key: "Enter" });
    fireEvent.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() => {
      expect(mockSaveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ goals: ["Compete again", "Fix shoulder pain"] })
      );
    });
  });
});
