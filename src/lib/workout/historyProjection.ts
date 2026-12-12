/**
 * The one lossless, family-aware history projection.
 *
 * All-time history and the Today drawer both read from here so a single
 * classification rules both surfaces. Two invariants govern this module:
 *
 * 1. **Lossless.** Every data-bearing log entry becomes exactly one row.
 *    Workout logs are the sole history source of truth in a local-first app,
 *    so dropping an entry is data loss, not a display quirk. Entries combine
 *    only inside *summaries*, only for the same concrete version, and only
 *    within one workout log.
 * 2. **No storage reads.** The projection is a pure function of logs plus an
 *    identity context, so an identity-context change (a saved correction, a
 *    new alias) recomputes grouping without reloading logs.
 */

import {
  resolveExerciseIdentity,
  type ExerciseIdentityContext,
  type ExerciseIdentityResult,
} from "@/lib/catalog/identity";
import { normalizeExerciseName } from "@/lib/catalog/normalize";
import { getRenderableDays } from "@/lib/programs/overrides";
import type { ProgramDay, ProgramDocument, WorkoutLogDocument, WorkoutLogEntry, WorkoutSetLog } from "@/lib/programs/types";
import {
  deriveVolumeTrend,
  entryHasHistoryData,
  entrySetLabels,
  entryNote,
  entryPerformedName,
  entryVolumeLb,
  formatSetLabel,
  readableSets,
  setReps,
  textOf,
  readableEntries,
  setVolume,
  setWeightInLb,
} from "./historyUtils";
import { logLocalDate } from "./localDate";

/** One logged exercise entry, addressable by (logId, entryIndex). */
export type ExerciseHistoryRow = {
  logId: string;
  entryIndex: number;
  performedAt: string;
  performedDate: string;
  performedName: string;
  concreteExerciseId?: string;
  movementId?: string;
  currentVersionLabel?: string;
  /**
   * The metrics bucket this row belongs to (`versionKeyForIdentity`). Carried on
   * the row so a rendering surface can group or filter by version without
   * recomputing the key — the Today drawer's version filter needs it for rows
   * that resolved to a movement but no concrete version, where
   * `concreteExerciseId` is absent and the key is `movement:<id>`. It can
   * contain `#`, so it is never safe in a CSS selector or a URL unescaped.
   */
  versionKey: string;
  sets: string[];
  note?: string;
  volumeLb: number;
};

/**
 * Family-level facts only. A movement family deliberately carries no PR, best
 * set, or volume trend: those are not comparable across mechanically different
 * versions of the same movement.
 */
export type FamilyHistorySummary = {
  familyKey: string;
  movementId?: string;
  label: string;
  workoutCount: number;
  latestDate: string;
  latestPerformedAt: string;
  versionKeys: string[];
};

/** Performance metrics, which stay specific to one concrete version. */
export type VersionHistorySummary = {
  versionKey: string;
  concreteExerciseId?: string;
  familyKey: string;
  label: string;
  /** Distinct workout logs containing this version. */
  sessionCount: number;
  /** Rows folded into this version, kept so losslessness is checkable. */
  entryCount: number;
  /** One volume per workout log, oldest first; same-log entries summed. */
  sessionVolumesLb: number[];
  bestSetLabel?: string;
  lastSets: string[];
  lastDate: string;
  trend: "up" | "flat" | "down";
};

type HistoryEntry = Pick<WorkoutLogEntry, "exerciseId" | "canonicalExerciseId" | "exerciseName">;

export type ExerciseHistoryProjection = {
  resolveEntry: (programId: string, entry: HistoryEntry) => ExerciseIdentityResult;
  rows: ExerciseHistoryRow[];
  rowsByFamilyKey: ReadonlyMap<string, ExerciseHistoryRow[]>;
  rowsByVersionKey: ReadonlyMap<string, ExerciseHistoryRow[]>;
  familySummaries: ReadonlyMap<string, FamilyHistorySummary>;
  versionSummaries: ReadonlyMap<string, VersionHistorySummary>;
};

