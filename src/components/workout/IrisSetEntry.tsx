import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import type { ProgramExercise } from "@/lib/programs/types";
import { cellForDraft, repeatableSet, suggestedSet, validNumber, type SetDraft } from "@/lib/workout/mobileSets";
import { previousSetLabel } from "@/lib/workout/historyProjection";
import { MobileWorkout } from "./MobileWorkout";
import "./iris-set-entry.css";

type Props = {
  exercise: Pick<ProgramExercise, "id" | "name" | "load" | "unit" | "reps">;
  cells: string[];
  onCellChange: (index: number, value: string) => void;
};

export function IrisSetEntry({ exercise, cells, onCellChange }: Props) {
  const controls = useContext(MobileWorkout);
  const index = cells.indexOf("");
  if (index < 0) return null;
  const previous = cells[index - 1] ?? "";
  const draft = controls?.draftFor(exercise.id);
  const initial = draft ?? suggestedSet(exercise, previous);
  const repeat = controls && !draft && repeatableSet(previous, exercise.unit);

  return (
    <>
      {initial && <SetEditor
        key={`${exercise.id}:${index}:${initial.unit}`}
        initial={initial}
        label={`Log set ${index + 1}`}
        exercise={exercise}
        onLog={(value) => onCellChange(index, value)}
      />}
      {controls && repeat && <button type="button" className="btn iris-log-trigger"
        onClick={() => controls.repeatSet(exercise.id, index, repeat)}>
        Repeat {previousSetLabel(repeat)}
      </button>}
    </>
  );
}

function SetEditor({ initial, label, exercise, onLog }: {
  initial: SetDraft;
  label: string;
  exercise: Props["exercise"];
  onLog: (value: string) => void;
}) {
  const controls = useContext(MobileWorkout);
  const [localDraft, setLocalDraft] = useState<SetDraft | null>(null);
  const draft = controls ? controls.draftFor(exercise.id) : localDraft;
  function setDraft(value: SetDraft | null) {
    if (controls) controls.edit(exercise.id, value);
    else setLocalDraft(value);
  }
  const name = exercise.name;
  const editor = useRef<HTMLDivElement>(null);
  const open = !!draft;
  useLayoutEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => editor.current?.scrollIntoView?.({ block: "center" }));
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!draft) {
    return (
      <button type="button" className="btn iris-log-trigger" aria-label={`${label} for ${name}`} onClick={() => setDraft(initial)}>
        {label} <ChevronDown size={16} aria-hidden />
      </button>
    );
  }

  const bw = draft.unit === "BW";
  const cell = cellForDraft(draft, exercise.unit);
  return (
    <div className="iris-set-editor" role="group" aria-label={`${label} for ${name}`} ref={editor}>
      {!bw && (
        <Stepper label={`Weight (${draft.unit})`} step={draft.unit === "kg" ? 2.5 : 5}
          value={draft.weight} onChange={(value) => setDraft({ ...draft, weight: value })} />
      )}
      <Stepper label={bw ? "Bodyweight reps" : "Reps"} step={1}
        value={draft.reps} onChange={(value) => setDraft({ ...draft, reps: value })} />
      <div className="iris-set-actions">
        <button type="button" className="btn ghost" onClick={() => setDraft(null)}>Cancel</button>
        <button type="button" className="btn primary" disabled={!cell}
          onClick={() => { if (cell) { onLog(cell); setDraft(null); } }}>
          <Check size={17} aria-hidden /> {label}
        </button>
      </div>
    </div>
  );
}

function Stepper({ label, step, value, onChange }: {
  label: string;
  step: number;
  value: string;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const normalized = value.trim().replace(",", ".");
  const number = Number(normalized);
  const reps = step === 1;
  const invalid = value !== "" && !validNumber(normalized, reps);
  const change = (delta: number) => onChange(String(Number((number + delta).toFixed(3))));
  return (
    <div className="iris-step">
      <label htmlFor={id}>{label}</label>
      <button type="button" className="btn" aria-label={`Decrease ${label} by ${step}`}
        disabled={invalid || number - step < (reps ? 1 : 0)} onClick={() => change(-step)}>
        <Minus size={20} aria-hidden />
      </button>
      <input id={id} value={value} inputMode={reps ? "numeric" : "decimal"} aria-invalid={invalid}
        autoComplete="off" onFocus={(event) => event.target.select()} onChange={(event) => onChange(event.target.value)} />
      <button type="button" className="btn" aria-label={`Increase ${label} by ${step}`}
        disabled={invalid || number + step > Number.MAX_SAFE_INTEGER} onClick={() => change(step)}>
        <Plus size={20} aria-hidden />
      </button>
    </div>
  );
}
