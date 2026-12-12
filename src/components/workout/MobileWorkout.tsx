import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Clock3, Ellipsis, Pause, Play, Undo2, X } from "lucide-react";
import type { ProgramDay, ProgramExercise, WorkoutSetLog } from "@/lib/programs/types";
import type { CellMap } from "@/lib/workout/cellMap";
import {
  afterSet, cellForDraft, completedRound, draftForSet, groupFor, nextExercise,
  repeatableSet, restSeconds, suggestedSet, type SetDraft,
} from "@/lib/workout/mobileSets";
import { useIsPhone } from "@/components/app/ThemeProvider";
import { fmt, notifyRestDone, requestNotificationPermission } from "./RestTimer";
import "./mobile-workout.css";

const AUTO_REST = "trainer-auto-rest";
type Draft = { index: number; value: SetDraft };
type Rest = { end: number } | { paused: number };
type Repeat = { id: string; index: number; value: string; before: Rest | null; started: Rest | null };
type Change = (id: string, index: number, value: string) => void;

export function useMobileLogging(day: ProgramDay, cells: CellMap, editable: boolean, change: Change) {
  const phone = useIsPhone();
  const [focused, focus] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [auto, setAuto] = useState(() => localStorage.getItem(AUTO_REST) === "on");
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [rest, setRest] = useState<Rest | null>(null);
  const lastRepeat = useRef(-Infinity);

  useEffect(() => {
    if (!repeat) return;
    const timeout = setTimeout(() => setRepeat(null), 8000);
    return () => clearTimeout(timeout);
  }, [repeat]);

  if (!phone || !editable) return null;

  function draftFor(id: string) {
    const draft = drafts[id];
    return draft?.index === cells[id]?.indexOf("") ? draft?.value : undefined;
  }

  function edit(id: string, value: SetDraft | null) {
    const index = cells[id]?.indexOf("");
    if (index == null || index < 0) return;
    if (value) focus(id);
    setDrafts(previous => {
      const updated = { ...previous };
      if (value) updated[id] = { index, value };
      else delete updated[id];
      return updated;
    });
  }

  function start(seconds: number) {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return null;
    const running = { end: Date.now() + seconds * 1000 };
    setRest(running);
    return running;
  }

  function log(id: string, index: number, value: string, repeating = false) {
    const previous = cells[id]?.[index];
    if (previous === undefined || previous === value || (repeating && previous !== "")) return;
    const group = groupFor(day, id);
    const exercise = group?.exercises.find(ex => ex.id === id);
    if (!group || !exercise) return;
    change(id, index, value);
    if (drafts[id] && index <= drafts[id].index) edit(id, null);
    setRepeat(null);
    if (previous || !repeatableSet(value, exercise.unit)) return;
    focus(afterSet(group, cells, id, index));
    let started = null;
    if (auto && completedRound(group, cells, id, index)) {
      // Some programs put the interval only on the last member of a superset.
      const owner = group.type === "single" ? exercise : group.exercises.at(-1) ?? exercise;
      started = start(durations[owner.id] ?? restSeconds(owner) ?? durations[id] ?? restSeconds(exercise) ?? 90);
    }
    if (repeating) setRepeat({ id, index, value, before: rest, started });
  }

  function repeatSet(id: string, index: number, set: WorkoutSetLog) {
    if (draftFor(id) || performance.now() - lastRepeat.current < 650) return;
    const exercise = groupFor(day, id)?.exercises.find(ex => ex.id === id);
    const cell = cellForDraft(draftForSet(set), exercise?.unit);
    if (!cell) return;
    lastRepeat.current = performance.now();
    log(id, index, cell, true);
  }

  function undo() {
    if (!repeat || cells[repeat.id]?.[repeat.index] !== repeat.value) return;
    change(repeat.id, repeat.index, "");
    lastRepeat.current = -Infinity;
    edit(repeat.id, null);
    focus(repeat.id);
    if (repeat.started && rest === repeat.started) {
      const prior = repeat.before;
      setRest(prior && "end" in prior && prior.end <= Date.now() ? null : prior);
    }
    setRepeat(null);
  }

  const next = nextExercise(day, cells, focused);
  const index = next ? cells[next.id].indexOf("") : -1;
  const draft = next && draftFor(next.id);
  const initial = next && suggestedSet(next, cells[next.id][index - 1] ?? "");
  const entry = next && draft ? cellForDraft(draft, next.unit) : null;

  function openNext() {
    if (!next) return;
    if (draft && entry) log(next.id, index, entry);
    else if (initial) edit(next.id, initial);
    else {
      // A timed hold, distance, or free-form prescription uses its text cell.
      const input = document.getElementById(`cell-${next.id}-${index}`);
      input?.focus();
      input?.scrollIntoView?.({ block: "center" });
    }
  }

  function timerFor(exercise: Pick<ProgramExercise, "id">) {
    return {
      onEdit: (seconds: number) => setDurations(prev => ({ ...prev, [exercise.id]: seconds })),
      onStart: (seconds: number) => {
        requestNotificationPermission();
        start(seconds);
      },
    };
  }

  function toggleAuto() {
    if (!auto) requestNotificationPermission();
    localStorage.setItem(AUTO_REST, auto ? "off" : "on");
    setAuto(!auto);
  }

  return {
    focus, draftFor, edit, log, repeatSet, repeat, undo, auto, toggleAuto, timerFor,
    rest, setRest, next, index, draft, initial, entry, openNext,
  };
}

