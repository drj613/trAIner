"use client";

import { useId, useState } from "react";
import { ArrowUpRight, ChevronDown, ChartNoAxesColumn, Sparkles } from "lucide-react";
import { buildRoutineReview, type RoutineReview } from "@/lib/analysis/routineReview";
import { weeklyContributions } from "@/lib/analysis/volume";
import { SESSION_LIMITS } from "@/lib/analysis/thresholds";
import type { DisplayAnalysis, SessionDisplay } from "@/lib/analysis/types";
import { TRAINING_GOALS, type ProgramDay, type TrainingGoal } from "@/lib/programs/types";
import { GOAL_LABELS } from "@/lib/programs/routineMeta";
import "./routine-analysis.css";

type Props = {
  analysis: DisplayAnalysis;
  goal: TrainingGoal;
  currentWeek?: number;
  days?: ProgramDay[];
  onViewWorkout?: (dayId: string) => void;
  onGoalChange: (goal: TrainingGoal) => void;
  onOpenPrompt: () => void;
};

function Volume({ review, days, currentWeek }: { review: RoutineReview } & Pick<Props, "days" | "currentWeek">) {
  const [selected, setSelected] = useState(currentWeek);
  const week = review.weeks.find(w => w.number === selected) ?? review.weeks[0];
  const contributions = days && week ? weeklyContributions(days, week.number) : [];
  const groupName = useId();
  return <>
    <p>Median weighted sets per week. Each primary muscle gets one set, secondary gets half and incidental gets a quarter. Full-body tags get half credit. Warmups and practice are excluded unless marked as working sets.</p>
    {review.unmapped.length > 0 && <p className="ra-caution">
      Missing or unclear primary tags on {review.unmapped.join(", ")}. Muscle totals may be low.
    </p>}
    {review.trained.length > 0 && <>
      <div className="ra-volume-row ra-caption"><span>Muscle</span><span>Sets</span><span>Reference</span></div>
      {review.trained.map(m => {
        const lifts = contributions.filter(c => c.credit.has(m.muscle));
        const total = lifts.reduce((sum, lift) => sum + (lift.credit.get(m.muscle) ?? 0), 0);
        return <details key={m.group} name={groupName} className="ra-muscle">
          <summary className="ra-volume-row">
            <strong><ChevronDown size={14} aria-hidden /> {m.group}</strong>
            <b>{m.sets}</b>
            <span>{m.mev}–{m.mavHi}</span>
            {m.status !== "green" && <small className="ra-caution">
              {m.sets < m.mev ? "Below range" : m.sets > m.mrv ? `Above upper limit of ${m.mrv}` : "Above range"}
            </small>}
          </summary>
          <div className="ra-sources">
            {days && week && <>
              <label className="ra-control">
                Counted exercises
                <select className="input" value={week.number} onChange={e => setSelected(Number(e.target.value))}>
                  {review.weeks.map(w => <option key={w.number} value={w.number}>Week {w.number}</option>)}
                </select>
              </label>
              {lifts.map((lift, index) => <div className="ra-pair" key={index}>
                <span>{lift.name}</span><b>{lift.credit.get(m.muscle)}</b>
              </div>)}
              <div className="ra-pair"><strong>Week {week.number} total</strong><b>{total}</b></div>
            </>}
            <small>Weekly reference · minimum {m.mev}, productive range {m.mavLo}–{m.mavHi}, upper limit {m.mrv}</small>
          </div>
        </details>;
      })}
      <p className="ra-caption">The scoring range runs from the minimum effective volume to the top of the productive range. It’s a general guide. A focus muscle can sit outside it.</p>
    </>}
  </>;
}

function Balance({ analysis }: Pick<Props, "analysis">) {
  return <>
    <p>Ratios compare working sets across the whole plan. Push and pull use matched catalog movements. The others use primary muscle tags.</p>
    {analysis.ratios.map(r => {
      const [first] = r.label.split(" : ");
      const missing = r.value === "—";
      const onlyFirst = r.value.startsWith("∞");
      return (
        <div key={r.id} className="ra-pair">
          <span><strong>{r.label}</strong><small>Reference {r.target}</small></span>
          <span>{missing ? "No matches" : onlyFirst ? `${first} only` : r.value}
            {!missing && !onlyFirst && r.emphasis && <small>{r.emphasis} emphasis</small>}
          </span>
        </div>
      );
    })}
  </>;
}

