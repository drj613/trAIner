import type { WorkoutLogDocument, WorkoutSetLog } from "@/lib/programs/types";
import { previousSetLabel, type ExerciseHistoryProjection, type ExerciseHistoryRow } from "./historyProjection";
import { readableSets, setWeightInLb } from "./historyUtils";

type MeasuredSet = WorkoutSetLog & { reps: number };
type DatedSet = { set: MeasuredSet; date: string };

function measured(set: WorkoutSetLog): set is MeasuredSet {
  return (set.rawCell == null || (typeof set.rawCell === "string" && !set.rawCell.trim()))
    && (set.weight == null || (Number.isFinite(set.weight) && set.weight >= 0))
    && (set.unit == null || set.unit === "kg" || set.unit === "lb")
    && Number.isSafeInteger(set.reps) && (set.reps ?? 0) > 0;
}

export function setsForRow(log: WorkoutLogDocument | undefined, row: ExerciseHistoryRow): MeasuredSet[] {
  const entry = log?.entries?.[row.entryIndex];
  if (!log || log.skippedAt || !entry) return [];
  return readableSets(entry).filter(measured);
}

/** One exact version's heaviest set at each rep count, with bodyweight kept separate. */
export function repRecords(rows: readonly ExerciseHistoryRow[], logs: ReadonlyMap<string, WorkoutLogDocument>) {
  const byReps = new Map<number, DatedSet>();
  let bodyweight: DatedSet | undefined;
  for (const row of rows) {
    for (const set of setsForRow(logs.get(row.logId), row)) {
      const candidate = { set, date: row.performedDate };
      if (set.weight == null) {
        if (!bodyweight || bodyweight.set.reps <= set.reps) bodyweight = candidate;
        continue;
      }
      const best = byReps.get(set.reps);
      // Rows arrive newest first. Keep the original date when the load was repeated.
      if (!best || setWeightInLb(set) >= setWeightInLb(best.set)) byReps.set(set.reps, candidate);
    }
  }
  return { byReps, bodyweight };
}

export type SessionChange = {
  versionKey: string;
  name: string;
  change: string;
  before: string;
  after: string;
  previousDate: string;
};

function signed(n: number) {
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

// Compare best efforts with one variable held constant. A warm-up and a top set
// can share a rep count, so matching the first occurrence alone would mislead.
function compareSets(current: MeasuredSet[], previous: MeasuredSet[]) {
  const heaviest = (a: MeasuredSet, b: MeasuredSet) =>
    setWeightInLb(b) - setWeightInLb(a) || b.reps - a.reps;
  previous.sort(heaviest);
  current.sort(heaviest);
  const seenLoads = new Set<number | undefined>();
  const seenReps = new Set<number>();
  for (const set of current) {
    const weight = set.weight == null ? undefined : setWeightInLb(set);
    if (!seenLoads.has(weight)) {
      seenLoads.add(weight);
      const prior = previous.find(other => weight === (other.weight == null ? undefined : setWeightInLb(other)));
      if (prior && prior.reps !== set.reps) {
        const delta = set.reps - prior.reps;
        const load = set.weight == null ? "bodyweight" : `${set.weight} ${set.unit ?? "lb"}`;
        return {
          change: `${signed(delta)} rep${Math.abs(delta) === 1 ? "" : "s"} at ${load}`,
          before: previousSetLabel(prior), after: previousSetLabel(set),
        };
      }
    }
    if (weight === undefined || seenReps.has(set.reps)) continue;
    seenReps.add(set.reps);
    const prior = previous.find(other => other.weight != null && other.reps === set.reps);
    if (!prior) continue;
    const unit = set.unit ?? "lb";
    const divisor = setWeightInLb({ setNumber: 1, weight: 1, unit });
    const delta = Number(((weight - setWeightInLb(prior)) / divisor).toFixed(2));
    if (delta) {
      const approx = unit !== (prior.unit ?? "lb") ? "≈" : "";
      return {
        change: `${approx}${signed(delta)} ${unit} at ${set.reps} rep${set.reps === 1 ? "" : "s"}`,
        before: previousSetLabel(prior), after: previousSetLabel(set),
      };
    }
  }
  return undefined;
}

/** Show at most one change per exercise, in the order it appeared in this session. */
export function sessionChanges(
  projection: ExerciseHistoryProjection,
  logs: readonly WorkoutLogDocument[],
  currentId: string,
): SessionChange[] {
  const byId = new Map(logs.map(log => [log.id, log]));
  const current = byId.get(currentId);
  if (!current?.completedAt || current.skippedAt) return [];
  const keys = new Set(projection.rows.filter(row => row.logId === currentId).map(row => row.versionKey));
  const changes: SessionChange[] = [];
  for (const versionKey of keys) {
    const today: MeasuredSet[] = [];
    const previous: MeasuredSet[] = [];
    let last: ExerciseHistoryRow | undefined;
    for (const row of projection.rowsByVersionKey.get(versionKey) ?? []) {
      if (last && last.logId !== row.logId) break;
      if (row.logId === currentId) {
        today.push(...setsForRow(current, row));
        continue;
      }
      const log = byId.get(row.logId);
      if (!today.length || !log?.completedAt || !(Date.parse(log.performedAt) < Date.parse(current.performedAt))) continue;
      const sets = setsForRow(log, row);
      if (!sets.length) continue;
      last = row;
      previous.push(...sets);
    }
    if (!last) continue;
    const pair = compareSets(today, previous);
    if (!pair) continue;
    changes.push({
      versionKey,
      name: projection.versionSummaries.get(versionKey)?.label || last.performedName,
      previousDate: last.performedDate,
      ...pair,
    });
    if (changes.length === 3) break;
  }
  return changes;
}
