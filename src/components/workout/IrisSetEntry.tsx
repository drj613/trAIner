import { useId, useLayoutEffect, useRef, useState } from "react";
import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import type { ProgramExercise, WeightUnit } from "@/lib/programs/types";
import { parseCellToSet } from "@/lib/workout/sessionState";
import "./iris-set-entry.css";

type Props = {
  exercise: Pick<ProgramExercise, "id" | "name" | "load" | "unit" | "reps">;
  cells: string[];
  onCellChange: (index: number, value: string) => void;
};

type Draft = { unit: WeightUnit | "BW"; weight: string; reps: string };

function validNumber(value: string, reps: boolean): boolean {
  if (reps) return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0;
  return /^\d+(?:\.\d+)?$/.test(value) && Number(value) <= Number.MAX_SAFE_INTEGER;
}

function suggestedSet(exercise: Props["exercise"], previous: string): Draft | null {
  const load = exercise.load?.trim() ?? "";
  const reps = exercise.reps?.trim() ?? "";
  const bw = /^(bodyweight|bw)$/i.test(load);
  const last = parseCellToSet(previous, 1, exercise.unit);
  if (last.reps && last.weight === undefined && (bw || !load)) {
    return { unit: "BW", weight: "", reps: String(last.reps) };
  }
  if (!bw && last.weight !== undefined && last.reps) {
    const unit = last.unit ?? "lb";
    if (!exercise.unit || exercise.unit === unit) {
      return { unit, weight: String(last.weight), reps: String(last.reps) };
    }
  }

  // Leave timed work and complex prescriptions to the original free-text grid.
  const exact = /^\d+$/.test(reps);
  if (!exact && !/^\d+\s*[-–]\s*\d+$/.test(reps)) return null;
  if (bw) return { unit: "BW", weight: "", reps: exact ? reps : "" };
  const prescribed = /^(\d+(?:\.\d+)?)\s*(kg|lbs?)?$/i.exec(load);
  const suffix = prescribed?.[2]?.toLowerCase();
  const loadUnit = suffix ? (suffix === "kg" ? "kg" : "lb") : exercise.unit;
  const unit = exercise.unit ?? loadUnit ?? "lb";
  return {
    unit,
    weight: loadUnit && loadUnit !== unit ? "" : prescribed?.[1] ?? "",
    reps: exact ? reps : "",
  };
}

export function IrisSetEntry({ exercise, cells, onCellChange }: Props) {
  const index = cells.indexOf("");
  if (index < 0) return null;
  const initial = suggestedSet(exercise, cells[index - 1] ?? "");
  if (!initial) return null;

  // If another edit fills this cell, discard the draft instead of retargeting it.
  return (
    <SetEditor
      key={`${exercise.id}:${index}:${initial.unit}`}
      initial={initial}
      label={`Log set ${index + 1}`}
      name={exercise.name}
      onLog={(value) => onCellChange(index, value)}
    />
  );
}

function SetEditor({ initial, label, name, onLog }: {
  initial: Draft;
  label: string;
  name: string;
  onLog: (value: string) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const editor = useRef<HTMLDivElement>(null);
  const open = draft !== null;
  useLayoutEffect(() => {
    if (open) editor.current?.scrollIntoView?.({ block: "nearest" });
  }, [open]);

  if (!draft) {
    return (
      <button type="button" className="btn iris-log-trigger" aria-label={`${label} for ${name}`} onClick={() => setDraft(initial)}>
        {label} <ChevronDown size={16} aria-hidden />
      </button>
    );
  }

  const bw = draft.unit === "BW";
  const weight = draft.weight.replace(",", ".");
  const canLog = validNumber(draft.reps, true) && (bw || validNumber(weight, false));
  const load = bw ? "BW" : weight + (draft.unit === "kg" ? "kg" : "");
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
        <button type="button" className="btn primary" disabled={!canLog}
          onClick={() => { onLog(`${load}x${draft.reps}`); setDraft(null); }}>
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
  const normalized = value.replace(",", ".");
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
