import { previewProgramEdit, type ProgramEditPreview, type ProgramEdit, type ExerciseFields, type EditScope } from "@/lib/programs/edits";
import { commitProgramEdit as commitReviewedEdit } from "@/lib/programs/applyEdit";
import { EditScopeControl } from "./EditScopeControl";
import { EditImpactPreview } from "./EditImpactPreview";
import { preserveEditedSession } from "@/lib/workout/editSession";
import type { ImportWarning } from "@/lib/programs/types";

import { memo, useContext, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftRight, CheckCircle, ChevronLeft, ChevronRight, Ellipsis, History, Pencil, Plus, Sparkles } from "lucide-react";
import { logRepo } from "@/lib/storage/logRepo";
import { programRepo } from "@/lib/storage/programRepo";
import { trackWorkoutEvent } from "@/lib/analytics/analyticsSeam";
import { serialiseSets, hydrateFromLog, applyEntryNotes, entryIsFullyHydratable } from "@/lib/workout/sessionState";
import { localDateString, logLocalDate, sessionLogId, sortableStamp } from "@/lib/workout/localDate";
import { resolveNextDay } from "@/lib/workout/dayResolver";
import { useLocalData } from "@/components/app/LocalDataProvider";
import { useIsIrisMobile, useIsPhone } from "@/components/app/ThemeProvider";
import { MobileActions, MobileWorkout, useMobileLogging, WorkoutFeedback } from "./MobileWorkout";
import { draftForSet, groupFor } from "@/lib/workout/mobileSets";
import { IrisSetEntry } from "./IrisSetEntry";
import { SetCell, classifyCell } from "./SetCell";
import type { ProgramDocument, ProgramDay, ProgramExercise, ProgramSection, WorkoutLogDocument } from "@/lib/programs/types";
import { buildInitialCells, updateCell, addSet, type CellMap } from "@/lib/workout/cellMap";
import { sectionKind } from "@/lib/workout/sectionKind";
import {
  previousSessionForVersion,
  projectExerciseHistory,
  rowsForIdentity,
  rowsForVersion,
  versionKeyForIdentity,
} from "@/lib/workout/historyProjection";
import { useExerciseNormalization } from "@/components/app/ExerciseNormalizationProvider";
import { ExerciseCorrectionSheet, type CorrectionTarget } from "@/components/catalog/ExerciseCorrectionSheet";
import { HistoryDrawer } from "./HistoryDrawer";
import { ModifyAiModal } from "./ModifyAiModal";
import { storePendingDiff } from "@/lib/workout/pendingDiff";
import { getRenderableDays } from "@/lib/programs/overrides";
import { ExerciseReplaceSheet } from "./ExerciseReplaceSheet";
import { ExerciseEditSheet } from "./ExerciseEditSheet";
import { prescriptionLoad, swapExercise } from "@/lib/workout/exerciseSwap";
import type { ExerciseCatalogItem } from "@/lib/catalog/exercises";
import { toTitleCase } from "@/lib/catalog/normalize";
import { GroupRail } from "./GroupRail";
import { RestTimer } from "./RestTimer";
import { useDebouncedAutoSave } from "@/lib/workout/useDebouncedAutoSave";
import { BodyweightWidget } from "./BodyweightWidget";
import { SessionSummary, computeSessionSummary, type SessionSummaryStats } from "./SessionSummary";
import "./workout.css";

/**
 * A log's timestamp as a sortable string, `""` when it is not text.
 *
 * The rule itself lives in `sortableStamp` (`src/lib/workout/localDate.ts`) and
 * is shared with the program page's day badge — one rule, one implementation.
 * Unreadable sorts to `""`, which is *last* in the descending order used here,
 * so a log we cannot place in time never becomes the session this visit resumes
 * and rewrites.
 */
function sessionStamp(log: { performedAt: string }): string {
  return sortableStamp(log.performedAt);
}

/**
 * Put entries the grid could not represent back into a rebuilt `entries` array
 * at their stored positions. `Math.min(index, out.length)` because the grid can
 * legitimately produce fewer entries than were stored.
 */
function mergePreservedEntries<T>(built: T[], preserved: Map<number, unknown>): T[] {
  const out: T[] = [...built];
  for (const index of [...preserved.keys()].sort((a, b) => a - b)) {
    out.splice(Math.min(index, out.length), 0, preserved.get(index) as T);
  }
  return out;
}

/**
 * The unreadable `entries` value a rewrite of `log` must not destroy, or
 * `undefined` when there is nothing to keep.
 *
 * `entries` is typed `WorkoutLogEntry[]` and is not checked on the way in.
 * `mergePreservedEntries` saves individual elements the grid cannot show, but
 * when the whole value is a string or an object there is no index to merge
 * into, and the wholesale rewrite below replaced it with a proper array. That
 * value may literally be the user's sets as text; this is a local-first app and
 * IndexedDB is the only copy, so normalising it away removes the last chance of
 * manual recovery, permanently and silently. Deleting is not on the table —
 * "unreadable content is never grounds for deletion" is settled on this plan,
 * and the sole exception is aliases, which would otherwise occupy their token
 * forever. Blocking the day is not either: that locks the user out of logging a
 * live workout to protect a value we can preserve instead.
 *
 * So: park it, and write the new entries alongside. An already-parked value
 * wins, so a record that has been through this once is never re-parked with the
 * normalised array the previous save wrote. Known gap, stated rather than
 * silently accepted: a record that is corrupted a *second* time after it has
 * already been parked keeps the first value and loses the second. Nothing in
 * the app can produce that. Parking rewrites `entries` as a normal array, so a
 * second unreadable value has to be put there by hand — and while a restore now
 * carries an unreadable `entries` through rather than refusing the file, a
 * restore only *copies* what the file holds, so the hand-edit is still required,
 * it just has to happen once rather than twice. A list of parked values would
 * make the field ambiguous (an array park would be indistinguishable from two
 * parks) for a path with no realistic reader.
 * Absent and `null` are not
 * unreadable (`unreadableValue`,
 * `src/lib/storage/migrations/v10Identity.ts:158`) and hold nothing to recover,
 * so neither is parked — see the "absent is not unreadable" test.
 *
 * Verified to survive a backup round trip before being relied on: `exportBackup`
 * copies whole records out of the store, `migrateLog`
 * (`src/lib/storage/migrations/v10Identity.ts:265`) spreads `...log`, and
 * `restoreBackup` validates named fields only. Checking that turned up a
 * Critical which is now fixed at its source rather than here: `restoreBackup`
 * used to require every log's `entries` to be an array of objects, so a single
 * corrupt `entries` made the user's whole backup file unrestorable. `entries` is
 * no longer validated (see the boundary note in `src/lib/backup/backup.ts`), so
 * both the parked value and the unreadable `entries` itself now survive a round
 * trip. Parking is preservation, not a workaround for that check.
 */
function parkedUnreadableEntries(log: { entries?: unknown; unreadableEntries?: unknown } | undefined): unknown {
  if (!log) return undefined;
  if (log.unreadableEntries !== undefined) return log.unreadableEntries;
  if (log.entries === undefined || log.entries === null) return undefined;
  return Array.isArray(log.entries) ? undefined : log.entries;
}

