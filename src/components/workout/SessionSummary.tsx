import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, ChevronDown } from "lucide-react";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import type { ProgramDocument, WorkoutLogDocument } from "@/lib/programs/types";
import { logRepo } from "@/lib/storage/logRepo";
import { projectExerciseHistory } from "@/lib/workout/historyProjection";
import { sessionChanges } from "@/lib/workout/performance";
import { useFocusTrap } from "@/lib/workout/useFocusTrap";
import { fullSessionDate } from "./sessionDate";
import { classifyCell } from "./SetCell";
import "./workout.css";
import "./workout-progress.css";
import type { CellMap } from "@/lib/workout/cellMap";

export type SessionSummaryStats = {
  exercises: number;
  setsDone: number;
  setsTotal: number;
  prs: number;
  misses: number;
};

/** Derive a closing readout from the session's cells. Pure; no unit math so the
 *  numbers are unambiguous regardless of kg/lb mixing across exercises. */
export function computeSessionSummary(cells: CellMap): SessionSummaryStats {
  let setsDone = 0;
  let setsTotal = 0;
  let prs = 0;
  let misses = 0;
  const exercisesWithWork = new Set<string>();
  for (const [exId, vals] of Object.entries(cells)) {
    for (const v of vals) {
      setsTotal++;
      const state = classifyCell(v);
      if (state === "empty") continue;
      setsDone++;
      exercisesWithWork.add(exId);
      if (state === "pr") prs++;
      if (state === "miss") misses++;
    }
  }
  return { exercises: exercisesWithWork.size, setsDone, setsTotal, prs, misses };
}

type Props = {
  program?: ProgramDocument;
  dayTitle: string;
  logId?: string | null;
  stats: SessionSummaryStats;
  onNext: () => void;
  onReview: () => void;
};

function Stat({ label, value, tone }: { label: string; value: number; tone?: "pr" | "bad" }) {
  return (
    <div className="wk-stat">
      <span className={`wk-stat-value${tone ? ` ${tone}` : ""}`}>{value}</span>
      <span className="wk-stat-label">{label}</span>
    </div>
  );
}

function SessionComparison({ logId, program }: { logId: string; program?: ProgramDocument }) {
  const { context } = useExerciseNormalization();
  const [logs, setLogs] = useState<WorkoutLogDocument[]>([]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    logRepo.list().then(result => { if (live) setLogs(result); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  const changes = useMemo(() => sessionChanges(
    projectExerciseHistory(logs, context, program ? [program] : []), logs, logId,
  ), [logs, context, logId, program]);
  if (failed) return <p className="wk-summary-sub">Saved. Previous sets couldn’t be loaded.</p>;
  if (!changes.length) return null;
  return (
    <section className="session-comparison" aria-label="Changes since last time">
      <h3>Since last time</h3>
      {changes.map(({ versionKey, name, change, before, after, previousDate }) => (
        <details key={versionKey}>
          <summary>
            <span>{name}<strong>{change}</strong></span>
            <ChevronDown size={18} aria-hidden />
          </summary>
          <div><span>{fullSessionDate(previousDate)}</span><b>{before}</b></div>
          <div><span>This session</span><b>{after}</b></div>
        </details>
      ))}
    </section>
  );
}

export function SessionSummary({ dayTitle, program, logId, stats, onNext, onReview }: Props) {
  const trap = useFocusTrap(true);
  const nextRef = useRef<HTMLButtonElement>(null);
  const pct = stats.setsTotal > 0 ? Math.round((stats.setsDone / stats.setsTotal) * 100) : 0;

  // Move focus to the primary action so keyboard users land on the exit path.
  useEffect(() => {
    nextRef.current?.focus();
  }, []);

  return (
    <div
      ref={trap as React.RefObject<HTMLDivElement>}
      onKeyDown={event => { if (event.key === "Escape") onReview(); }}
      role="dialog"
      aria-modal="true"
      aria-label={`${dayTitle} complete`}
      className="wk-summary"
    >
      <div className="wk-summary-scrim" onClick={onReview} />
      <div className="wk-summary-sheet">
        <h2 className="wk-summary-title">
          <CheckCircle size={20} aria-hidden />
          <span>{dayTitle} done</span>
        </h2>
        <p className="wk-summary-sub">
          {stats.setsDone} of {stats.setsTotal} sets logged · {pct}%
        </p>

        <div className="wk-summary-stats">
          <Stat label={stats.exercises === 1 ? "Exercise" : "Exercises"} value={stats.exercises} />
          <Stat label={stats.setsDone === 1 ? "Set" : "Sets"} value={stats.setsDone} />
          {stats.prs > 0 && <Stat label={stats.prs === 1 ? "PR" : "PRs"} value={stats.prs} tone="pr" />}
          {stats.misses > 0 && <Stat label={stats.misses === 1 ? "Miss" : "Misses"} value={stats.misses} tone="bad" />}
        </div>

        {logId && stats.setsDone > 0 && <SessionComparison logId={logId} program={program} />}
        <div className="wk-summary-actions">
          <button type="button" className="btn ghost wk-btn" onClick={onReview}>
            Review session
          </button>
          <button ref={nextRef} type="button" className="btn primary wk-btn" onClick={onNext} aria-label="Continue to next day">
            Next day →
          </button>
        </div>
      </div>
    </div>
  );
}