function Coverage({ analysis }: Pick<Props, "analysis">) {
  const { covered, missing } = analysis.patterns;
  const trained = analysis.muscles.filter(m => m.sets > 0);
  const other = analysis.muscles.filter(m => !m.sets);
  const patternList = (list: string[]) => list.map(s => s.replace(/_/g, " ")).join(", ");
  return <>
    <strong>Movement patterns</strong>
    {missing.length > 0 && <p>Undetected · {patternList(missing)}</p>}
    {covered.length > 0 && <p>Detected · {patternList(covered)}</p>}
    <p className="ra-caption">Patterns are inferred from exercise matches and muscle tags.</p>
    <strong>Trained — {trained.length} muscle groups</strong>
    {!!trained.length && <p>{trained.map(m => m.group).join(", ")}</p>}
    {!!other.length && <p>Zero median weekly sets · {other.map(m => m.group).join(", ")}</p>}
  </>;
}

function WorkoutLink({ session, onViewWorkout }: { session: SessionDisplay } & Pick<Props, "onViewWorkout">) {
  const name = `Week ${session.weekNumber} · ${session.day}`;
  return onViewWorkout
    ? <button type="button" className="ra-link" onClick={() => onViewWorkout(session.dayId)}>
        {name} <ArrowUpRight size={16} aria-hidden />
      </button>
    : <strong>{name}</strong>;
}

function Sessions({ review, currentWeek, onViewWorkout }: { review: RoutineReview } & Pick<Props, "currentWeek" | "onViewWorkout">) {
  const [selected, setSelected] = useState(currentWeek);
  const week = review.weeks.find(w => w.number === selected) ?? review.weeks[0];
  if (!week) return <p>No workouts to review.</p>;
  return <>
    {review.weeks.length > 1 && <label className="ra-control">
      Workout week
      <select className="input" value={week.number} onChange={e => setSelected(Number(e.target.value))}>
        {review.weeks.map(w => <option key={w.number} value={w.number}>Week {w.number}</option>)}
      </select>
    </label>}
    {week.sessions.map(s => (
      <div key={s.dayId} className="ra-workout">
        <WorkoutLink session={s} onViewWorkout={onViewWorkout} />
        <p><strong>{s.workingSets} working sets</strong> of {s.sets} total · {s.exercises} exercises</p>
        <small>Rough estimate · {s.durationMin} min</small>
        {s.directSets.filter(d => d.sets > SESSION_LIMITS.setsPerMuscle.greenMax).map(d =>
          <small key={d.group} className="ra-caution">{d.group} · {d.sets} direct sets in one day</small>
        )}
      </div>
    ))}
    <p className="ra-caption">The grade checks exercise count, working sets, direct sets per muscle and estimated time. Time assumes 3 minutes per set plus 10 minutes, including warmups. Short drills and supersets can inflate it.</p>
  </>;
}

function WeekLoads({ review, analysis }: { review: RoutineReview } & Pick<Props, "analysis">) {
  const max = Math.max(1, ...review.weeks.map(w => w.sets));
  return <>
    <strong>Planned working sets</strong>
    {review.weeks.map(w => (
      <div key={w.number} className="ra-week">
        <span>Week {w.number}</span>
        <span aria-hidden className="ra-track"><span style={{ width: `${100 * w.sets / max}%` }} /></span>
        <b>{w.sets}</b>
      </div>
    ))}
    {review.weeks.length > 1 && <p>{analysis.dimensions.find(d => d.id === "periodization")?.note}. The check compares the final week with the highest weekly total and looks for a drop of at least 30%.</p>}
    <p className="ra-caption">A set count can stay flat as reps, weight or effort change. Check the progression rules for those changes.</p>
  </>;
}

