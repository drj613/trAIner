"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { X } from "lucide-react";
import type { CorrectionTarget } from "@/components/catalog/ExerciseCorrectionSheet";
import { previousSetLabel, type ExerciseHistoryRow, type PreviousSession } from "@/lib/workout/historyProjection";
import type { WorkoutSetLog } from "@/lib/programs/types";
import { useFocusTrap } from "@/lib/workout/useFocusTrap";
import { HistoryWorkoutList, countEntries, formatSessionDate, groupByWorkout, versionLabel } from "./HistoryRows";
import "./exercise-history.css";

type Props = {
  /** The family (or standalone exercise) this drawer is about. */
  exerciseName: string;
  /**
   * Every row for the whole movement family, newest first, straight from
   * `projectExerciseHistory`. The drawer does not group or classify — it only
   * displays what the shared projection already decided.
   */
  rows: ExerciseHistoryRow[];
  /**
   * The version the user tapped from, as `versionKeyForIdentity` computes it.
   *
   * A version key rather than a concrete exercise id, because the tapped slot
   * may resolve to a movement with no concrete version (key `movement:<id>`) or
   * to nothing at all (key `slot:<id>#<name>`), and those rows must be
   * emphasizable too. For a resolved version the two are the same string.
   */
  activeVersionKey?: string;
  previousSession?: PreviousSession;
  onReuse?: (set: WorkoutSetLog) => void;
  reuseHint?: string;
  status?: "loading" | "error" | "ready";
  onRetry?: () => void;
  onClose: () => void;
  correction?: React.ReactNode;
  onCloseCorrection?: () => void;
  /** Opens the shared correction sheet. Omitted where no sheet is hosted. */
  onCorrect?: (target: CorrectionTarget) => void;
};

/**
 * The drawer shows recent history, not all of it.
 *
 * Counted in WORKOUTS. The previous `limit = 8` sliced the entry list, so a user
 * who logs an exercise twice per workout saw four workouts under a "last 8"
 * label. Slicing whole workouts is what the label has always claimed.
 */
const WORKOUT_LIMIT = 8;

export function HistoryDrawer({
  exerciseName, rows, activeVersionKey, previousSession, status = "ready",
  onRetry, onClose, onCorrect, correction, onCloseCorrection, onReuse, reuseHint,
}: Props) {
  const trapRef = useFocusTrap(true);
  const filterId = useId();
  const [versionFilter, setVersionFilter] = useState("");

  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = overflow; };
  }, []);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (correction && onCloseCorrection) onCloseCorrection();
      else onClose();
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [correction, onCloseCorrection, onClose]);

  // Newest first, because `rows` already is: a version the user did most
  // recently is the one they are most likely to filter to.
  const versions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of rows) {
      if (!seen.has(row.versionKey)) seen.set(row.versionKey, versionLabel(row));
    }
    return [...seen].map(([key, label]) => ({ key, label }));
  }, [rows]);

  // A filter naming a version that is no longer present reads as "all", rather
  // than showing an empty drawer the user cannot explain. Reachable when the
  // rows change under an open drawer — a saved correction regroups them.
  const activeFilter = versions.some((v) => v.key === versionFilter) ? versionFilter : "";

  const visibleRows = activeFilter ? rows.filter((row) => row.versionKey === activeFilter) : rows;
  const allGroups = groupByWorkout(visibleRows);
  const groups = allGroups.slice(0, WORKOUT_LIMIT);
  const entryCount = countEntries(groups);
  const truncated = allGroups.length > groups.length;

  const showPrevious = previousSession && (!activeFilter || activeFilter === activeVersionKey);
  const onlyOtherVersions = activeVersionKey && !versions.some((v) => v.key === activeVersionKey);

  return (
    <div className="exercise-history">
      <div className="exercise-history-scrim" data-testid="history-drawer-backdrop" onClick={onClose} />
      <div
        ref={trapRef as React.RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-label={`History for ${exerciseName}`}
        className="exercise-history-sheet"
      >
        <header className="exercise-history-header">
          <div>
            <h2>{exerciseName}</h2>
            {status === "ready" && (
              <p>
                {groups.length} workout{groups.length === 1 ? "" : "s"}
                {" · "}
                {entryCount} {entryCount === 1 ? "entry" : "entries"}
                {truncated ? ` · last ${WORKOUT_LIMIT}` : ""}
              </p>
            )}
          </div>
          <button type="button" aria-label="Close history" onClick={onClose} className="btn ghost app-icon-button">
            <X size={20} aria-hidden />
          </button>
        </header>
        <div className="exercise-history-body">
          {correction ? (
            <div className="exercise-history-correction">{correction}</div>
          ) : status === "loading" ? (
            <p className="exercise-history-message" role="status">Loading past sessions…</p>
          ) : status === "error" ? (
            <div className="exercise-history-message" role="alert">
              <p>Couldn’t load past sessions.</p>
              <button type="button" className="btn" onClick={onRetry}>Try again</button>
            </div>
          ) : groups.length === 0 ? (
            <p className="exercise-history-message">No history yet for this exercise.</p>
          ) : (
            <>
              {showPrevious && (
                <section className="exercise-history-last" aria-label="Previous session">
                  <h3>Last time{previousSession.date && ` · ${formatSessionDate(previousSession.date)}`}</h3>
                  <div>
                    {previousSession.sets.map((set, index) => onReuse ? (
                      <button type="button" key={index} onClick={() => onReuse(set)}>
                        <span>{previousSetLabel(set)}</span>
                      </button>
                    ) : <span key={index}>{previousSetLabel(set)}</span>)}
                  </div>
                  {reuseHint && <p>{reuseHint}</p>}
                </section>
              )}
              {onlyOtherVersions && (
                <p className="exercise-history-related">No history for this version yet. Showing related exercises.</p>
              )}
              {versions.length > 1 && (
                <div className="exercise-history-filter">
                  <label htmlFor={filterId}>Filter by version</label>
                  <select id={filterId} value={activeFilter} onChange={(e) => setVersionFilter(e.target.value)}>
                    <option value="">All versions</option>
                    {versions.map((version) => (
                      <option key={version.key} value={version.key}>{version.label}</option>
                    ))}
                  </select>
                </div>
              )}
              <HistoryWorkoutList groups={groups} activeVersionKey={activeVersionKey} onCorrect={onCorrect} />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
