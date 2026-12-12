import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronRight, History, X } from "lucide-react";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import { useLocalData } from "@/components/app/LocalDataProvider";
import type { WorkoutLogDocument } from "@/lib/programs/types";
import { buildTrainingRecap, recentTraining, type TrainingRecap } from "@/lib/prompts/trainingRecap";
import { logRepo } from "@/lib/storage/logRepo";
import { historyRoutineOptions } from "@/lib/workout/historyExport";
import { usePromptDraft } from "./PromptDraft";

export function TrainingRecapPicker() {
  const { draft } = usePromptDraft();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="recap-trigger" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <History size={18} aria-hidden />
        <span>
          <strong>Plan my next block</strong>
          <span className="studio-caption">{draft.recap ? "Recap included · Edit or remove" : "Use recent workouts in this prompt"}</span>
        </span>
        <ChevronRight size={18} aria-hidden />
      </button>
      {open && <RecapDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function RecapDialog({ onClose }: { onClose: () => void }) {
  const { draft, update } = usePromptDraft();
  const dialog = useRef<HTMLDialogElement>(null);
  const [recap, setRecap] = useState(draft.recap);
  const [choosing, setChoosing] = useState(!draft.recap);
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);

  function apply(value?: TrainingRecap) {
    update({ recap: value });
    dialog.current?.close();
  }

  return (
    <dialog ref={dialog} className="recap-dialog" aria-labelledby="recap-title" onClose={onClose}>
      <header className="studio-heading">
        <h2 id="recap-title"><History />Plan my next block</h2>
        <button type="button" className="btn ghost" aria-label="Close training recap" onClick={() => dialog.current?.close()}>
          <X size={18} aria-hidden />
        </button>
      </header>
      {choosing || !recap ? (
        <RecapSelection
          initial={recap}
          onBack={() => setChoosing(false)}
          onReview={next => { setRecap(next); setChoosing(false); }}
        />
      ) : (
        <>
          <div className="recap-body">
            <label htmlFor="recap-editor">Edit training recap</label>
            <textarea id="recap-editor" className="input" rows={9} value={recap.text}
              onChange={event => setRecap({ ...recap, text: event.target.value })} />
            <p className="studio-caption">This text goes into the copied prompt. Your profile and injury settings apply separately.</p>
            <button type="button" className="button secondary" onClick={() => setChoosing(true)}>Change selection</button>
          </div>
          <footer>
            {draft.recap && <button type="button" className="btn ghost" onClick={() => apply()}>Remove recap</button>}
            <button type="button" className="button" disabled={!recap.text.trim()} onClick={() => apply({ ...recap, text: recap.text.trim() })}>
              {draft.recap ? "Save changes" : "Add to prompt"}
            </button>
          </footer>
        </>
      )}
    </dialog>
  );
}

function RecapSelection({ initial, onBack, onReview }: {
  initial?: TrainingRecap;
  onBack: () => void;
  onReview: (value: TrainingRecap) => void;
}) {
  const { programs } = useLocalData();
  const { context, loaded } = useExerciseNormalization();
  const [logs, setLogs] = useState<WorkoutLogDocument[] | "error">();
  const [weeks, setWeeks] = useState<2 | 4>(initial?.weeks ?? 2);
  const [programId, setProgramId] = useState(initial?.programId ?? programs.find(p => p.active)?.id ?? "");
  const [liftKeys, setLiftKeys] = useState<string[] | null>(initial?.liftKeys ?? null);

  useEffect(() => {
    let cancelled = false;
    logRepo.list().then(result => {
      if (!cancelled) setLogs(result);
    }).catch(() => {
      if (!cancelled) setLogs("error");
    });
    return () => { cancelled = true; };
  }, []);
  const training = useMemo(() => recentTraining(Array.isArray(logs) ? logs : [], context, weeks, programId, new Date(), programs),
    [logs, context, weeks, programId, programs]);
  const selected = new Set(liftKeys ?? training.lifts.keys());
  const { text, workoutCount } = buildTrainingRecap(training, selected);
  const options = historyRoutineOptions(Array.isArray(logs) ? logs : [], programs);

  return (
    <>
      <div className="recap-body">
        <p className="studio-caption">Choose completed sets to share. The recap leaves out workout notes and free text.</p>
        <div className="recap-weeks" role="group" aria-label="Training period">
          {([2, 4] as const).map(n => (
            <button key={n} type="button" aria-pressed={weeks === n} onClick={() => setWeeks(n)}>Last {n} weeks</button>
          ))}
        </div>
        <label htmlFor="recap-routine">Routine</label>
        <select className="input" id="recap-routine" value={programId} onChange={event => {
          setProgramId(event.target.value);
          setLiftKeys(null);
        }}>
          <option value="">All routines</option>
          {options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        {logs === "error" ? (
          <p role="alert">Couldn’t read your history. Reopen this sheet to try again.</p>
        ) : !logs || !loaded ? (
          <p role="status">Loading workouts…</p>
        ) : !training.lifts.size ? (
          <p className="studio-note">No completed workouts with recorded reps in this period. Try another routine or a longer period.</p>
        ) : (
          <>
            <div className="studio-heading">
              <strong>{workoutCount} workout{workoutCount === 1 ? "" : "s"} selected</strong>
              <button type="button" className="btn ghost" onClick={() => setLiftKeys(workoutCount ? [] : null)}>
                {workoutCount ? "Clear lifts" : "Select all lifts"}
              </button>
            </div>
            <div role="group" aria-label="Lifts to include">
              {[...training.lifts].map(([key, label]) => (
                <label key={key} className="studio-toggle">
                  <input type="checkbox" checked={selected.has(key)} onChange={event => {
                    if (event.target.checked) selected.add(key);
                    else selected.delete(key);
                    setLiftKeys([...selected]);
                  }} />
                  {label}
                </label>
              ))}
            </div>
          </>
        )}
        {initial && <p className="studio-caption">Rebuilding replaces your edits to the recap.</p>}
      </div>
      <footer>
        {initial && <button type="button" className="btn ghost" onClick={onBack}>Back</button>}
        <button type="button" className="button" disabled={!loaded || !text}
          onClick={() => onReview({ weeks, programId, liftKeys: [...selected], text })}>
          {initial ? "Rebuild recap" : "Review recap"}
        </button>
      </footer>
    </>
  );
}