function Breakdown({ review, analysis, days, currentWeek, onViewWorkout }: { review: RoutineReview } & Pick<Props, "analysis" | "days" | "currentWeek" | "onViewWorkout">) {
  const [open, setOpen] = useState<string>();
  const { covered, missing } = analysis.patterns;
  const emphasis = analysis.ratios.find(r => r.verdict === "bad");
  const balanceNote = emphasis?.value.startsWith("∞")
    ? `No matching ${emphasis.label.split(" : ")[1].toLowerCase()} sets`
    : emphasis ? `${emphasis.label} · ${emphasis.value}` : undefined;
  const rows = [
    { id: "structure", label: "Workouts", note: `${review.perWorkout} working sets per workout`, panel: <Sessions {...{ review, currentWeek, onViewWorkout }} /> },
    { id: "volume", label: "Muscle volume", note: review.unmapped.length ? "Some primary tags are unclear" : undefined, panel: <Volume {...{ review, days, currentWeek }} /> },
    { id: "periodization", label: "Week by week", note: review.weeklyNote, panel: <WeekLoads {...{ review, analysis }} /> },
    { id: "balance", label: "Balance", note: balanceNote, panel: <Balance analysis={analysis} /> },
    { id: "coverage", label: "Coverage", note: `${covered.length} of ${covered.length + missing.length} movement patterns`, panel: <Coverage analysis={analysis} /> },
  ];
  return rows.map(row => {
    const dim = analysis.dimensions.find(d => d.id === row.id);
    const active = open === row.id;
    return <div className="ra-section" key={row.id}>
      <button type="button" className="ra-row" aria-expanded={active} onClick={() => setOpen(active ? undefined : row.id)}>
        <span><strong>{row.label}</strong><small>{row.note ?? dim?.note}</small></span>
        {dim && (dim.graded ? <b>{dim.score}/100</b> : <small>Reference</small>)}
        <ChevronDown size={16} aria-hidden />
      </button>
      {active && <div className="ra-panel">{row.panel}</div>}
    </div>;
  });
}

export function RoutineAnalysisCard({ analysis, goal, days, currentWeek, onViewWorkout, onGoalChange, onOpenPrompt }: Props) {
  const [expanded, setExpanded] = useState(false);
  const summaryId = useId();
  const gradeId = useId();
  const review = buildRoutineReview(analysis, currentWeek);
  const { takeaway, trained } = review;
  const { overall, goalScope } = analysis;
  const top = goalScope.gradedDimensions.includes("volume") && trained.length > 0;
  const goalNote = analysis.warnings.find(w => w.area === "goal");
  return (
    <div className="routine-analysis">
      <button type="button" className="ra-toggle" aria-expanded={expanded} aria-describedby={`${gradeId} ${summaryId}`}
        aria-label={expanded ? "Hide analysis" : "View analysis"} onClick={() => setExpanded(!expanded)}>
        <span className="ra-title">
          <ChartNoAxesColumn size={18} aria-hidden />
          <strong>Analysis{goalScope.partial && <small> · partial</small>}</strong>
          <span id={gradeId} className="ra-score"><b>{overall.grade}</b> <span>{overall.score}/100</span></span>
          <ChevronDown size={17} aria-hidden />
        </span>
        <span id={summaryId} className="ra-summary">
          {top ? <>
            <small>Most work · weighted sets per week</small>
            <span>{trained.slice(0, 2).map(m => <span key={m.group}>{m.group} <b>{m.sets}</b></span>)}</span>
          </> : <span>{review.weeks.length ? `${review.perWorkout} working sets per workout` : "No workouts yet"}</span>}
        </span>
      </button>
      {expanded && <>
        <div className="ra-takeaway">
          <strong>{takeaway.title}</strong>
          <p>{takeaway.detail}</p>
          {takeaway.session && <WorkoutLink session={takeaway.session} onViewWorkout={onViewWorkout} />}
        </div>
        <Breakdown {...{ review, analysis, days, currentWeek, onViewWorkout }} />
        <div className="ra-footer">
          <label className="ra-control">
            Routine goal
            <select aria-label="Routine goal" className="input" value={goal} onChange={e => onGoalChange(e.target.value as TrainingGoal)}>
              {TRAINING_GOALS.map(g => <option key={g} value={g}>{GOAL_LABELS[g]}</option>)}
            </select>
          </label>
          <p className="ra-caption">{goalScope.partial
            ? `Graded on ${analysis.dimensions.filter(d => d.graded).map(d => d.id === "structure" ? "Workouts" : d.label).join(" + ")}. The rest is for reference.`
            : "Plan grade calibrated for general & hypertrophy training. Logged performance doesn’t affect it."}</p>
          {goalNote && <p>{goalNote.msg}</p>}
          <button type="button" className="button secondary" onClick={onOpenPrompt}>
            <Sparkles size={15} aria-hidden /> AI prompt
          </button>
        </div>
      </>}
    </div>
  );
}
