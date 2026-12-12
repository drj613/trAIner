import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import type { ProgramDocument, WorkoutLogDocument, WorkoutSetLog } from "@/lib/programs/types";
import { getRenderableDays } from "@/lib/programs/overrides";
import { logLocalDate, sortableStamp } from "@/lib/workout/localDate";
import { entryNote, entryPerformedName, readableEntries, readableSets, setHasData, textOf } from "@/lib/workout/historyUtils";
import { previousSetLabel } from "@/lib/workout/historyProjection";
import { fullSessionDate, parseSessionDate, sessionWeek } from "./sessionDate";

function setText(set: WorkoutSetLog): string {
  const raw = typeof set.rawCell === "string" && set.rawCell.trim();
  const label = raw || (set.reps != null || set.weight != null
    ? previousSetLabel(set) + (set.reps === 0 ? " × 0" : "") : "");
  return [label, set.rpe != null && `RPE ${set.rpe}`, textOf(set.notes)].filter(Boolean).join(" · ") || "Unreadable set";
}

function DiaryEntry({ log }: { log: WorkoutLogDocument }) {
  const entries = readableEntries(log);
  const unreadable = log.unreadableEntries != null || !Array.isArray(log.entries) || entries.length !== log.entries.length;
  const notes = [...new Set([textOf(log.dayNote), textOf(log.notes)].filter(Boolean))];
  return (
    <div className="diary-body">
      {log.skippedAt && log.skipReason && <p>{textOf(log.skipReason)}</p>}
      {notes.map(note => <p key={note}>{note}</p>)}
      {entries.map(({ entry, entryIndex }) => {
        const sets = readableSets(entry);
        const labelled = sets.filter(setHasData);
        const missing = entry.sets != null && (!Array.isArray(entry.sets) || sets.length !== entry.sets.length);
        return (
          <div className="diary-exercise" key={entryIndex}>
            <strong>{entryPerformedName(entry) || textOf(entry.exerciseId) || "Unnamed exercise"}</strong>
            {labelled.length > 0 && (
              <div className="diary-sets">
                {labelled.map((set, index) => <span key={index}>{setText(set)}</span>)}
              </div>
            )}
            {missing && <p>Some sets could not be read.</p>}
            {!missing && !labelled.length && <p>No sets logged</p>}
            {entryNote(entry) && <p>{entryNote(entry)}</p>}
          </div>
        );
      })}
      {unreadable && <p>Some entries could not be read.</p>}
      {!unreadable && !entries.length && !notes.length && !log.skipReason && <p>No sets logged</p>}
    </div>
  );
}

function DiarySession({ log, program }: { log: WorkoutLogDocument; program?: ProgramDocument }) {
  const [open, setOpen] = useState(false);
  const day = log.prescriptionSnapshot ?? program?.days?.find(d => d?.id === log.dayId);
  const dayTitle = textOf(day?.title);
  const routineTitle = textOf(program?.title);
  const status = log.skippedAt ? "Skipped" : log.completedAt ? "Completed" : "In progress";
  return (
    <div className="diary-session">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span>
          <span className="diary-status">{fullSessionDate(logLocalDate(log), true)} · {status}</span>
          <strong>{dayTitle || routineTitle || "Workout"}</strong>
          {dayTitle && routineTitle && <span className="diary-routine">{routineTitle}</span>}
        </span>
        <ChevronDown size={19} aria-hidden />
      </button>
      {open && <DiaryEntry log={log} />}
    </div>
  );
}

export function SessionDiary({ logs, programs }: { logs: WorkoutLogDocument[]; programs: ProgramDocument[] }) {
  const routines = useMemo(() => new Map(programs.map(program => [
    program.id, program.overrides?.length ? { ...program, days: getRenderableDays(program) } : program,
  ])), [programs]);
  const weeks = useMemo(() => {
    const sorted = logs.map(log => {
      const date = logLocalDate(log);
      const stamp = Date.parse(sortableStamp(log.performedAt));
      return { log, date: parseSessionDate(date) ? date : "", stamp: Number.isFinite(stamp) ? stamp : 0 };
    }).sort((a, b) => b.date.localeCompare(a.date) || b.stamp - a.stamp);
    const groups = new Map<string, WorkoutLogDocument[]>();
    for (const { log, date } of sorted) {
      const week = sessionWeek(date);
      const sessions = groups.get(week);
      if (sessions) sessions.push(log);
      else groups.set(week, [log]);
    }
    return [...groups];
  }, [logs]);

  return (
    <section className="session-diary" aria-label="Workout diary">
      {weeks.map(([week, sessions]) => (
        <section key={week}>
          <h2>{week}</h2>
          {sessions.map((log, i) => (
            <DiarySession key={`${i}#${log.id}`} log={log} program={routines.get(log.programId)} />
          ))}
        </section>
      ))}
    </section>
  );
}