function cellId(exId: string, i: number) {
  return `cell-${exId}-${i}`;
}

// ─── ExerciseHeader ────────────────────────────────────────────────────────

/**
 * Name, History and a "More" disclosure. History stays one tap away beside the
 * name because it is read mid-set; Edit, Replace and Unit are occasional, so
 * they live behind More instead of costing every card a full row.
 *
 * The panel is a plain disclosure (aria-expanded + aria-controls) of real
 * buttons, not a role="menu": it has no roving-arrow contract to honour, and
 * Tab already walks it. It closes on Escape (returning focus to the trigger),
 * on a press outside, when focus moves to another element, and after an action.
 * It renders in flow rather than absolutely: `.wk-section` clips overflow, so a
 * floating panel on the last exercise of a section would be cut off.
 */
function ExerciseHeader({
  name,
  unit,
  readOnly,
  onOpenHistory,
  onEdit,
  onReplaceExercise,
  onToggleUnit,
}: {
  name: string;
  unit: "kg" | "lb";
  readOnly: boolean;
  onOpenHistory: () => void;
  onEdit: () => void;
  onReplaceExercise: () => void;
  onToggleUnit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  function choose(action: () => void) {
    triggerRef.current?.focus();
    setOpen(false);
    action();
  }

  return (
    <div
      ref={rootRef}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          triggerRef.current?.focus();
        }
      }}
      onBlur={(e) => {
        // A null relatedTarget (a click on non-focusable space, or Safari not
        // focusing buttons) is left to the pointerdown listener: closing here
        // would unmount a panel button before its click lands.
        const next = e.relatedTarget as Node | null;
        if (open && next && !rootRef.current?.contains(next)) setOpen(false);
      }}
    >
      <div className="wk-ex-head">
        <button
          className="wk-ex-history"
          onClick={onOpenHistory}
          aria-label={`History for ${name}`}
          aria-haspopup="dialog"
          title="Past sessions of this exercise"
          type="button"
        >
          <span className="wk-ex-name">{toTitleCase(name)}</span>
          <span className="wk-history-label"><History size={16} aria-hidden />History</span>
        </button>
        <div className="wk-ex-tools">
          <button
            ref={triggerRef}
            className="btn ghost wk-tool"
            onClick={() => setOpen((v) => !v)}
            aria-label={`More actions for ${name}`}
            aria-expanded={open}
            aria-controls={open ? panelId : undefined}
            title="Edit, replace or change unit"
            type="button"
          >
            <Ellipsis size={14} aria-hidden />
            More
          </button>
        </div>
      </div>
      {open && (
        <div id={panelId} role="group" aria-label={`More actions for ${name}`} className="wk-ex-more">
          <button
            className="btn ghost wk-tool"
            onClick={() => choose(onEdit)}
            disabled={readOnly}
            aria-label={`Edit prescription for ${name}`}
            title="Edit sets, reps, load and rest"
            type="button"
          >
            <Pencil size={14} aria-hidden />
            Edit
          </button>
          <button
            className="btn ghost wk-tool"
            onClick={() => choose(onReplaceExercise)}
            disabled={readOnly}
            aria-label={`Replace ${name} from catalogue`}
            title="Swap for another exercise from the catalogue"
            type="button"
          >
            <ArrowLeftRight size={14} aria-hidden />
            Replace
          </button>
          <button
            className="btn ghost wk-tool"
            onClick={() => choose(onToggleUnit)}
            disabled={readOnly}
            aria-label={`Weight unit ${unit} — switch to ${unit === "lb" ? "kg" : "lb"}`}
            title="Weight unit — tap to switch"
            type="button"
          >
            Unit {unit} → {unit === "lb" ? "kg" : "lb"}
          </button>
        </div>
      )}
    </div>
  );
}

// ─── ExerciseRow (identical to TodayClient) ────────────────────────────────