type Controls = NonNullable<ReturnType<typeof useMobileLogging>>;
export const MobileWorkout = createContext<Controls | null>(null);

function PinnedRest({ rest, setRest }: Pick<Controls, "rest" | "setRest">) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!rest || !("end" in rest)) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= rest.end) {
        clearInterval(interval);
        setRest(null);
        notifyRestDone();
      }
    };
    const interval = setInterval(tick, 250);
    tick();
    return () => clearInterval(interval);
  }, [rest, setRest]);

  if (!rest) return null;
  const running = "end" in rest;
  const left = running ? Math.max(0, Math.ceil((rest.end - now) / 1000)) : rest.paused;
  return (
    <div className="mobile-rest" role="group" aria-label="Rest timer">
      <button type="button" className="btn ghost" aria-label={running ? "Pause rest" : "Resume rest"}
        onClick={() => setRest(running ? { paused: left } : { end: Date.now() + left * 1000 })}>
        {running ? <Pause size={15} /> : <Play size={15} />}<span className="wk-num">{fmt(left)}</span>
      </button>
      <button type="button" className="btn ghost" aria-label="Add 30 seconds"
        onClick={() => setRest(running ? { end: rest.end + 30000 } : { paused: left + 30 })}>+30s</button>
      <button type="button" className="btn ghost" aria-label="Skip rest" onClick={() => setRest(null)}>Skip</button>
    </div>
  );
}

export function WorkoutFeedback() {
  const mobile = useContext(MobileWorkout);
  if (!mobile || (!mobile.repeat && !mobile.rest)) return null;
  return (
    <div className="mobile-feedback">
      <PinnedRest rest={mobile.rest} setRest={mobile.setRest} />
      {mobile.repeat && (
        <>
          {!mobile.rest && <span role="status">Repeated set {mobile.repeat.index + 1}</span>}
          <button type="button" className="btn ghost" aria-label="Undo repeat" onClick={mobile.undo}>
            <Undo2 size={16} /> Undo
          </button>
        </>
      )}
    </div>
  );
}

type Actions = { finish: () => void; skip: () => void; note: () => void };

export function MobileActions({ finish, skip, note }: Actions) {
  const mobile = useContext(MobileWorkout);
  const menu = useRef<HTMLDialogElement>(null);
  if (!mobile) return null;
  const { next, index, draft, initial, entry, openNext, auto, toggleAuto } = mobile;
  const load = draft?.unit === "BW" ? "BW" : `${draft?.weight} ${draft?.unit}`;
  function select(action: () => void) {
    menu.current?.close();
    action();
  }
  return (
    <div className="mobile-actions">
      <button type="button" aria-label="Workout actions" aria-haspopup="dialog"
        className="btn ghost" onClick={() => menu.current?.showModal()}><Ellipsis size={21} /></button>
      {next ? (
        <button type="button" className="btn primary mobile-next" disabled={!!draft && !entry} onClick={openNext}>
          <span>{draft ? "Save" : initial ? "Log" : "Enter"} set {index + 1}</span>
          <small>{draft && entry ? `${load} × ${draft.reps}` : next.name}</small>
        </button>
      ) : (
        <button type="button" className="btn primary mobile-next" onClick={finish}>Finish workout</button>
      )}
      <dialog ref={menu} aria-label="Workout actions" className="mobile-menu"
        onClick={event => { if (event.target === event.currentTarget) menu.current?.close(); }}>
        <div>
          <div className="mobile-menu-head">
            <h2>Workout actions</h2>
            <button type="button" aria-label="Close workout actions" className="btn ghost" onClick={() => menu.current?.close()}>
              <X size={20} />
            </button>
          </div>
          <label><Clock3 size={18} /> Auto-start rest
            <input type="checkbox" role="switch" checked={auto} onChange={toggleAuto} />
          </label>
          <p>After a logged set or a full round. Uses the exercise rest time, or 90 seconds if none is set.</p>
          <button type="button" className="btn ghost" onClick={() => select(note)}>Day note</button>
          <button type="button" className="btn ghost" onClick={() => select(skip)}>Skip day</button>
          {next && <button type="button" className="btn" onClick={() => select(finish)}>Finish workout</button>}
        </div>
      </dialog>
    </div>
  );
}
