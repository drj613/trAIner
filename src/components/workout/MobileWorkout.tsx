import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Clock3, Ellipsis, Pause, Play, Undo2, X } from "lucide-react";
import type { ProgramDay, ProgramExercise, WorkoutSetLog } from "@/lib/programs/types";
import type { CellMap } from "@/lib/workout/cellMap";
import { readPreference, writePreference } from "@/lib/workspace/preferences";
import {
  afterSet, cellForSet, completedRound, groupFor, nextExercise,
  repeatableSet, reuseCellForSet, roundRestSeconds,
} from "@/lib/workout/mobileSets";
import { useIsPhone } from "@/components/app/ThemeProvider";
import { fmt, notifyRestDone, requestNotificationPermission } from "./RestTimer";
import "./mobile-workout.css";

const AUTO_REST = "trainer-auto-rest";
type Rest = { end: number } | { paused: number };
type Repeat = { id: string; index: number; value: string; before: Rest | null; started: Rest | null };
type Change = (id: string, index: number, value: string) => void;

export function useMobileLogging(day: ProgramDay, cells: CellMap, editable: boolean, change: Change) {
  const phone = useIsPhone();
  const [focused, focus] = useState<string>();
  const [pendingFocus, setPendingFocus] = useState<{ id: string; index: number } | null>(null);
  const [repeat, setRepeat] = useState<Repeat | null>(null);
  const [auto, setAuto] = useState(() => readPreference(AUTO_REST) === "on");
  const [durations, setDurations] = useState<Record<string, number>>({});
  const [rest, setRest] = useState<Rest | null>(null);
  const lastRepeat = useRef(-Infinity);
  const reused = useRef<{ id: string; index: number } | null>(null);

  useEffect(() => {
    if (!repeat) return;
    const timeout = setTimeout(() => setRepeat(null), 8000);
    return () => clearTimeout(timeout);
  }, [repeat]);

  useEffect(() => {
    if (!pendingFocus) return;
    const { id, index } = pendingFocus;
    const frame = requestAnimationFrame(() => {
      setPendingFocus(null);
      const input = document.getElementById(`cell-${id}-${index}`) as HTMLInputElement | null;
      if (!input) return;
      input.focus();
      input.select();
      input.scrollIntoView?.({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingFocus]);

  if (!phone || !editable) return null;

  function start(seconds: number) {
    if (!(seconds > 0) || !Number.isFinite(seconds)) return null;
    const running = { end: Date.now() + seconds * 1000 };
    setRest(running);
    return running;
  }

  function log(id: string, index: number, value: string, repeating = false) {
    const previous = cells[id]?.[index];
    const wasReused = reused.current?.id === id && reused.current?.index === index;
    if (wasReused) reused.current = null;
    if (previous === undefined || (previous === value && !wasReused) || (repeating && previous !== "")) return;
    const group = groupFor(day, id);
    const exercise = group?.exercises.find(ex => ex.id === id);
    if (!group || !exercise) return;
    if (previous !== value) change(id, index, value);
    setRepeat(null);
    if ((previous && !wasReused) || !repeatableSet(value, exercise.unit)) return;
    focus(afterSet(group, cells, id, index));
    let started = null;
    if (auto && completedRound(group, cells, id, index)) {
      started = start(roundRestSeconds(group, exercise, durations));
    }
    if (repeating) setRepeat({ id, index, value, before: rest, started });
  }

  function reuseSet(id: string, index: number, set: WorkoutSetLog) {
    if (cells[id]?.[index] !== "") return;
    const exercise = groupFor(day, id)?.exercises.find(ex => ex.id === id);
    const cell = reuseCellForSet(set, exercise?.unit);
    if (!cell) return;
    change(id, index, cell);
    setRepeat(null);
    reused.current = { id, index };
    focus(id);
    setPendingFocus({ id, index });
  }

  function repeatSet(id: string, index: number, set: WorkoutSetLog) {
    if (performance.now() - lastRepeat.current < 650) return;
    const exercise = groupFor(day, id)?.exercises.find(ex => ex.id === id);
    const cell = cellForSet(set, exercise?.unit);
    if (!cell) return;
    lastRepeat.current = performance.now();
    reused.current = null;
    log(id, index, cell, true);
  }

  function undo() {
    if (!repeat || cells[repeat.id]?.[repeat.index] !== repeat.value) return;
    change(repeat.id, repeat.index, "");
    lastRepeat.current = -Infinity;
    reused.current = null;
    focus(repeat.id);
    if (repeat.started && rest === repeat.started) {
      const prior = repeat.before;
      setRest(prior && "end" in prior && prior.end <= Date.now() ? null : prior);
    }
    setRepeat(null);
  }

  const next = nextExercise(day, cells, focused);
  const index = next ? cells[next.id].indexOf("") : -1;

  function openNext() {
    if (!next || index < 0) return;
    const input = document.getElementById(`cell-${next.id}-${index}`);
    input?.focus();
    input?.scrollIntoView?.({ block: "center" });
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
    writePreference(AUTO_REST, auto ? "off" : "on");
    setAuto(!auto);
  }

  return {
    focus, log, reuseSet, repeatSet, repeat, undo, auto, toggleAuto, timerFor,
    rest, setRest, next, index, openNext,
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
          <span role="status" className={mobile.rest ? "sr-only" : undefined}>Repeated set {mobile.repeat.index + 1}</span>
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
  const { next, index, openNext, auto, toggleAuto } = mobile;
  function select(action: () => void) {
    menu.current?.close();
    action();
  }
  return (
    <div className="mobile-actions">
      <button type="button" aria-label="Workout actions" aria-haspopup="dialog"
        className="btn ghost" onClick={() => menu.current?.showModal()}><Ellipsis size={21} /></button>
      {next ? (
        <button type="button" className="btn primary mobile-next" onClick={openNext}>
          <span>Enter set {index + 1}</span>
          <small>{next.name}</small>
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