const ExerciseRow = memo(function ExerciseRow({
  exercise,
  cells,
  note,
  readOnly,
  onCellChange,
  onAddSet,
  onOpenHistory,
  onReplaceExercise,
  onEdit,
  onNoteChange,
  onToggleUnit,
}: {
  exercise: { id: string; name: string; sets?: number; reps?: string; load?: string; rest?: string; notes?: string; unit?: "kg" | "lb" };
  cells: string[];
  note: string;
  readOnly: boolean;
  onCellChange: (i: number, v: string) => void;
  onAddSet: () => void;
  onOpenHistory: () => void;
  onReplaceExercise: () => void;
  onEdit: () => void;
  onNoteChange: (v: string) => void;
  onToggleUnit: () => void;
}) {
  const isIrisMobile = useIsIrisMobile();
  const mobile = useContext(MobileWorkout);
  const prescription = [
    exercise.sets ? `${exercise.sets}×` : "",
    exercise.reps ?? "",
    prescriptionLoad(exercise),
    exercise.rest ? `rest ${exercise.rest}` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const unit = exercise.unit ?? "lb";
  const bodyweightOnly = /^(bodyweight|bw)$/i.test(exercise.load?.trim() ?? "");

  return (
    <div className="wk-ex" onClickCapture={() => mobile?.focus(exercise.id)}
      onFocusCapture={() => mobile?.focus(exercise.id)}>
      <ExerciseHeader
        name={exercise.name}
        unit={unit}
        readOnly={readOnly}
        onOpenHistory={onOpenHistory}
        onEdit={onEdit}
        onReplaceExercise={onReplaceExercise}
        onToggleUnit={onToggleUnit}
      />
      {(prescription || exercise.notes) && <div className="wk-ex-rx">
        {prescription}{prescription && exercise.notes ? " · " : ""}{exercise.notes}
      </div>}
      <div className="wk-sets">
        {cells.map((val, i) => {
          const prescribedStr = bodyweightOnly && exercise.reps ? `BWx${exercise.reps}` : i === 0 ? [
            exercise.sets ? `${exercise.sets}×` : "",
            exercise.reps ?? "",
            prescriptionLoad(exercise),
          ].filter(Boolean).join(" ") : "";
          return (
            <SetCell
              key={i}
              id={cellId(exercise.id, i)}
              value={val}
              prescribed={prescribedStr}
              placeholder={isIrisMobile ? `Set ${i + 1}` : undefined}
              readOnly={readOnly}
              onChange={(v) => {
                const reps = v.trim();
                onCellChange(i, bodyweightOnly && /^\d+$/.test(reps) && Number.isSafeInteger(Number(reps)) && Number(reps) > 0 ? `BWx${reps}` : v);
              }}
              onNext={() => {
                const nextEl = document.getElementById(cellId(exercise.id, i + 1));
                if (nextEl) {
                  (nextEl as HTMLInputElement).focus();
                  (nextEl as HTMLInputElement).select();
                }
              }}
            />
          );
        })}
        {!readOnly && (
          <button
            className="tap-target wk-addset"
            onClick={onAddSet}
            title="Add another set"
            aria-label="Add set"
            type="button"
          >
            <Plus size={14} aria-hidden />
            Add set
          </button>
        )}
        {mobile && !readOnly && (
          <IrisSetEntry exercise={exercise} cells={cells} onCellChange={onCellChange} />
        )}
      </div>
      {/* Timer + note share one line — two rows per exercise was the single
          biggest vertical cost on a phone screen. */}
      <div className="wk-ex-foot">
        <RestTimer key={exercise.rest} restText={exercise.rest} notes={exercise.notes} pinned={mobile?.timerFor(exercise)} />
        <details className="disclosure wk-note" open={!!note}>
          <summary>{note ? "Note" : "Add note"}</summary>
          <textarea
            value={note}
            readOnly={readOnly}
            onChange={(e) => onNoteChange(e.target.value)}
            rows={2}
            aria-label={`Note for ${exercise.name}`}
            placeholder="Your note about this set (felt good, ouch, etc.)"
          />
        </details>
      </div>
    </div>
  );
});

// ─── SectionCard (identical to TodayClient) ────────────────────────────────

function SectionCard({
  section,
  cells,
  notes,
  readOnly,
  onCellChange,
  onAddSet,
  onOpenHistory,
  onReplaceExercise,
  onEdit,
  onNoteChange,
  onToggleUnit,
}: {
  section: ProgramSection;
  cells: CellMap;
  notes: Record<string, string>;
  readOnly: boolean;
  onCellChange: (exId: string, i: number, v: string) => void;
  onAddSet: (exId: string) => void;
  onOpenHistory: (exerciseName: string, exerciseId: string) => void;
  onReplaceExercise: (exerciseId: string) => void;
  onEdit: (exercise: ProgramExercise) => void;
  onNoteChange: (exId: string, v: string) => void;
  onToggleUnit: (exercise: ProgramExercise) => void;
}) {
  const { cls, glyph } = sectionKind(section.type);
  return (
    <div className={`${cls} wk-section`}>
      {/* Header stays a hairline-ruled label, not a filled band — filled bands
          plus the boxed section plus the group rule read as three nested boxes
          on the light themes. */}
      <div className="wk-section-head">
        <span className="wk-section-glyph" aria-hidden>{glyph}</span>
        <span className="wk-section-name">{section.name}</span>
      </div>

      {section.groups.map((group) => (
        <GroupRail key={group.id} type={group.type} notes={group.notes}>
          {group.exercises.map((ex) => (
            <ExerciseRow
              key={ex.id}
              exercise={ex}
              cells={cells[ex.id] ?? [""]}
              note={notes[ex.id] ?? ""}
              readOnly={readOnly}
              onCellChange={(i, v) => onCellChange(ex.id, i, v)}
              onAddSet={() => onAddSet(ex.id)}
              onOpenHistory={() => onOpenHistory(ex.name, ex.id)}
              onReplaceExercise={() => onReplaceExercise(ex.id)}
              onEdit={() => onEdit(ex)}
              onNoteChange={(v) => onNoteChange(ex.id, v)}
              onToggleUnit={() => onToggleUnit(ex)}
            />
          ))}
        </GroupRail>
      ))}
    </div>
  );
}

// ─── WorkoutBottomBar ──────────────────────────────────────────────────────

function WorkoutBottomBar({
  cells,
  onFinish,
  saved,
  autoSaveStatus,
  onRetrySave,
  dayNote,
  onDayNoteChange,
  noteExpanded,
  onToggleNote,
  skipMode,
  onSkipDay,
  onSkipConfirm,
  onSkipCancel,
  confirmFinish,
  onCancelConfirm,
  alreadyComplete,
}: {
  cells: CellMap;
  onFinish: () => void;
  saved: boolean;
  autoSaveStatus: "idle" | "saving" | "saved" | "error";
  onRetrySave: () => void;
  dayNote: string;
  onDayNoteChange: (v: string) => void;
  noteExpanded: boolean;
  onToggleNote: () => void;
  skipMode: boolean;
  onSkipDay: () => void;
  onSkipConfirm: (reason: string) => void;
  onSkipCancel: () => void;
  confirmFinish: boolean;
  onCancelConfirm: () => void;
  alreadyComplete: boolean | undefined;
}) {
  const mobile = useContext(MobileWorkout);
  const phone = useIsPhone();
  const [skipReason, setSkipReason] = useState("");
  const locked = alreadyComplete === true || alreadyComplete === undefined;

  // Reset reason when skip mode exits
  useEffect(() => {
    if (!skipMode) setSkipReason("");
  }, [skipMode]);

  let total = 0, done = 0;
  for (const vals of Object.values(cells)) {
    for (const v of vals) { total++; if (classifyCell(v) !== "empty") done++; }
  }
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;

  return (
    <div className="wk-bar">
      {/* Progress strip — animate transform (not width) to avoid layout thrash */}
      <div className="wk-bar-progress">
        <div className="wk-bar-fill" style={{ transform: `scaleX(${pct / 100})` }} />
      </div>

      {!confirmFinish && !skipMode && <WorkoutFeedback />}

      {/* Day note textarea */}
      {noteExpanded && (
        <div className="wk-bar-extra">
          <textarea
            readOnly={phone && locked}
            value={dayNote}
            onChange={(e) => onDayNoteChange(e.target.value)}
            rows={3}
            placeholder="Session note (optional)"
          />
        </div>
      )}

      {/* Skip reason row */}
      {skipMode && (
        <div className="wk-bar-extra">
          <input
            type="text"
            value={skipReason}
            onChange={(e) => setSkipReason(e.target.value)}
            placeholder="Reason (optional)"
          />
          <button type="button" className="btn ghost wk-btn" onClick={onSkipCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn wk-btn"
            onClick={() => onSkipConfirm(skipReason)}
            aria-label="Skip →"
          >
            Skip →
          </button>
        </div>
      )}

      {/* Main action row. Telemetry grows to fill and pushes the action
          cluster right as an intact group, so no button ever orphans onto its
          own row; on a narrow phone the row wraps telemetry-over-actions. */}
      <div className={`wk-bar-row${mobile && !confirmFinish ? " mobile-bar-row" : ""}`}>
        {confirmFinish ? (
          // Confirm lands inline (replacing the actions), not as a stacked banner.
          // Finishing locks the day, so we confirm every time — copy adapts to whether work was logged.
          <>
            <span role="alert" className="wk-confirm">
              {done === 0
                ? "Nothing logged yet — finish anyway?"
                : "Finish locks this day — you can't reopen it."}
            </span>
            <div className="wk-actions" style={{ marginLeft: 0 }}>
              <button type="button" className="btn ghost wk-btn" onClick={onCancelConfirm}>
                Cancel
              </button>
              <button type="button" className="btn primary wk-btn" onClick={onFinish}>
                {done === 0 ? "Finish anyway" : "Finish & lock"}
              </button>
            </div>
          </>
        ) : (
          <>
            {/* Telemetry group — sits left; the action cluster's auto-margin does the right-push. */}
            <div className="wk-telemetry">
              <span
                role="status"
                className="wk-status"
                style={{
                  color:
                    autoSaveStatus === "error"
                      ? "var(--bad)"
                      : autoSaveStatus === "saved"
                      ? "var(--good)"
                      : "var(--fg-2)",
                }}
              >
                {autoSaveStatus === "saving" && "saving…"}
                {autoSaveStatus === "saved" && "saved"}
                {autoSaveStatus === "error" && (
                  <>
                    save failed
                    <button
                      type="button"
                      className="btn ghost wk-btn"
                      onClick={onRetrySave}
                      style={{ color: "var(--bad)", borderColor: "var(--bad)" }}
                    >
                      Retry
                    </button>
                  </>
                )}
              </span>
              {/* Percent is already carried by the progress strip above — no double duty here. */}
              <span className="wk-num">
                {done}/{total} sets
              </span>
            </div>
            {mobile ? (
              !skipMode && <MobileActions finish={onFinish} skip={onSkipDay} note={onToggleNote} />
            ) : (
              <div className="wk-actions">
                {/* Skip is kept away from the primary so a mid-set thumb-slip can't discard the session */}
                <button
                  type="button"
                  className="btn ghost wk-btn"
                  onClick={onSkipDay}
                  disabled={locked}
                  aria-label="Skip day"
                  style={{ color: "var(--fg-2)" }}
                >
                  Skip day
                </button>
                <button
                  type="button"
                  className="btn ghost wk-btn"
                  onClick={onToggleNote}
                  aria-label="Day note"
                  style={{ color: "var(--fg-2)" }}
                >
                  Note {noteExpanded ? "▴" : "▾"}
                </button>
                <button
                  type="button"
                  className={`btn wk-btn ${!locked ? "primary" : ""}`}
                  onClick={onFinish}
                  disabled={locked}
                  aria-label={alreadyComplete === true ? "Completed" : "Finish workout"}
                >
                  {alreadyComplete === true ? (
                    <><CheckCircle size={14} aria-hidden /> Completed</>
                  ) : saved ? (
                    <><CheckCircle size={14} aria-hidden /> Saved</>
                  ) : (
                    "Finish workout"
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── Inner workout body (keyed by dayId for state reset) ──────────────────

function WorkoutBody({
  program,
  day: renderedDay,
  days,
  dayIndex,
  aiModalOpen,
  onAiModalClose,
}: {
  program: ProgramDocument;
  day: ProgramDay;
  days: ProgramDay[];
  dayIndex: number;
  aiModalOpen: boolean;
  onAiModalClose: () => void;
}) {
  const navigate = useNavigate();
  const { saveProgram, commitProgramEdit } = useLocalData();
  const phone = useIsPhone();
  const [historicalDay, setHistoricalDay] = useState<ProgramDay | null>(null);
  const day = historicalDay ?? renderedDay;
  const [editPreview, setEditPreview] = useState<ProgramEditPreview | null>(null);
  const [previewSaving, setPreviewSaving] = useState(false);
  const { context: identityContext } = useExerciseNormalization();

  const [cells, setCells] = useState<CellMap>(() => buildInitialCells(day));
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [dayNote, setDayNote] = useState("");
  const [noteExpanded, setNoteExpanded] = useState(false);
  const [skipMode, setSkipMode] = useState(false);
  const logIdRef = useRef<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [summary, setSummary] = useState<SessionSummaryStats | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [alreadyComplete, setAlreadyComplete] = useState<boolean | undefined>(undefined);
  const saving = useRef(false);
  // "loading" until hydration resolves; "active" = an editable session
  // (today's, or a resumed in-progress one); "viewing" = read-only display of
  // the most recent completed/skipped session from an earlier date.
  // "blocked" = hydration failed, so nothing typed here would be saved.
  const [sessionMode, setSessionMode] = useState<"loading" | "active" | "viewing" | "blocked">("loading");
  const sessionModeRef = useRef(sessionMode);
  sessionModeRef.current = sessionMode;
  const [viewedDate, setViewedDate] = useState<string | null>(null);
  // Entries of the hydrated log that the grid cannot represent, kept by their
  // stored index so the autosave rewrite puts them back exactly where they were.
  const preservedEntriesRef = useRef<{ logId: string; entries: Map<number, unknown> } | null>(null);

  // What the drawer is about, kept separately from the logs it reads.
  //
  // The rows are DERIVED below rather than stored, so a correction saved from
  // inside the drawer regroups the history already on screen without another
  // read of IndexedDB: the identity context is the only thing that changed, and
  // `projectExerciseHistory` is a pure function of logs plus that context.
  const [historyTarget, setHistoryTarget] = useState<{
    exerciseName: string;
    exerciseId: string;
  } | null>(null);
  const [historyData, setHistoryData] = useState<
    "loading" | "error" | { logs: WorkoutLogDocument[]; currentLogId: string | null }
  >("loading");
  const [correctionTarget, setCorrectionTarget] = useState<CorrectionTarget | null>(null);
  const [replaceTarget, setReplaceTarget] = useState<string | null>(null);
  const [editTarget, setEditTarget] = useState<ProgramExercise | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  function openHistoryFor(exerciseName: string, exerciseId: string) {
    setHistoryData("loading");
    setHistoryTarget({ exerciseName, exerciseId });
  }

  useEffect(() => {
    if (!historyTarget) return;
    let cancelled = false;
    logRepo.list().then((logs) => {
      if (!cancelled) setHistoryData({ logs, currentLogId: logIdRef.current });
    }).catch(() => {
      if (!cancelled) setHistoryData("error");
    });
    return () => { cancelled = true; };
  }, [historyTarget]);

  /**
   * The whole movement family's history for the slot the user tapped.
   *
   * Two things this shape buys, both of them spec requirements:
   *
   * 1. **The family, not the version.** Identity is resolved once, the same way
   *    `projectExerciseHistory` resolves each log entry, and `rowsForIdentity`
   *    then returns every row in that identity's family. Grouping is decided in
   *    one place; nothing here re-derives it.
   * 2. **A correction regroups what is on screen.** `identityContext` is a
   *    dependency, so saving a correction from inside the drawer recomputes the
   *    rows from the logs already in memory. What the user logged is untouched:
   *    only `currentVersionLabel` and the grouping move.
   *
   * Catalogue identities span routines. For unlisted exercises the projection
   * can link the same named lift across weekly versions of a routine slot.
   */
  const historyView = useMemo(() => {
    if (!historyTarget || typeof historyData === "string") return null;
    let canonicalExerciseId: string | undefined;
    for (const section of day.sections) {
      for (const group of section.groups) {
        for (const ex of group.exercises) {
          if (ex.id === historyTarget.exerciseId) canonicalExerciseId = ex.canonicalExerciseId;
        }
      }
    }
    const { logs, currentLogId } = historyData;
    const projection = projectExerciseHistory(logs, identityContext, [program]);
    const identity = projection.resolveEntry(program.id, { ...historyTarget, canonicalExerciseId });
    // Omit the active slot's autosave from the timeline. A resumed log can
    // contain other slots that still belong in this movement's history.
    const current = logs.find(log => log.id === currentLogId);
    const rows = rowsForIdentity(projection, identity);
    return {
      rows: current && !current.completedAt && !current.skippedAt
        ? rows.filter(row => row.logId !== current.id || current.entries[row.entryIndex]?.exerciseId !== historyTarget.exerciseId)
        : rows,
      activeVersionKey: versionKeyForIdentity(identity),
      previousSession: previousSessionForVersion(rowsForVersion(projection, identity), logs, currentLogId),
    };
  }, [historyTarget, historyData, day, program, identityContext]);

  // Resolve which session this visit shows and hydrate from it.
  //
  //   1. A log for (program, day, today's local date) → that's today's
  //      session; resume it (locked when already completed/skipped today).
  //   2. Else, the most recent log for the day:
  //        - completed/skipped → read-only view of that historical session,
  //          with the option to start a fresh one;
  //        - in progress (e.g. started last night) → resume it.
  //   3. Else → fresh, empty, editable session.
  useEffect(() => {
    let cancelled = false;
    const today = localDateString();
    (async () => {
      const logs = (await logRepo.listForDay(renderedDay.id)).filter(
        (l) => l.programId === program.id,
      );
      if (cancelled) return;

      // `sessionStamp`, not `performedAt`: a stored timestamp that is not a
      // string threw out of this comparator, and the throw was invisible —
      // `sessionMode` stayed "loading", `saveCells` early-returned for the rest
      // of the visit, and the grid still rendered editable. A whole session was
      // typed into a live-looking screen and never written.
      const sorted = [...logs].sort(
        (a, b) => sessionStamp(b).localeCompare(sessionStamp(a)),
      );
      const todayLog = sorted.find((l) => logLocalDate(l) === today);
      const target = todayLog ?? sorted[0];

      if (!target) {
        setAlreadyComplete(false);
        setSessionMode("active");
        return;
      }

      // A later routine edit can change both the unit and the exercises.
      // Decode stored sets against the same prescription we show on screen.
      const targetDone = !!target.completedAt || !!target.skippedAt;
      const snapshot = targetDone ? target.prescriptionSnapshot : undefined;
      const prescriptions = new Map<string, ProgramExercise>();
      for (const section of (snapshot ?? renderedDay).sections) {
        for (const group of section.groups) {
          for (const ex of group.exercises) prescriptions.set(ex.id, ex);
        }
      }

      // The grid rebuilds `entries` wholesale on every autosave, so an entry it
      // cannot represent is one a rewrite would delete. Those are held aside by
      // stored index and put back verbatim (see `mergePreservedEntries`).
      // `src/lib/storage/appDb.ts:186-195` keeps such logs on purpose, and the
      // plan's v7 ruling keeps `entries: [null]` on purpose.
      const hydrated: CellMap = {};
      const hydratedNotes: Record<string, string> = {};
      const preserved = new Map<number, unknown>();
      const storedEntries: unknown[] = Array.isArray(target.entries) ? target.entries : [];
      storedEntries.forEach((raw, index) => {
        if (!entryIsFullyHydratable(raw)) {
          preserved.set(index, raw);
          return;
        }
        const exercise = prescriptions.get(raw.exerciseId);
        // A swap can leave the old slot in an autosaved session. Hydrating
        // that empty slot creates an extra set with no input on screen.
        if (!exercise && !raw.sets?.length && !target.completedAt && !target.skippedAt) {
          preserved.set(index, raw);
          return;
        }
        hydrated[raw.exerciseId] = hydrateFromLog(raw, exercise?.sets, exercise?.unit);
        // No guard on `notes`: `entryIsFullyHydratable` has already rejected any
        // entry whose notes is not text, so a guard here could never fire.
        // (Mutation-checked: replacing a `readableText` read with `raw.notes`
        // left the whole lane green, which is the signature of dead code.)
        if (raw.notes) hydratedNotes[raw.exerciseId] = raw.notes;
      });
      preservedEntriesRef.current = preserved.size > 0
        ? { logId: target.id, entries: preserved }
        : null;
      setCells((prev) => ({ ...(snapshot ? buildInitialCells(snapshot) : prev), ...hydrated }));
      setNotes((prev) => ({ ...prev, ...hydratedNotes }));
      // An unreadable `dayNote` is left in place rather than pulled into state:
      // `saveCells` falls back to `existing?.dayNote`, so it survives the
      // rewrite, and `dn.trim()` never sees a value it cannot read.
      if (typeof target.dayNote === "string" && target.dayNote) setDayNote(target.dayNote);

      setHistoricalDay(snapshot ?? null);
      if (todayLog) {
        logIdRef.current = todayLog.id;
        setAlreadyComplete(targetDone);
        setSessionMode("active");
      } else if (targetDone) {
        // `logLocalDate` can no longer throw, but it reports "" for a log whose
        // date is unreadable. The banner is the only thing that explains a
        // read-only grid, so it must never render blank.
        setViewedDate(logLocalDate(target) || "an earlier date");
        setAlreadyComplete(true);
        setSessionMode("viewing");
      } else {
        logIdRef.current = target.id;
        setAlreadyComplete(false);
        setSessionMode("active");
      }
    })().catch((e) => {
      console.error("[logRepo] session hydration failed", e);
      // Never leave the grid editable behind a failed hydration. `saveCells`
      // refuses to write unless `sessionMode === "active"`, so staying in
      // "loading" silently discarded everything the user typed. Say so, and
      // stop taking input we are not going to keep.
      if (!cancelled) setSessionMode("blocked");
    });
    return () => { cancelled = true; };
  }, [program.id, renderedDay]);

  async function saveCells(
    { cells: c, notes: n, dayNote: dn }: { cells: CellMap; notes: Record<string, string>; dayNote: string },
    options?: { markCompleted?: boolean; skippedAt?: string; skipReason?: string },
  ) {
    // A read-only historical view (and the pre-hydration window) must never
    // write — autosave flushes fire on unmount for every visited day.
    if (sessionModeRef.current !== "active" || (phone && alreadyComplete)) return;
    const { markCompleted = false, skippedAt, skipReason } = options ?? {};
    const today = localDateString();
    const existing = logIdRef.current
      ? await logRepo.get(logIdRef.current)
      : await logRepo.getForDay(program.id, day.id, today);
    const exerciseNameMap = new Map<string, string>();
    const exerciseCanonicalMap = new Map<string, string | undefined>();
    const exerciseUnitMap = new Map<string, "lb" | "kg">();
    for (const section of day.sections) {
      for (const group of section.groups) {
        for (const ex of group.exercises) {
          exerciseNameMap.set(ex.id, ex.name);
          exerciseCanonicalMap.set(ex.id, ex.canonicalExerciseId);
          exerciseUnitMap.set(ex.id, ex.unit ?? "lb");
        }
      }
    }
    const storedEntries = Array.isArray(existing?.entries) ? existing.entries : [];
    const entries = Object.entries(c).map(([exerciseId, vals]) => {
      const canonicalExerciseId = exerciseCanonicalMap.has(exerciseId) ? exerciseCanonicalMap.get(exerciseId) : storedEntries.find(e => e?.exerciseId === exerciseId)?.canonicalExerciseId;
      const base: {
        exerciseId: string;
        exerciseName?: string;
        canonicalExerciseId?: string;
        sets: ReturnType<typeof serialiseSets>;
      } = {
        exerciseId,
        exerciseName: exerciseNameMap.get(exerciseId) ?? storedEntries.find(e => e?.exerciseId === exerciseId)?.exerciseName,
        sets: serialiseSets(vals, exerciseUnitMap.get(exerciseId) ?? storedEntries.find(e => e?.exerciseId === exerciseId)?.sets?.[0]?.unit ?? "lb"),
      };
      if (canonicalExerciseId) base.canonicalExerciseId = canonicalExerciseId;
      return applyEntryNotes(base, n[exerciseId] ?? "");
    });
    // Don't create a log for a session with nothing in it (merely opening a
    // day page is not a workout). Completing or skipping is always recorded.
    const isEmptySession =
      entries.every((e) => e.sets.length === 0 && !e.notes) && !dn.trim();
    if (!existing && isEmptySession && !markCompleted && !skippedAt) return;
    // Deterministic id: concurrent first-saves of the same (program, day,
    // local date) converge on one record instead of minting duplicates.
    logIdRef.current = existing?.id ?? logIdRef.current ?? sessionLogId(program.id, day.id, today);
    const shouldComplete = markCompleted || !!skippedAt;
    // Anything hydration could not read goes back exactly where it was, so a
    // rewrite of this log never deletes stored work we merely cannot render.
    const preserved = preservedEntriesRef.current;
    const mergedEntries = preserved && preserved.logId === logIdRef.current
      ? mergePreservedEntries(entries, preserved.entries)
      : entries;
    // Anything a rewrite of this record would otherwise destroy, kept verbatim.
    const unreadableEntries = parkedUnreadableEntries(existing);
    await logRepo.save({
      id: logIdRef.current,
      programId: program.id,
      dayId: day.id,
      performedAt: existing?.performedAt ?? new Date().toISOString(),
      // `|| today`: `logLocalDate` reports "" for a log whose stored date is
      // unreadable, and an empty `performedDate` would stop `getForDay` ever
      // matching this session again and mint a duplicate on the next visit.
      // `performedAt` above still carries the original value verbatim.
      performedDate: (existing && logLocalDate(existing)) || today,
      completedAt: shouldComplete ? new Date().toISOString() : existing?.completedAt,
      ...((shouldComplete || existing?.prescriptionSnapshot) ? { prescriptionSnapshot: existing?.prescriptionSnapshot ?? day } : {}),
      skippedAt: skippedAt ?? existing?.skippedAt,
      skipReason: skipReason ?? existing?.skipReason,
      dayNote: dn || existing?.dayNote || undefined,
      entries: mergedEntries,
      // Spread, not `unreadableEntries: undefined`: writing the key with an
      // undefined value would add it to every healthy log for no reason.
      ...(unreadableEntries !== undefined ? { unreadableEntries } : {}),
    });
  }

  const autoSavePayload = useMemo(() => ({ cells, notes, dayNote }), [cells, notes, dayNote]);
  const { status: autoSaveStatus, flush, runExclusive } = useDebouncedAutoSave(autoSavePayload, saveCells, 1500);

  useEffect(() => {
    return () => { void flush(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function navigateToDay(idx: number) {
    navigate(`/programs/${program.id}/days/${days[idx].id}`);
  }

  // After finishing/skipping, go to the next incomplete day (not index + 1,
  // which re-suggests already-done days when training out of order).
  async function navigateToNextIncompleteDay() {
    let idx = (dayIndex + 1) % days.length;
    try {
      const logs = await logRepo.listForProgram(program.id);
      const next = resolveNextDay(days, logs, localDateString());
      const nextIdx = next ? days.findIndex((d) => d.id === next.id) : -1;
      if (nextIdx !== -1) idx = nextIdx;
    } catch (e) {
      console.error("[navigateToNextIncompleteDay] log fetch failed", e);
    }
    navigateToDay(idx);
  }

  async function finishWorkout() {
    if (saving.current) return;
    const stats = computeSessionSummary(cells);
    // Finishing locks the day and can't be reopened — always confirm first.
    if (!confirmFinish) {
      setConfirmFinish(true);
      return;
    }
    saving.current = true;
    setSaveError(null);
    try {
      await runExclusive(() => saveCells({ cells, notes, dayNote }, { markCompleted: true }));
      await trackWorkoutEvent({
        type: "workout_saved",
        programId: program.id,
        dayId: day.id,
        performedAt: new Date().toISOString(),
        exerciseCount: Object.keys(cells).length,
        totalSets: stats.setsTotal,
        completedSets: stats.setsDone,
      });
      setSaved(true);
      setConfirmFinish(false);
      // Show the closing readout instead of silently jumping to the next day.
      setSummary(stats);
    } catch (e) {
      console.error("[finishWorkout] save failed", e);
      setSaveError("Failed to save workout. Please try again.");
    } finally {
      saving.current = false;
    }
  }

  async function handleSkip(reason: string) {
    try {
      // Run on the autosave queue so a pending/racing autosave can't land
      // after (and erase) the skip.
      await runExclusive(() =>
        saveCells(
          { cells, notes, dayNote },
          { skippedAt: new Date().toISOString(), skipReason: reason || undefined },
        ),
      );
      setSkipMode(false);
      await navigateToNextIncompleteDay();
    } catch (e) {
      console.error("[handleSkip] save failed", e);
    }
  }

  // Leave the read-only historical view and begin a fresh session for today.
  function startNewSession() {
    logIdRef.current = null;
    setHistoricalDay(null);
    setCells(buildInitialCells(renderedDay));
    setNotes({});
    setDayNote("");
    setViewedDate(null);
    setAlreadyComplete(false);
    setSessionMode("active");
  }

  const handleCellChange = useCallback((exId: string, i: number, v: string) => {
    setCells((prev) => updateCell(prev, exId, i, v));
  }, []);

  const mobile = useMobileLogging(day, cells, sessionMode === "active" && !alreadyComplete && !saved, handleCellChange);
  const lockedOnPhone = phone && (saved || alreadyComplete !== false);
  const historyId = historyTarget?.exerciseId;
  const draftOpen = historyId && mobile?.draftFor(historyId);
  const nextEmpty = historyId ? cells[historyId]?.indexOf("") ?? -1 : -1;

  const handleAddSet = useCallback((exId: string) => {
    setCells((prev) => addSet(prev, exId));
  }, []);

  const handleNoteChange = useCallback((exId: string, v: string) => {
    setNotes((prev) => ({ ...prev, [exId]: v }));
  }, []);

  const handleReplaceExercise = useCallback((exId: string) => setReplaceTarget(exId), []);

  const handleEditExercise = useCallback((ex: ProgramExercise) => setEditTarget(ex), []);

  function exerciseFieldEdit(exerciseId: string, patch: Partial<ProgramExercise>): ProgramEdit {
    const current = renderedDay.sections.flatMap(s => s.groups.flatMap(g => g.exercises)).find(e => e.id === exerciseId);
    const fields: ExerciseFields = {};
    for (const key of Object.keys(patch) as (keyof ExerciseFields)[]) {
      if (JSON.stringify(current?.[key]) !== JSON.stringify(patch[key])) {
        (fields as Record<string, unknown>)[key] = patch[key] ?? null;
      }
    }
    return { kind: "exercise-fields", dayId: day.id, exerciseId, fields };
  }

  async function buildEditPreview(edit: ProgramEdit, scope: EditScope = "occurrence", includeExceptionDayIds: string[] = []) {
    const fresh = await programRepo.get(program.id);
    if (!fresh) throw new Error("Program no longer exists");
    const logs = await logRepo.listForProgram(program.id);
    return previewProgramEdit(fresh, edit, { scope, logs, includeExceptionDayIds });
  }

  async function commitPreview(preview: ProgramEditPreview) {
    await flush();
    return runExclusive(async () => {
      // A queue write of the current cells also propagates any autosave error.
      await saveCells({cells, notes, dayNote});
      const result = commitProgramEdit ? await commitProgramEdit(preview) : await commitReviewedEdit(preview);
      if (result.status === "stale") {
        setEditPreview(result.preview);
        setEditError("The routine or completion state changed. Review the updated preview.");
        return false;
      }
      if (!commitProgramEdit) await saveProgram(result.program);
      const updatedDay = getRenderableDays(result.program).find(d => d.id === day.id)!;
      setCells(previous => preserveEditedSession(day, updatedDay, previous, []).cells);
      setEditPreview(null);
      setEditTarget(null);
      return true;
    });
  }

  async function applyExercisePatch(exerciseId: string, patch: Partial<ProgramExercise>, _reason: string) {
    const preview = await buildEditPreview(exerciseFieldEdit(exerciseId, patch));
    await commitPreview(preview);
  }

  async function applyExerciseEdit(patch: Partial<ProgramExercise>) {
    if (!editTarget) return;
    setEditError(null);
    try {
      setEditPreview(await buildEditPreview(exerciseFieldEdit(editTarget.id, patch)));
    } catch {
      setEditError("Failed to prepare changes. Please try again.");
    }
  }

  async function changePreviewScope(scope: EditScope, included = editPreview?.context.includeExceptionDayIds ?? []) {
    if (!editPreview) return;
    try { setEditPreview(await buildEditPreview(editPreview.edit, scope, included)); }
    catch { setEditError("Failed to prepare changes. Please try again."); }
  }

  async function applyReviewedEdit() {
    if (!editPreview || previewSaving) return;
    setPreviewSaving(true); setEditError(null);
    try { await commitPreview(editPreview); }
    catch { setEditError("Failed to save. Please try again."); }
    finally { setPreviewSaving(false); }
  }

  async function handleToggleUnit(ex: ProgramExercise) {
    // unit is only ever stamped for kg; absent means lb (see ProgramExercise).
    const next = (ex.unit ?? "lb") === "lb" ? ("kg" as const) : undefined;
    try {
      await applyExercisePatch(ex.id, { unit: next }, "Unit toggled from workout");
    } catch (e) {
      console.error("[handleToggleUnit] save failed", e);
      setSaveError("Failed to save unit change. Please try again.");
    }
  }

  async function handleApplyReplacement(replacement: ProgramDay, warnings?: ImportWarning[]) {
    await flush();
    const stored = storePendingDiff(program.id, renderedDay, replacement, "occurrence", undefined, undefined, warnings);
    if (!stored) {
      alert("Unable to store changes temporarily. Please try again or check your browser settings.");
      return;
    }
    onAiModalClose();
    navigate(`/programs/${program.id}/diff`);
  }

  async function handleReplaceConfirm(item: ExerciseCatalogItem, keepLoad = true) {
    if (!replaceTarget) return;
    const newDay = swapExercise(renderedDay, replaceTarget, item, keepLoad);
    setReplaceTarget(null);
    await handleApplyReplacement(newDay);
  }

  return (
    <div className="wk-body" style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      {/* Historical session banner */}
      {sessionMode === "viewing" && viewedDate && (
        <div role="status" className="wk-notice">
          <span>Viewing completed session from {viewedDate}</span>
          <button
            type="button"
            className="btn wk-btn"
            onClick={startNewSession}
            style={{ whiteSpace: "nowrap" }}
          >
            Start new session
          </button>
        </div>
      )}

      {/* Hydration failed: nothing typed here would be saved, so say so. */}
      {sessionMode === "blocked" && (
        <p role="alert" className="wk-notice">
          This day&rsquo;s saved sessions could not be loaded, so logging is off
          until it reads. Your stored workouts are untouched — reload to retry.
        </p>
      )}

      <MobileWorkout.Provider value={mobile}>
        {day.sections.map((section) => (
          <SectionCard
            key={section.id}
            section={section}
            cells={cells}
            notes={notes}
            readOnly={sessionMode === "viewing" || sessionMode === "blocked" || lockedOnPhone}
            onCellChange={mobile?.log ?? handleCellChange}
            onAddSet={handleAddSet}
            onOpenHistory={openHistoryFor}
            onReplaceExercise={handleReplaceExercise}
            onEdit={handleEditExercise}
            onNoteChange={handleNoteChange}
            onToggleUnit={(ex) => void handleToggleUnit(ex)}
          />
        ))}

        <WorkoutBottomBar
          cells={cells}
          onFinish={finishWorkout}
          saved={saved}
          autoSaveStatus={autoSaveStatus}
          onRetrySave={() => void flush()}
          dayNote={dayNote}
          onDayNoteChange={setDayNote}
          noteExpanded={noteExpanded}
          onToggleNote={() => setNoteExpanded((v) => !v)}
          skipMode={skipMode}
          onSkipDay={() => setSkipMode(true)}
          onSkipConfirm={handleSkip}
          onSkipCancel={() => setSkipMode(false)}
          confirmFinish={confirmFinish}
          onCancelConfirm={() => setConfirmFinish(false)}
          alreadyComplete={phone && saved ? true : alreadyComplete}
        />
      </MobileWorkout.Provider>

      {summary && (
        <SessionSummary
          program={program}
          dayTitle={day.title}
          stats={summary}
          logId={logIdRef.current}
          onNext={() => { setSummary(null); void navigateToNextIncompleteDay(); }}
          onReview={() => setSummary(null)}
        />
      )}

      {saveError && (
        <p role="alert" className="wk-error">
          {saveError}
        </p>
      )}

      {historyTarget && (
        <HistoryDrawer
          exerciseName={historyTarget.exerciseName}
          rows={historyView?.rows ?? []}
          activeVersionKey={historyView?.activeVersionKey}
          previousSession={historyView?.previousSession}
          onReuse={mobile && historyId && nextEmpty >= 0 && !draftOpen ? (set) => {
            mobile.edit(historyId, draftForSet(set));
            setHistoryTarget(null);
          } : undefined}
          reuseHint={mobile && nextEmpty >= 0 ? draftOpen
            ? "Finish or cancel the open set before reusing another."
            : `Tap a set to edit it as set ${nextEmpty + 1}.` : undefined}
          status={typeof historyData === "string" ? historyData : "ready"}
          onRetry={() => openHistoryFor(historyTarget.exerciseName, historyTarget.exerciseId)}
          onCorrect={setCorrectionTarget}
          onCloseCorrection={() => setCorrectionTarget(null)}
          correction={correctionTarget && (
            <ExerciseCorrectionSheet target={correctionTarget} onClose={() => setCorrectionTarget(null)} />
          )}
          onClose={() => { setCorrectionTarget(null); setHistoryTarget(null); }}
        />
      )}
      {replaceTarget && (
        <ExerciseReplaceSheet
          exercise={groupFor(day, replaceTarget)?.exercises.find(ex => ex.id === replaceTarget)}
          currentLogId={logIdRef.current}
          hasLoggedWork={!alreadyComplete && !!(cells[replaceTarget]?.some(v => v.trim()) || notes[replaceTarget]?.trim())}
          onSelect={handleReplaceConfirm}
          onClose={() => setReplaceTarget(null)}
        />
      )}
      {editTarget && !editPreview && (
        <ExerciseEditSheet
          exercise={editTarget}
          onSave={applyExerciseEdit}
          onClose={() => { setEditTarget(null); setEditError(null); }}
          error={editError}
        />
      )}

      {editPreview && (
        <div role="dialog" aria-modal="true" aria-label="Review prescription edit" className="panel stack" style={{position:"fixed",inset:"10% 12px",zIndex:60,overflowY:"auto",background:"var(--bg-1)",padding:16}}>
          <h2>Review prescription edit</h2>
          <EditScopeControl scope={editPreview.context.scope} title={day.title} dayNumber={day.dayNumber} disabled={previewSaving} onChange={scope => void changePreviewScope(scope)} />
          <EditImpactPreview preview={editPreview} includeExceptionDayIds={editPreview.context.includeExceptionDayIds} onIncludeExceptionDayIdsChange={ids => void changePreviewScope(editPreview.context.scope, ids)} />
          {editError && <p role="alert">{editError}</p>}
          <button className="button" type="button" disabled={previewSaving} onClick={() => void applyReviewedEdit()}>Apply reviewed edit</button>
          <button className="button secondary" type="button" disabled={previewSaving} onClick={() => {setEditPreview(null);setEditError(null);}}>Back to editing</button>
        </div>
      )}

      {aiModalOpen && (
        <ModifyAiModal
          currentDay={renderedDay}
          programId={program.id}
          onApply={handleApplyReplacement}
          onClose={onAiModalClose}
        />
      )}
    </div>
  );
}

// ─── Public component ──────────────────────────────────────────────────────

export function WorkoutDayClient() {
  const { id: programId, dayId } = useParams<{ id: string; dayId: string }>();
  const navigate = useNavigate();
  const { programs, loading } = useLocalData();
  const [aiModalOpen, setAiModalOpen] = useState(false);

  const program = programs.find((p) => p.id === programId);
  const days = program ? getRenderableDays(program) : [];
  const dayIndex = days.findIndex((d) => d.id === dayId);
  const day = dayIndex >= 0 ? days[dayIndex] : undefined;

  // Distinguish "still loading" from "genuinely not here" — a bad URL should
  // not sit on an eternal "Loading…".
  if (loading) {
    return (
      <p className="wk wk-meta">
        Loading…
      </p>
    );
  }

  if (!program || !day) {
    return (
      <div className="wk" style={{ padding: "24px 0", display: "flex", flexDirection: "column", gap: 8 }}>
        <p style={{ color: "var(--fg-2)", fontSize: 14, margin: 0 }}>
          {program ? "That day isn't part of this routine." : "That routine no longer exists."}
        </p>
        <Link
          to="/programs"
          className="wk-back"
          style={{ color: "var(--accent)", fontSize: 14 }}
        >
          ← Back to Routines
        </Link>
      </div>
    );
  }

  const exerciseCount = day.sections.reduce(
    (count, section) => count + section.groups.reduce((n, group) => n + group.exercises.length, 0), 0,
  );

  return (
    <div className="wk" style={{ display: "flex", flexDirection: "column", gap: 0 }}>
      {/* Header */}
      <div className="wk-head">
        {/* Back link + prev/next nav */}
        <div className="wk-head-nav">
          <Link to={`/programs/${program.id}`} className="wk-back">
            ← Routines
          </Link>
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className="btn ghost wk-tool"
            aria-label="Previous day"
            disabled={dayIndex === 0}
            onClick={() => navigate(`/programs/${program.id}/days/${days[dayIndex - 1].id}`)}
          >
            <ChevronLeft size={16} aria-hidden />
          </button>
          <span className="wk-daypos">
            Day {dayIndex + 1} of {days.length}
          </span>
          <button
            type="button"
            className="btn ghost wk-tool"
            aria-label="Next day"
            disabled={dayIndex === days.length - 1}
            onClick={() => navigate(`/programs/${program.id}/days/${days[dayIndex + 1].id}`)}
          >
            <ChevronRight size={16} aria-hidden />
          </button>
        </div>

        <div className="wk-head-title">
          <h1 className="wk-title">{day.title}</h1>
          <button
            type="button"
            className="btn ghost wk-tool"
            onClick={() => setAiModalOpen(true)}
            aria-label="Modify with AI"
            title="Modify this day with an external LLM"
          >
            <Sparkles size={14} aria-hidden />
            <span>Modify</span>
          </button>
        </div>
        <div className="wk-head-sub">
          <p>
            {day.sections.length} {day.sections.length === 1 ? "section" : "sections"} ·{" "}
            {exerciseCount} {exerciseCount === 1 ? "exercise" : "exercises"}
          </p>
          <details className="disclosure wk-options">
            <summary>Session options</summary>
            <div className="wk-options-body">
            <BodyweightWidget />
          <details className="disclosure wk-guide">
            <summary>Format guide</summary>
            <div className="wk-guide-body">
              {[
                ["70x8", "weight x reps (done)"],
                ["+70x8", "personal record"],
                ["bwx15", "bodyweight"],
                ["70x8!", "failed / missed rep"],
                ["skip", "skipped set"],
                ["pain", "pain noted"],
              ].map(([ex, desc]) => (
                <span key={ex}>
                  <code>{ex}</code>
                  <span>{desc}</span>
                </span>
              ))}
            </div>
          </details>
            </div>
          </details>
        </div>
      </div>

      {/* Workout body — keyed by dayId so state resets on navigation */}
      <WorkoutBody
        key={day.id}
        program={program}
        day={day}
        days={days}
        dayIndex={dayIndex}
        aiModalOpen={aiModalOpen}
        onAiModalClose={() => setAiModalOpen(false)}
      />
    </div>
  );
}
