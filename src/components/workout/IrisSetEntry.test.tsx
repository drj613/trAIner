import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IrisSetEntry } from "./IrisSetEntry";
import { parseCellToSet } from "@/lib/workout/sessionState";

const squat = { id: "sq", name: "Squat", reps: "8", load: "135 lb" };

describe("IrisSetEntry", () => {
  it("uses the previous set and only logs to the first empty cell after confirmation", async () => {
    const user = userEvent.setup();
    const change = jest.fn();
    render(<IrisSetEntry exercise={squat} cells={["145x6", "", "skip"]} onCellChange={change} />);
    await user.click(screen.getByRole("button", { name: "Log set 2 for Squat" }));
    await user.click(screen.getByLabelText("Increase Weight (lb) by 5"));
    await user.click(screen.getByLabelText("Decrease Reps by 1"));
    expect(change).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Log set 2" }));
    expect(change).toHaveBeenCalledTimes(1);
    expect(change).toHaveBeenCalledWith(1, "150x5");
  });

  it("starts with an empty weight instead of prefilling prescribed weights and accepts a decimal comma on phone keyboards", async () => {
    const user = userEvent.setup();
    const change = jest.fn();
    render(<IrisSetEntry exercise={{ ...squat, unit: "kg", load: "60 kg" }} cells={[""]} onCellChange={change} />);
    await user.click(screen.getByRole("button", { name: "Log set 1 for Squat" }));
    const weight = screen.getByLabelText("Weight (kg)");
    expect(weight).toHaveValue("");
    await user.click(screen.getByLabelText("Increase Weight (kg) by 2.5"));
    expect(weight).toHaveValue("2.5");
    await user.clear(weight);
    await user.type(weight, "61,5");
    await user.click(screen.getByRole("button", { name: "Log set 1" }));
    expect(parseCellToSet(change.mock.calls[0][1], 1)).toEqual({ setNumber: 1, unit: "kg", weight: 61.5, reps: 8 });
  });

  it("does not reinterpret mismatched units or pick a value from a rep range", async () => {
    const user = userEvent.setup();
    const change = jest.fn();
    render(<IrisSetEntry exercise={{ ...squat, unit: "kg", reps: "6–8" }} cells={["100lbx8", ""]} onCellChange={change} />);
    await user.click(screen.getByRole("button", { name: "Log set 2 for Squat" }));
    expect(screen.getByLabelText("Weight (kg)")).toHaveValue("");
    expect(screen.getByLabelText("Reps")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Log set 2" })).toBeDisabled();
    await user.click(screen.getByText("Cancel"));
    expect(change).not.toHaveBeenCalled();
  });

  it("logs bodyweight reps without a weight and rejects partial reps", async () => {
    const user = userEvent.setup();
    const change = jest.fn();
    render(<IrisSetEntry exercise={{ ...squat, load: "Bodyweight" }} cells={[""]} onCellChange={change} />);
    await user.click(screen.getByRole("button", { name: "Log set 1 for Squat" }));
    expect(screen.queryByLabelText(/^Weight/)).toBeNull();
    const reps = screen.getByLabelText("Bodyweight reps");
    await user.clear(reps);
    await user.type(reps, "7.5");
    const save = screen.getByRole("button", { name: "Log set 1" });
    expect(save).toBeDisabled();
    await user.clear(reps);
    await user.type(reps, "7");
    await user.click(save);
    expect(change).toHaveBeenCalledWith(0, "BWx7");
  });

  it("does not overwrite a manual edit, retarget a stale draft, or offer a filled set", async () => {
    const user = userEvent.setup();
    const change = jest.fn();
    const entry = (cells: string[]) => <IrisSetEntry exercise={squat} cells={cells} onCellChange={change} />;
    const { rerender } = render(entry(["", ""]));
    await user.click(screen.getByRole("button", { name: "Log set 1 for Squat" }));
    await user.click(screen.getByLabelText("Increase Weight (lb) by 5"));
    rerender(entry(["freeform note", ""]));
    expect(screen.queryByRole("group")).toBeNull();
    expect(screen.getByRole("button", { name: "Log set 2 for Squat" })).toBeVisible();
    rerender(entry(["freeform note", "pain"]));
    expect(screen.queryByRole("button")).toBeNull();
    expect(change).not.toHaveBeenCalled();
  });

  it("leaves timed work to the existing set cells", () => {
    render(<IrisSetEntry exercise={{ ...squat, reps: "30 sec" }} cells={[""]} onCellChange={jest.fn()} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
