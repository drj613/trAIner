import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { IrisSetEntry } from "./IrisSetEntry";
import { MobileWorkout } from "./MobileWorkout";

const squat = { id: "sq", unit: "lb" as const };
type Controls = NonNullable<ComponentProps<typeof MobileWorkout.Provider>["value"]>;

function renderWithMobile(cells: string[], exercise: { id: string; unit?: "kg" | "lb" } = squat, repeatSet = jest.fn()) {
  const controls = { repeatSet } as unknown as Controls;
  return {
    repeatSet,
    ...render(
      <MobileWorkout.Provider value={controls}>
        <IrisSetEntry exercise={exercise} cells={cells} />
      </MobileWorkout.Provider>,
    ),
  };
}

describe("IrisSetEntry", () => {
  it("does not render a Log set button when the first cell is empty", () => {
    renderWithMobile(["", ""]);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("renders a Repeat pill for the first empty cell after a logged weight×reps set", async () => {
    const user = userEvent.setup();
    const { repeatSet } = renderWithMobile(["145x6", "", "skip"]);
    const button = screen.getByRole("button", { name: "Repeat 145 lb × 6" });
    await user.click(button);
    expect(repeatSet).toHaveBeenCalledTimes(1);
    expect(repeatSet).toHaveBeenCalledWith("sq", 1, { setNumber: 1, weight: 145, reps: 6 });
  });

  it("supports bodyweight and kg sets", async () => {
    const user = userEvent.setup();
    const { repeatSet, rerender } = renderWithMobile(["BWx8", ""]);
    await user.click(screen.getByRole("button", { name: "Repeat BW × 8" }));
    expect(repeatSet).toHaveBeenCalledWith("sq", 1, { setNumber: 1, weight: undefined, reps: 8 });

    rerender(
      <MobileWorkout.Provider value={{ repeatSet } as unknown as Controls}>
        <IrisSetEntry exercise={{ id: "sq", unit: "kg" }} cells={["65x6", ""]} />
      </MobileWorkout.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Repeat 65 kg × 6" }));
    expect(repeatSet).toHaveBeenCalledWith("sq", 1, { setNumber: 1, weight: 65, unit: "kg", reps: 6 });
  });

  it("omits Repeat for non-repeatable cells, full grids, or without mobile controls", () => {
    const { rerender } = renderWithMobile(["freeform note", ""]);
    expect(screen.queryByRole("button")).toBeNull();

    rerender(
      <MobileWorkout.Provider value={{ repeatSet: jest.fn() } as unknown as Controls}>
        <IrisSetEntry exercise={squat} cells={["145x6", "145x6"]} />
      </MobileWorkout.Provider>,
    );
    expect(screen.queryByRole("button")).toBeNull();

    rerender(<IrisSetEntry exercise={squat} cells={["145x6", ""]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
