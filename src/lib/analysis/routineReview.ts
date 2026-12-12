import { SESSION_LIMITS } from "./thresholds";
import type { DisplayAnalysis, MuscleDisplay, SessionDisplay } from "./types";

type Week = { number: number; sessions: SessionDisplay[]; sets: number };
type Takeaway = { title: string; detail: string; session?: SessionDisplay };

export function range(values: number[]) {
  if (!values.length) return "—";
  const min = Math.min(...values);
  const max = Math.max(...values);
  return min === max ? String(min) : `${min}–${max}`;
}

function groupWeeks(sessions: SessionDisplay[]) {
  const weeks = new Map<number, Week>();
  for (const session of sessions) {
    const number = session.weekNumber;
    const week = weeks.get(number) ?? { number, sessions: [], sets: 0 };
    week.sessions.push(session);
    week.sets += session.workingSets;
    weeks.set(number, week);
  }
  return [...weeks.values()].sort((a, b) => a.number - b.number);
}

function takeaway(analysis: DisplayAnalysis, weeks: Week[], trained: MuscleDisplay[], unmapped: string[], currentWeek: number): Takeaway {
  const { sessions, goalScope, warnings } = analysis;
  const graded = new Set(goalScope.gradedDimensions);
  // With repeated peak days, point to the next one from the selected week.
  const ordered = [...weeks.filter(w => w.number >= currentWeek), ...weeks.filter(w => w.number < currentWeek)];
  const busiest = ordered.flatMap(w => w.sessions).reduce<SessionDisplay | undefined>((top, s) =>
    !top || s.workingSets > top.workingSets ? s : top, undefined);
  if (!busiest?.workingSets) {
    return {
      title: "No working sets found",
      detail: "Check which exercises count toward volume before using the grade. Practice and warmups usually sit outside it.",
    };
  }

  const limit = SESSION_LIMITS.totalSets.greenMax;
  if (graded.has("session") && busiest.workingSets > limit) {
    const over = sessions.filter(s => s.workingSets > limit).length;
    const lighter = weeks.find(w => w.number === busiest.weekNumber)?.sessions
      .some(s => s.workingSets < limit);
    return {
      title: sessions.length === 1 ? `${busiest.workingSets} working sets in one workout`
        : `${over} of ${sessions.length} workouts over ${limit} working sets`,
      detail: `${sessions.length > 1 ? `The busiest has ${busiest.workingSets}. ` : ""}If time is tight, ${lighter
        ? "move an accessory to a lighter day that week."
        : "review the last accessory or superset first."}`,
      session: busiest,
    };
  }

  if (graded.has("volume") && unmapped.length) {
    return {
      title: "Some muscle totals are incomplete",
      detail: `Check the primary muscle tags for ${unmapped[0]}${unmapped.length > 1 ? ` and ${unmapped.length - 1} more` : ""}. Their working sets still count toward the workout.`,
    };
  }
  if (graded.has("volume")) {
    const high = trained.find(m => m.sets > m.mrv);
    if (high) return {
      title: `${high.group} above the weekly reference`,
      detail: `${high.sets} weighted sets vs an upper limit of ${high.mrv}. Check overlapping exercises before adding more direct work.`,
    };
  }
  if (graded.has("balance")) {
    const imbalance = analysis.ratios.find(r => r.verdict === "bad");
    if (imbalance) {
      const [first, second] = imbalance.label.toLowerCase().split(" : ");
      return {
        title: `More ${first} than ${second} work`,
        detail: `If that emphasis is unintentional, review the ${second} exercises in your plan. Balance shows the ratio across all weeks.`,
      };
    }
  }
  if (graded.has("periodization") && weeks.length > 1 && warnings.some(w => w.area === "periodization")) {
    return weeks.every(w => w.sets === weeks[0].sets)
      ? { title: `${weeks[0].sets} working sets every week`, detail: "Check how reps or load change across the block. Set counts alone can miss progression." }
      : { title: "Check the final week", detail: "The plan shows no clear drop in work at the end. Check whether the last week eases load or effort instead." };
  }
  const total = analysis.patterns.covered.length + analysis.patterns.missing.length;
  if (graded.has("balance") && total && !analysis.patterns.missing.length) {
    return { title: `All ${total} movement patterns covered`, detail: "The plan includes horizontal and vertical pushes and pulls, a squat and a hip hinge." };
  }
  return {
    title: `${busiest.workingSets} working sets in the busiest workout`,
    detail: "Use this day to check whether the plan fits your available time.",
    session: busiest,
  };
}

export function buildRoutineReview(analysis: DisplayAnalysis, currentWeek = 1) {
  const weeks = groupWeeks(analysis.sessions);
  const trained = analysis.muscles.filter(m => m.sets > 0).sort((a, b) => b.sets - a.sets);
  const unmapped = [...new Set(analysis.sessions.flatMap(s => s.unmappedExercises))];
  const perWorkout = range(analysis.sessions.map(s => s.workingSets));
  const perWeek = range(weeks.map(w => w.sets));
  const current = weeks.find(w => w.number === currentWeek);
  const previous = weeks.find(w => w.number === currentWeek - 1);
  const weeklyNote = current && previous
    ? `Week ${currentWeek} · ${current.sets} sets (${current.sets > previous.sets ? "+" : ""}${current.sets - previous.sets} vs W${previous.number})`
    : `${perWeek} working sets per week`;
  return {
    weeks, trained, unmapped, perWorkout, perWeek, weeklyNote,
    takeaway: takeaway(analysis, weeks, trained, unmapped, currentWeek),
  };
}

export type RoutineReview = ReturnType<typeof buildRoutineReview>;