function fullName(name: string) {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * Key for an identity the resolver could not tie to a concrete catalogue
 * version. `groupKey` on its own is not enough: for a stored exercise it is
 * `slot:<slotId>` (`src/lib/catalog/identity.ts:177-178`), derived from the slot
 * alone and ignoring the performed name, so two genuinely different exercises
 * logged into one slot — a legacy pre-canonical log plus one exercise swap
 * (`src/lib/workout/exerciseSwap.ts`) — would collapse into a single summary
 * carrying one exercise's name and the other's best set, and blend their volumes
 * into a trend that never happened. The resolver already distinguishes them
 * (`identityCacheKey` below keys on the performed name too); qualifying the key
 * the same way keeps that distinction instead of throwing it away here.
 *
 * Recurring lifts retain punctuation so setup details stay distinct.
 */
function unresolvedKey(identity: ExerciseIdentityResult): string {
  // A weekly variant can also be an exercise swap. Only the same full label
  // on the same recurring slot can share name-only sets across occurrences.
  if (identity.groupKey.startsWith("template:") && identity.performedName) {
    return `${identity.groupKey}#${fullName(identity.performedName)}`;
  }
  const normalized = identity.performedName ? normalizeExerciseName(identity.performedName) : "";
  return normalized ? `${identity.groupKey}#${normalized}` : identity.groupKey;
}

/** The history bucket an identity belongs to: its movement family, else itself. */
export function familyKeyForIdentity(identity: ExerciseIdentityResult): string {
  if (identity.movementId) return identity.movementId;
  // A concrete version identifies itself, so `exercise:<id>` needs no qualifier.
  if (identity.concreteExerciseId) return identity.groupKey;
  return unresolvedKey(identity);
}

/**
 * The metrics bucket an identity belongs to: its concrete version, else itself.
 *
 * A movement-level identity is already named by what it resolved to, so it is
 * NOT qualified with the performed name. The `slot:<slotId>` case is different:
 * that key ignores the performed name entirely, so two genuinely different
 * exercises swapped into one slot collapse into one summary — see
 * `unresolvedKey`. `movement:<id>` splits instead on names the catalogue has
 * deliberately unified: `importDisambiguations.generated.json` gives movement
 * `squat` four underspecified names (`back squat`, `barbell back squat`, `squat`,
 * `squats`), so qualifying here would give a user who types "Squat" some weeks
 * and "Squats" others a version card per spelling, each with its own PR and its
 * own one-session trend, in place of one history with a real progression. An
 * underspecified name is healthy data, not corruption.
 */
export function versionKeyForIdentity(identity: ExerciseIdentityResult): string {
  if (identity.concreteExerciseId) return identity.concreteExerciseId;
  if (identity.movementId) return identity.groupKey;
  return unresolvedKey(identity);
}

/** Every row for the identity's whole movement family, newest first. */
export function rowsForIdentity(
  projection: ExerciseHistoryProjection,
  identity: ExerciseIdentityResult,
): ExerciseHistoryRow[] {
  return projection.rowsByFamilyKey.get(familyKeyForIdentity(identity)) ?? [];
}

/** Every row for one concrete version, newest first. */
export function rowsForVersion(
  projection: ExerciseHistoryProjection,
  identity: ExerciseIdentityResult,
): ExerciseHistoryRow[] {
  return projection.rowsByVersionKey.get(versionKeyForIdentity(identity)) ?? [];
}

export type PreviousSession = { date: string; sets: WorkoutSetLog[] };

export function previousSetLabel(set: WorkoutSetLog): string {
  const load = set.weight == null ? "BW" : `${set.weight} ${set.unit === "kg" ? "kg" : "lb"}`;
  const reps = setReps(set);
  return reps ? `${load} × ${reps}` : load;
}

/** The last workout with sets of this exact version, including repeated slots. */
export function previousSessionForVersion(
  newestFirst: readonly ExerciseHistoryRow[],
  logs: readonly WorkoutLogDocument[],
  currentLogId: string | null,
): PreviousSession | undefined {
  const byId = new Map(logs.map((log) => [log.id, log]));
  const sets: WorkoutSetLog[] = [];
  let previous: ExerciseHistoryRow | undefined;
  for (const row of newestFirst) {
    if (previous && row.logId !== previous.logId) break;
    if (currentLogId !== null && row.logId === currentLogId) continue;
    const log = byId.get(row.logId);
    if (!log || log.skippedAt) continue;
    const entry = log.entries[row.entryIndex];
    if (!entry) continue;
    for (const set of readableSets(entry)) {
      // The full history retains free text, misses and skipped sets. Highlight
      // actual logged loads here, never the prescription or converted tonnage.
      if (typeof set.rawCell === "string" && set.rawCell.trim()) continue;
      const weight = typeof set.weight === "number" && Number.isFinite(set.weight);
      const reps = setReps(set);
      if (!weight && (set.weight != null || !reps)) continue;
      sets.push(set);
      previous = row;
    }
  }
  return previous ? { date: previous.performedDate, sets } : undefined;
}

type ProjectedEntry = {
  row: ExerciseHistoryRow;
  entry: WorkoutLogEntry;
  identity: ExerciseIdentityResult;
  familyKey: string;
  versionKey: string;
};

function identityCacheKey(entry: HistoryEntry): string {
  return JSON.stringify([
    entry.canonicalExerciseId ?? null,
    entry.exerciseId,
    entryPerformedName(entry) ?? null,
  ]);
}

// A replacement day may have new sections and groups. Only a unique, named
// lift on both sides can reconnect it to the original day for history.
function uniqueLifts(day: ProgramDay) {
  const ids = new Map<string, string | null>();
  if (!Array.isArray(day.sections)) return ids;
  for (const section of day.sections) {
    if (!Array.isArray(section?.groups)) continue;
    for (const group of section.groups) {
      if (!Array.isArray(group?.exercises)) continue;
      for (const exercise of group.exercises) {
        if (typeof exercise?.name !== "string") continue;
        const name = fullName(exercise.name);
        const unique = !ids.has(name) && !exercise.canonicalExerciseId && typeof exercise.id === "string";
        ids.set(name, unique ? exercise.id : null);
      }
    }
  }
  return ids;
}

// The importer gives variants fresh IDs, including weeks that change only
// reps or load. Older routines can bind a shared exercise ID in just one
// week, so index by routine and exercise ID across all of its occurrences.
function recurringSlots(programs: readonly ProgramDocument[]) {
  const slots = new Map<string, string | null>();
  for (const program of programs) {
    const editing = program.editing;
    if (!editing || !Array.isArray(editing.elementBindings)) continue;
    const slotKey = (id: string) => JSON.stringify([program.id, id]);
    const templateKey = (id: string) => `template:${slotKey(id)}`;
    for (const binding of editing.elementBindings) {
      if (binding?.kind !== "exercise" || typeof binding.templateElementId !== "string" ||
          !binding.templateElementId || typeof binding.occurrenceElementId !== "string" || !binding.occurrenceElementId) continue;
      const key = slotKey(binding.occurrenceElementId);
      const template = templateKey(binding.templateElementId);
      // Conflicting bindings in an older backup give no reliable match.
      slots.set(key, slots.has(key) && slots.get(key) !== template ? null : template);
    }
    if (!program.overrides?.length || !Array.isArray(editing.dayBindings) || !Array.isArray(editing.templateDays)) continue;
    const templates = new Map(editing.templateDays.filter(day => day?.id).map(day => [day.id, day]));
    for (const [index, day] of getRenderableDays(program).entries()) {
      if (day === program.days[index]) continue;
      const bound = editing.dayBindings.filter(b => b?.occurrenceDayId === day.id);
      const template = bound.length === 1 && templates.get(bound[0].templateDayId);
      if (!template) continue;
      const originals = uniqueLifts(template);
      for (const [name, id] of uniqueLifts(day)) {
        const originalId = originals.get(name);
        if (!id || !originalId || slots.has(slotKey(id))) continue;
        slots.set(slotKey(id), templateKey(originalId));
      }
    }
  }
  return slots;
}

/**
 * Newest first, as a genuine total order.
 *
 * A hand-edited or foreign backup can carry a `performedAt` that does not parse.
 * Switching to a string comparison only when one side is unparseable made this
 * comparator intransitive across a mix of readable and unreadable timestamps,
 * and `Array.prototype.sort` over an intransitive comparator has
 * implementation-defined output. Unparseable now sorts as the oldest possible
 * instant and the string comparison is the tiebreak on every path, so the order
 * is consistent and reproducible whatever the input order.
 */
function instantOf(value: string): number {
  const time = Date.parse(value);
  return Number.isNaN(time) ? -Infinity : time;
}

function performedAtOrder(left: string, right: string): number {
  const leftTime = instantOf(left);
  const rightTime = instantOf(right);
  // Compared as an ordering rather than a subtraction, because two unparseable
  // timestamps are both -Infinity and the difference would be NaN.
  if (leftTime !== rightTime) return leftTime < rightTime ? 1 : -1;
  // `String(...)` because a corrupt log can hold a non-string here, and a
  // record we cannot read must not take readable records down with it.
  return String(right).localeCompare(String(left));
}

/**
 * A log id compared as text. `String(...)` on both sides for the same reason
 * `performedAtOrder` coerces its own tiebreak: a hand-edited or foreign backup
 * can hold a non-string `id`, and `left.logId.localeCompare(...)` threw out of
 * the whole projection whenever two logs shared one `performedAt` instant, which
 * is the only time this tiebreak runs. Coercing the argument alone is not enough
 * — `localeCompare` coerces what it is given, so only the receiver throws.
 */
function logIdOrder(left: ExerciseHistoryRow, right: ExerciseHistoryRow): number {
  return String(left.logId).localeCompare(String(right.logId));
}

/** Newest first, then logId, then entry order within the workout. */
function compareRows(left: ExerciseHistoryRow, right: ExerciseHistoryRow): number {
  return performedAtOrder(left.performedAt, right.performedAt)
    || logIdOrder(left, right)
    || left.entryIndex - right.entryIndex;
}

/**
 * Oldest first, keeping entry order within a workout so sets read forward.
 *
 * The `logId` tiebreak is what makes same-workout rows adjacent, which the
 * session-bucketing loop below depends on. It is load-bearing, not redundant
 * with the `compareRows` sort that precedes it: when two workouts share one
 * `performedAt` instant, the first two keys tie for rows from *different* logs,
 * so without this key `entryIndex` interleaves them (`l-x#0, l-y#0, l-x#1,
 * l-y#1`) and one workout is bucketed as several sessions. Measured — deleting
 * this line fails `keeps same-workout rows adjacent so one workout is one
 * session`.
 */
function compareRowsChronologically(left: ExerciseHistoryRow, right: ExerciseHistoryRow): number {
  return -performedAtOrder(left.performedAt, right.performedAt)
    || logIdOrder(left, right)
    || left.entryIndex - right.entryIndex;
}

/**
 * Total order for "best set", strongest first: volume descending, then load
 * descending, then reps descending, then the earliest set.
 *
 * Volume stays the headline metric. Load breaks a volume tie the conventional
 * strength way — of `100x10` and `200x5`, both 1,000 lb, the 200 is the heavier
 * set. Reps then rescue bodyweight work, where every set has volume 0 and no
 * load, so ranking by volume alone always returned the *first* set and reported
 * `BWx5` as better than `BWx8`. Load is compared in pounds so a kg set is not
 * read as lighter than its raw number suggests. Falling through to the earliest
 * set keeps the result deterministic for genuinely identical sets.
 *
 * Every clause reads through `historyUtils`' numeric guard, so an unreadable
 * stored weight or reps cannot make a clause `NaN`. It mattered: `a || b || c`
 * returns `c` when the earlier clauses are `NaN` (falsy), so an unreadable reps
 * made the whole comparison `NaN`, `NaN <= 0` false, and every candidate beat the
 * incumbent — "best set" became the last set rather than the strongest readable
 * one.
 */
function compareSetsByStrength(left: WorkoutSetLog, right: WorkoutSetLog): number {
  return setVolume(right) - setVolume(left)
    || setWeightInLb(right) - setWeightInLb(left)
    || setReps(right) - setReps(left);
}

/**
 * A summary label as text, or `undefined` when there is nothing there, so an
 * absent `displayLabel` falls through to the next candidate rather than becoming
 * an empty label — `textOf` alone returns `""`, which is not nullish.
 *
 * Measured: replacing this with plain `textOf` kills 0 tests, and by
 * construction it cannot be killed. The premise is external —
 * `standaloneResult` in `src/lib/catalog/identity.ts:170` derives `displayLabel`
 * as `input.performedName ?? input.canonicalExerciseId ?? input.slotId`, so for a
 * stored exercise it is absent only when all three are absent, and then
 * `row.performedName` is `""` as well and the two branches agree. Because that
 * `??` chain lives in another module, a change to it could make the branches
 * differ without a single test in this lane noticing; the nullish check is kept
 * so the fall-through survives that, not because a current input distinguishes
 * them. Re-check the premise at that line before deleting this.
 */
function labelOf(value: unknown): string | undefined {
  return value == null ? undefined : textOf(value);
}

function pushInto<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

export function projectExerciseHistory(
  logs: readonly WorkoutLogDocument[],
  context: ExerciseIdentityContext,
  programs: readonly ProgramDocument[] = [],
): ExerciseHistoryProjection {
  const slots = recurringSlots(programs);
  const identityCache = new Map<string, ExerciseIdentityResult>();
  const resolveEntry: ExerciseHistoryProjection["resolveEntry"] = (programId, entry) => {
    const key = identityCacheKey(entry);
    let identity = identityCache.get(key);
    if (!identity) {
      identity = resolveExerciseIdentity({
        kind: "stored-exercise",
        canonicalExerciseId: entry.canonicalExerciseId,
        slotId: entry.exerciseId,
        performedName: entryPerformedName(entry),
      }, context);
      identityCache.set(key, identity);
    }
    if (entry.canonicalExerciseId || identity.specificity !== "unmatched" || !identity.performedName?.trim()) {
      return identity;
    }
    const template = slots.get(JSON.stringify([programId, entry.exerciseId]));
    return template ? { ...identity, groupKey: template } : identity;
  };

  const projected: ProjectedEntry[] = [];

  for (const log of logs) {
    const performedDate = logLocalDate(log);
    // Iterate every entry — never `find`. One workout can log the same
    // exercise twice, and the second entry is real recorded work.
    readableEntries(log).forEach(({ entry, entryIndex }) => {
      if (!entryHasHistoryData(entry)) return;
      const identity = resolveEntry(log.programId, entry);
      const versionKey = versionKeyForIdentity(identity);
      projected.push({
        entry,
        identity,
        familyKey: familyKeyForIdentity(identity),
        versionKey,
        row: {
          logId: log.id,
          entryIndex,
          performedAt: log.performedAt,
          performedDate,
          // The stored name is what the user logged; corrections never rewrite it.
          // `textOf` on the fallbacks because a corrupt log can hold a
          // non-string slot id or display label, and the row type promises a
          // string.
          performedName: entryPerformedName(entry)?.trim()
            || textOf(identity.displayLabel)
            || textOf(entry.exerciseId),
          concreteExerciseId: identity.concreteExerciseId,
          movementId: identity.movementId,
          currentVersionLabel: identity.currentVersionLabel,
          versionKey,
          sets: entrySetLabels(entry),
          note: entryNote(entry),
          volumeLb: entryVolumeLb(entry),
        },
      });
    });
  }

  projected.sort((left, right) => compareRows(left.row, right.row));

  const rowsByFamilyKey = new Map<string, ExerciseHistoryRow[]>();
  const rowsByVersionKey = new Map<string, ExerciseHistoryRow[]>();
  const familyGroups = new Map<string, ProjectedEntry[]>();
  const versionGroups = new Map<string, ProjectedEntry[]>();

  for (const item of projected) {
    pushInto(rowsByFamilyKey, item.familyKey, item.row);
    pushInto(rowsByVersionKey, item.versionKey, item.row);
    pushInto(familyGroups, item.familyKey, item);
    pushInto(versionGroups, item.versionKey, item);
  }

  const familySummaries = new Map<string, FamilyHistorySummary>();
  for (const [familyKey, items] of familyGroups) {
    const latest = items[0];
    familySummaries.set(familyKey, {
      familyKey,
      movementId: latest.identity.movementId,
      // `labelOf` for the same reason as the row label: `displayLabel` falls
      // back to the stored slot id, which a corrupt log can hold as a
      // non-string.
      label: latest.identity.movementName
        ?? labelOf(latest.identity.displayLabel)
        ?? latest.row.performedName,
      workoutCount: new Set(items.map((item) => item.row.logId)).size,
      latestDate: latest.row.performedDate,
      latestPerformedAt: latest.row.performedAt,
      versionKeys: [...new Set(items.map((item) => item.versionKey))],
    });
  }

  const versionSummaries = new Map<string, VersionHistorySummary>();
  for (const [versionKey, items] of versionGroups) {
    const latest = items[0];
    // Oldest first, so session volumes read forward in time for the trend.
    const chronological = [...items].sort((left, right) =>
      compareRowsChronologically(left.row, right.row),
    );

    // One bucket per workout log: same-version entries in one workout are one
    // session for metrics, while both rows stay in the combined table above.
    const sessions: { logId: string; performedDate: string; volumeLb: number; sets: string[] }[] = [];
    for (const item of chronological) {
      const current = sessions[sessions.length - 1];
      if (current && current.logId === item.row.logId) {
        current.volumeLb += item.row.volumeLb;
        current.sets.push(...item.row.sets);
        continue;
      }
      sessions.push({
        logId: item.row.logId,
        performedDate: item.row.performedDate,
        volumeLb: item.row.volumeLb,
        sets: [...item.row.sets],
      });
    }

    const allSets = chronological.flatMap((item) => readableSets(item.entry));
    // Keeping the incumbent unless the candidate is strictly stronger is what
    // resolves a full tie to the earliest set.
    const bestSet = allSets.reduce<typeof allSets[number] | undefined>(
      (best, candidate) => (best && compareSetsByStrength(best, candidate) <= 0 ? best : candidate),
      undefined,
    );
    const lastSession = sessions[sessions.length - 1];

    versionSummaries.set(versionKey, {
      versionKey,
      concreteExerciseId: latest.identity.concreteExerciseId,
      familyKey: latest.familyKey,
      label: latest.identity.currentVersionLabel
        ?? labelOf(latest.identity.displayLabel)
        ?? latest.row.performedName,
      sessionCount: sessions.length,
      entryCount: items.length,
      sessionVolumesLb: sessions.map((session) => session.volumeLb),
      bestSetLabel: bestSet ? formatSetLabel(bestSet) || undefined : undefined,
      lastSets: lastSession.sets,
      lastDate: lastSession.performedDate,
      trend: deriveVolumeTrend(sessions.map((session) => session.volumeLb)),
    });
  }

  return {
    resolveEntry,
    rows: projected.map((item) => item.row),
    rowsByFamilyKey,
    rowsByVersionKey,
    familySummaries,
    versionSummaries,
  };
}
