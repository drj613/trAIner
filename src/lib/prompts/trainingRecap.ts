import type { ExerciseIdentityContext } from "@/lib/catalog/identity";
import type { ProgramDocument, WorkoutLogDocument } from "@/lib/programs/types";
import { previousSetLabel, projectExerciseHistory } from "@/lib/workout/historyProjection";
import { localDateString, logLocalDate } from "@/lib/workout/localDate";
import { setsForRow } from "@/lib/workout/performance";

export type TrainingRecap = {
  weeks: 2 | 4;
  programId: string;
  excludedLiftKeys: string[];
  text: string;
};

export function recentTraining(
  logs: readonly WorkoutLogDocument[],
  context: ExerciseIdentityContext,
  weeks: TrainingRecap["weeks"],
  programId: string,
  now = new Date(),
  programs: readonly ProgramDocument[] = [],
) {
  const start = new Date(now);
  start.setDate(start.getDate() - weeks * 7 + 1);
  const from = localDateString(start);
  const through = localDateString(now);
  const completed = logs.filter(log => {
    if (log.skippedAt || (programId && log.programId !== programId)) return false;
    if (typeof log.completedAt !== "string" || !Number.isFinite(Date.parse(log.completedAt))) return false;
    const date = logLocalDate(log);
    return date >= from && date <= through && /^\d{4}-\d{2}-\d{2}$/.test(date)
      && localDateString(new Date(`${date}T12:00:00`)) === date;
  });
  const byId = new Map(completed.map(log => [log.id, log]));
  const history = projectExerciseHistory(completed, context, programs);
  const lifts = new Map<string, string>();
  const sessions = new Map<string, { date: string; entries: { key: string; sets: string[] }[] }>();
  for (const row of history.rows) {
    // History display labels can include private free text from set cells.
    const sets = setsForRow(byId.get(row.logId), row).map(previousSetLabel);
    if (!sets.length) continue;
    const key = row.versionKey;
    lifts.set(key, history.versionSummaries.get(key)?.label || row.performedName);
    const session = sessions.get(row.logId) ?? { date: row.performedDate, entries: [] };
    session.entries.push({ key, sets });
    sessions.set(row.logId, session);
  }
  return { lifts, sessions: [...sessions.values()].reverse() };
}

// Compress only adjacent repeats, so a top set followed by a drop in load
// stays in the order it was performed.
function compactSets(sets: string[]) {
  const parts: string[] = [];
  for (let i = 0; i < sets.length;) {
    const label = sets[i];
    const start = i;
    while (i < sets.length && sets[i] === label) i++;
    parts.push(i - start === 1 ? label : `${label} (${i - start} sets)`);
  }
  return parts.join(", ");
}

export function buildTrainingRecap(
  { lifts, sessions }: ReturnType<typeof recentTraining>,
  selected: ReadonlySet<string>,
) {
  const workouts = sessions.flatMap(session => {
    const lines = session.entries.filter(entry => selected.has(entry.key))
      .map(entry => `- ${lifts.get(entry.key)} · ${compactSets(entry.sets)}`);
    return lines.length ? [[session.date, ...lines].join("\n")] : [];
  });
  const text = workouts.length
    ? ["Use these completed sets as context to plan my next training block (do not prescribe weights in the routine). Ask about gaps before assuming I skipped a lift.", ...workouts].join("\n\n")
    : "";
  return { text, workoutCount: workouts.length };
}
