import { useContext } from "react";
import type { ProgramExercise } from "@/lib/programs/types";
import { repeatableSet } from "@/lib/workout/mobileSets";
import { previousSetLabel } from "@/lib/workout/historyProjection";
import { MobileWorkout } from "./MobileWorkout";
import "./iris-set-entry.css";

type Props = {
  exercise: Pick<ProgramExercise, "id" | "unit">;
  cells: string[];
};

export function IrisSetEntry({ exercise, cells }: Props) {
  const controls = useContext(MobileWorkout);
  if (!controls) return null;
  const index = cells.indexOf("");
  if (index < 0) return null;
  const previous = cells[index - 1] ?? "";
  const repeat = repeatableSet(previous, exercise.unit);
  if (!repeat) return null;

  return (
    <button
      type="button"
      className="btn iris-log-trigger"
      onClick={() => controls.repeatSet(exercise.id, index, repeat)}
    >
      Repeat {previousSetLabel(repeat)}
    </button>
  );
}
